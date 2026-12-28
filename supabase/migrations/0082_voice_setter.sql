-- AI appointment setter (Dec 28 build pack), on top of Flow Voice (0079).
-- One agent design, two products: Flo for salons, and a done-for-you line for
-- contractors and clinics. All tables are server-only (service role).

-- Contractors and clinics: not Flow shops. This row is their facts sheet.
create table if not exists public.voice_clients (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  trade text not null check (trade in ('contractor', 'clinic')),
  agent_name text not null default 'Flo',
  city text not null default '',
  timezone text not null default 'America/Edmonton',
  appointment_type text not null default 'a visit',
  hours jsonb not null default '{}'::jsonb,      -- {"1": ["09:00","17:00"], ...}, 0 = Sunday
  services jsonb not null default '[]'::jsonb,   -- [{code, name, minutes, price, eventTypeId}]
  service_area text not null default '',
  price_guidance text not null default '',
  faq text not null default '',
  transfer_number text,
  alert_email text not null,
  calendar text not null check (calendar in ('calcom', 'google')),
  calendar_id text,                              -- Google calendar id
  calendar_secret text,                          -- Cal.com key, encrypted in the app
  live boolean not null default false,           -- false = test calls only
  included_minutes integer not null default 500,
  setup_fee numeric not null default 1500,
  monthly_fee numeric not null default 400,
  created_at timestamptz not null default now()
);

alter table public.shops
  add column if not exists voice_demo boolean not null default false,
  add column if not exists voice_callbacks_enabled boolean not null default false,
  add column if not exists voice_winback_enabled boolean not null default false,
  add column if not exists voice_overage_ok boolean not null default false,
  add column if not exists voice_policies text;

-- A line belongs to a shop or to a service client. business_id is whichever it is.
alter table public.voice_numbers
  alter column shop_id drop not null,
  add column if not exists client_id uuid references public.voice_clients(id) on delete cascade,
  add column if not exists elevenlabs_id text;
alter table public.voice_numbers add column if not exists business_id uuid generated always as (coalesce(shop_id, client_id)) stored;
alter table public.voice_numbers drop constraint if exists voice_numbers_one_owner;
alter table public.voice_numbers add constraint voice_numbers_one_owner check (num_nonnulls(shop_id, client_id) = 1);
create index if not exists voice_numbers_business_idx on public.voice_numbers (business_id);

-- Proof of consent. Kept even after it is withdrawn.
create table if not exists public.voice_consents (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid references public.shops(id) on delete cascade,
  client_id uuid references public.voice_clients(id) on delete cascade,
  business_id uuid generated always as (coalesce(shop_id, client_id)) stored,
  name text not null,
  phone_e164 text not null,
  form_text text not null,
  page_url text not null,
  consented_at timestamptz not null default now(),
  withdrawn_at timestamptz,
  constraint voice_consents_one_owner check (num_nonnulls(shop_id, client_id) = 1)
);
create index if not exists voice_consents_phone_idx on public.voice_consents (business_id, phone_e164, consented_at desc);

-- Do-not-call list, one per business. Kept 3 years and 14 days.
create table if not exists public.voice_opt_outs (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid references public.shops(id) on delete cascade,
  client_id uuid references public.voice_clients(id) on delete cascade,
  business_id uuid generated always as (coalesce(shop_id, client_id)) stored,
  phone_e164 text not null,
  conversation_id text,
  created_at timestamptz not null default now(),
  keep_until timestamptz not null default now() + interval '3 years 14 days',
  constraint voice_opt_outs_one_owner check (num_nonnulls(shop_id, client_id) = 1)
);
create unique index if not exists voice_opt_outs_phone_idx on public.voice_opt_outs (business_id, phone_e164);

-- People to call back.
create table if not exists public.voice_leads (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid references public.shops(id) on delete cascade,
  client_id uuid references public.voice_clients(id) on delete cascade,
  business_id uuid generated always as (coalesce(shop_id, client_id)) stored,
  source text not null default 'form' check (source in ('form', 'winback', 'quote', 'test')),
  name text not null,
  phone_e164 text not null,
  service_interest text not null default '',
  timezone text,
  -- waiting: will be called. person: someone should follow up by hand.
  status text not null default 'waiting' check (status in ('waiting', 'calling', 'booked', 'closed', 'opted_out', 'person')),
  reason text,
  attempts integer not null default 0,
  next_call_at timestamptz,
  last_call_at timestamptz,
  created_at timestamptz not null default now(),
  constraint voice_leads_one_owner check (num_nonnulls(shop_id, client_id) = 1)
);
create index if not exists voice_leads_due_idx on public.voice_leads (next_call_at) where status = 'waiting';
create index if not exists voice_leads_business_idx on public.voice_leads (business_id, created_at desc);
create index if not exists voice_leads_phone_idx on public.voice_leads (business_id, phone_e164);

-- Calls: outbound, service clients, and what each call led to.
alter table public.voice_calls
  add column if not exists client_id uuid references public.voice_clients(id) on delete cascade,
  add column if not exists lead_id uuid references public.voice_leads(id) on delete set null,
  add column if not exists direction text,
  add column if not exists service text,
  add column if not exists booked_for timestamptz,
  add column if not exists objections text,
  add column if not exists finished_at timestamptz;
alter table public.voice_calls add column if not exists business_id uuid generated always as (coalesce(shop_id, client_id)) stored;
create index if not exists voice_calls_business_idx on public.voice_calls (business_id, created_at desc);

-- A retry of the same call and slot can't book twice.
alter table public.appointments add column if not exists voice_slot_id uuid;
create unique index if not exists appointments_voice_slot_idx on public.appointments (voice_conversation_id, voice_slot_id) where voice_slot_id is not null;

-- Slot holds for service clients (salons use voice_holds).
create table if not exists public.voice_client_holds (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.voice_clients(id) on delete cascade,
  service_code text not null,
  starts_at timestamptz not null,
  duration_minutes integer not null,
  conversation_id text,
  expires_at timestamptz not null,
  consumed_at timestamptz,
  booking_ref text,
  created_at timestamptz not null default now()
);
create unique index if not exists voice_client_holds_open_idx on public.voice_client_holds (client_id, starts_at) where consumed_at is null;

-- The three agents in ElevenLabs, and the ten test calls each must pass.
create table if not exists public.voice_agents (
  kind text primary key check (kind in ('flow', 'contractor', 'clinic')),
  agent_id text,
  tool_ids jsonb not null default '{}'::jsonb,
  checks jsonb not null default '{}'::jsonb,
  synced_at timestamptz
);

-- Extra minutes billed for a finished month. One row per shop and month.
create table if not exists public.voice_overage_bills (
  shop_id uuid not null references public.shops(id) on delete cascade,
  month text not null,
  minutes integer not null,
  amount_cents integer not null,
  created_at timestamptz not null default now(),
  primary key (shop_id, month)
);

alter table public.voice_clients enable row level security;
alter table public.voice_consents enable row level security;
alter table public.voice_opt_outs enable row level security;
alter table public.voice_leads enable row level security;
alter table public.voice_client_holds enable row level security;
alter table public.voice_agents enable row level security;
alter table public.voice_overage_bills enable row level security;
