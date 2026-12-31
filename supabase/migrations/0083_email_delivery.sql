-- Did each email really arrive? Resend tells Flow (/api/webhooks/resend) and the
-- admin Message Log shows it. Server only.
create table if not exists public.email_deliveries (
  provider_id text primary key,
  status text not null check (status in ('delayed', 'delivered', 'bounced', 'failed', 'blocked', 'spam')),
  detail text,
  event_at timestamptz not null default now()
);
alter table public.email_deliveries enable row level security;
create index if not exists message_log_provider_idx on public.message_log (provider_id) where provider_id is not null;

-- Notices can arrive late or out of order: only a more final one replaces what's saved.
create or replace function public.record_email_delivery(p_id text, p_status text, p_detail text, p_at timestamptz)
returns void language sql security definer set search_path = '' as $$
  insert into public.email_deliveries as d (provider_id, status, detail, event_at)
  values (p_id, p_status, left(p_detail, 500), coalesce(p_at, now()))
  on conflict (provider_id) do update set status = excluded.status, detail = excluded.detail, event_at = excluded.event_at
  where array_position(array['delayed', 'delivered', 'bounced', 'failed', 'blocked', 'spam'], excluded.status)
      > array_position(array['delayed', 'delivered', 'bounced', 'failed', 'blocked', 'spam'], d.status);
$$;

-- Set once the admins have been told about a failed or bounced email.
alter table public.message_log add column if not exists problem_alerted_at timestamptz;
update public.message_log set problem_alerted_at = now() where status = 'failed' and problem_alerted_at is null;

-- The log with the real result: "sent" turns into delivered, bounced and so on.
create or replace view public.message_log_status with (security_invoker = true) as
select m.id, m.shop_id, m.channel, m.audience, m.kind, m.recipient, m.subject, m.created_at, m.problem_alerted_at,
  case when m.status = 'sent' then coalesce(d.status, 'sent') else m.status end as result,
  coalesce(m.error, d.detail) as reason,
  s.name as shop_name
from public.message_log m
left join public.email_deliveries d on d.provider_id = m.provider_id
left join public.shops s on s.id = m.shop_id;

-- Hands each problem over exactly once, for the alert email. That alert's own problems are left out, so it can't loop.
create or replace function public.claim_email_problems()
returns table (created_at timestamptz, kind text, recipient text, subject text, shop_name text, result text, reason text)
language sql security definer set search_path = '' as $$
  with p as (
    select v.* from public.message_log_status v
    where v.channel = 'email' and v.result in ('failed', 'bounced', 'blocked', 'spam') and v.problem_alerted_at is null
      and v.kind is distinct from 'admin_email_problem' and v.created_at > now() - interval '7 days'
  ), u as (
    update public.message_log m set problem_alerted_at = now() from p where m.id = p.id and m.problem_alerted_at is null returning m.id
  )
  select p.created_at, p.kind, p.recipient, p.subject, p.shop_name, p.result, p.reason from p join u on u.id = p.id order by p.created_at desc;
$$;

-- The secret that proves a notice came from Resend. Kept in Vault, never in code.
create or replace function public.resend_webhook_secret() returns text
language sql stable security definer set search_path = '' as $$
  select decrypted_secret from vault.decrypted_secrets where name = 'resend_webhook_secret' limit 1;
$$;

revoke all on public.email_deliveries, public.message_log_status from anon, authenticated;
grant select on public.message_log_status to service_role;
revoke all on function public.record_email_delivery(text, text, text, timestamptz), public.claim_email_problems(), public.resend_webhook_secret() from public, anon, authenticated;
grant execute on function public.record_email_delivery(text, text, text, timestamptz), public.claim_email_problems(), public.resend_webhook_secret() to service_role;
