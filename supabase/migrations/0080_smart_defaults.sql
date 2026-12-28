-- Smart Defaults Spec (Dec 28 2026) + QR, text-link and card reader checkout.
-- Existing shops keep how they work today; new shops get the defaults from onboarding.

alter table public.shops
  -- Reminders and reviews (Settings > Notifications)
  add column if not exists reminder_24h_enabled boolean not null default true,
  add column if not exists reminder_2h_enabled boolean not null default false,
  add column if not exists review_request_enabled boolean not null default true,
  add column if not exists review_delay_hours int not null default 2 check (review_delay_hours between 0 and 72),
  -- Deposits: 'all' = every booking, 'smart' = new clients and long services only
  add column if not exists deposit_rule text not null default 'all' check (deposit_rule in ('all', 'smart')),
  add column if not exists deposit_over_minutes int not null default 60 check (deposit_over_minutes between 0 and 600),
  -- With deposits off: true = clients pay the full price online (how it always worked), false = nothing until the visit
  add column if not exists full_price_online boolean not null default true,
  -- Payments at the chair (Settings > Payments)
  add column if not exists checkout_qr_enabled boolean not null default true,
  add column if not exists checkout_link_enabled boolean not null default true,
  add column if not exists interac_enabled boolean not null default true,
  add column if not exists tips_enabled boolean not null default true,
  add column if not exists tip_presets int[] not null default '{15,18,20}',
  add column if not exists stripe_terminal_config_id text,
  -- Settings > Bookings
  add column if not exists book_next_enabled boolean not null default true,
  -- What onboarding switched on, for the 30-day "did they keep it" report
  add column if not exists defaults_applied jsonb,
  add column if not exists defaults_applied_at timestamptz,
  -- Which of them were still on exactly 30 days later (written once by a scheduled job)
  add column if not exists defaults_kept_30d jsonb,
  -- Set once the owner has seen the preview of every automated message
  add column if not exists messages_reviewed_at timestamptz;

alter table public.appointments
  add column if not exists reminder_2h_sent_at timestamptz,
  add column if not exists review_requested_at timestamptz,
  -- The visit whose checkout booked this one ("Book next visit")
  add column if not exists booked_from_id uuid references public.appointments(id) on delete set null,
  -- Client pay page: /pay/<checkout_token>
  add column if not exists checkout_token text,
  add column if not exists checkout_started_at timestamptz,
  add column if not exists checkout_channel text check (checkout_channel in ('qr', 'link', 'reader')),
  add column if not exists checkout_session_id text,
  -- A deposit and the final bill are two separate card charges
  add column if not exists deposit_payment_intent text;
create unique index if not exists appointments_checkout_token_idx on public.appointments (checkout_token) where checkout_token is not null;
create index if not exists appointments_booked_from_idx on public.appointments (booked_from_id) where booked_from_id is not null;
create index if not exists appointments_reminder_2h_idx on public.appointments (starts_at) where status = 'confirmed' and reminder_2h_sent_at is null;

-- Card readers paired to a shop. The reader itself lives on the shop's own Stripe account.
create table if not exists public.card_readers (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops(id) on delete cascade,
  stripe_reader_id text not null unique,
  label text not null,
  device_type text,
  tested_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists card_readers_shop_idx on public.card_readers (shop_id);
alter table public.card_readers enable row level security;
create policy "owners read their readers" on public.card_readers
  for select using (exists (select 1 from public.shops s where s.id = shop_id and s.owner_id = auth.uid()));

-- Clients who used the unsubscribe link in an email. Only the server reads or writes this.
create table if not exists public.email_opt_outs (
  shop_id uuid not null references public.shops(id) on delete cascade,
  email text not null,
  created_at timestamptz not null default now(),
  primary key (shop_id, email)
);
alter table public.email_opt_outs enable row level security;

-- Staff commission type given to new team members. New shops start on a flat rate
-- with the amount left to fill in; existing shops keep percent.
alter table public.shops
  add column if not exists default_commission_type text not null default 'percent' check (default_commission_type in ('percent', 'flat', 'none', 'renter'));

-- One row per Stripe refund, so a refund made in Flow and the webhook about it can't both be recorded.
create unique index if not exists refunds_stripe_refund_idx on public.refunds (stripe_refund_id);
