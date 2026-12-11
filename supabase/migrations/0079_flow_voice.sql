-- Flow Voice (FL-102/103): AI phone receptionist on ElevenLabs Agents.
-- Flow stays the source of truth; the agent calls /api/voice/* with a
-- per-business key. All tables are server-only (service role), except the
-- owner read policies used by the dashboard.

alter table public.shops
  add column if not exists voice_enabled boolean not null default false,
  add column if not exists voice_transfer_number text,
  add column if not exists voice_transfer_enabled boolean not null default false,
  add column if not exists voice_api_key_hash text,
  add column if not exists voice_api_key_hint text;

create unique index if not exists shops_voice_api_key_hash_idx on public.shops (voice_api_key_hash) where voice_api_key_hash is not null;

-- Which salon owns each dialled (Twilio) number. Used by the call-start webhook.
create table if not exists public.voice_numbers (
  phone_e164 text primary key,
  shop_id uuid not null references public.shops(id) on delete cascade,
  created_at timestamptz not null default now()
);
create index if not exists voice_numbers_shop_idx on public.voice_numbers (shop_id);

-- 5-minute slot holds handed out by check_availability, so two callers can't book the same chair.
create table if not exists public.voice_holds (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops(id) on delete cascade,
  service_id uuid not null references public.services(id) on delete cascade,
  staff_id uuid references public.staff(id) on delete cascade,
  starts_at timestamptz not null,
  duration_minutes integer not null,
  conversation_id text,
  expires_at timestamptz not null,
  consumed_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists voice_holds_live_idx on public.voice_holds (shop_id, expires_at) where consumed_at is null;
-- Two open holds can never cover the same chair and start time. Expired holds
-- are deleted before new ones are made, so they don't block this.
create unique index if not exists voice_holds_one_open_idx on public.voice_holds
  (shop_id, coalesce(staff_id, '00000000-0000-0000-0000-000000000000'::uuid), starts_at)
  where consumed_at is null;

-- Messages Flo takes for the owner.
create table if not exists public.voice_messages (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops(id) on delete cascade,
  caller_name text,
  phone text,
  message text not null,
  urgency text not null default 'normal' check (urgency in ('normal', 'high')),
  conversation_id text,
  resolved_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists voice_messages_shop_idx on public.voice_messages (shop_id, created_at desc);

-- One row per finished call (post-call webhook).
create table if not exists public.voice_calls (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid references public.shops(id) on delete cascade,
  conversation_id text not null unique,
  caller_phone text,
  called_number text,
  summary text,
  outcome text,
  transcript jsonb,
  duration_seconds integer,
  created_at timestamptz not null default now()
);
create index if not exists voice_calls_shop_idx on public.voice_calls (shop_id, created_at desc);
create index if not exists voice_calls_caller_idx on public.voice_calls (shop_id, caller_phone);

-- Tag bookings made by voice (AutoPilot attribution + Daily Brief).
alter table public.appointments
  add column if not exists booking_source text,
  add column if not exists voice_conversation_id text;

alter table public.voice_numbers enable row level security;
alter table public.voice_holds enable row level security;
alter table public.voice_messages enable row level security;
alter table public.voice_calls enable row level security;

create policy "Owners read own voice numbers" on public.voice_numbers for select
  using (shop_id in (select id from public.shops where owner_id = auth.uid()));
create policy "Owners read own voice messages" on public.voice_messages for select
  using (shop_id in (select id from public.shops where owner_id = auth.uid()));
create policy "Owners resolve own voice messages" on public.voice_messages for update
  using (shop_id in (select id from public.shops where owner_id = auth.uid()))
  with check (shop_id in (select id from public.shops where owner_id = auth.uid()));
create policy "Owners read own voice calls" on public.voice_calls for select
  using (shop_id in (select id from public.shops where owner_id = auth.uid()));

-- Claim a hold atomically: only one booking can ever consume it.
create or replace function public.voice_claim_hold(p_hold uuid, p_shop uuid)
returns setof public.voice_holds
language sql
security definer
set search_path = public
as $$
  update public.voice_holds
     set consumed_at = now()
   where id = p_hold and shop_id = p_shop and consumed_at is null and expires_at > now()
  returning *;
$$;
revoke all on function public.voice_claim_hold(uuid, uuid) from public, anon, authenticated;
