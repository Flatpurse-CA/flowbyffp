-- New onboarding (Dec 2026): keep the owner's answers and the voice Flow
-- uses when it texts their clients. The app tolerates these columns being
-- missing, so the flow works before this is applied; answers just aren't kept.

alter table public.shops
  add column if not exists onboarding jsonb,
  add column if not exists message_tone text
    check (message_tone in ('friendly', 'pro', 'chill'));
