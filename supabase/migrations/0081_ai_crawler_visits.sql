-- Visits from AI crawlers (GPTBot, OAI-SearchBot, ClaudeBot, PerplexityBot), one row
-- per day, bot and page. Written by src/proxy.ts, read by the Monday email.
create table if not exists public.ai_crawler_visits (
  day date not null,
  bot text not null check (bot in ('GPTBot', 'OAI-SearchBot', 'ClaudeBot', 'PerplexityBot')),
  path text not null,
  visits integer not null default 1,
  primary key (day, bot, path)
);
alter table public.ai_crawler_visits enable row level security;

-- Adds one visit. A bot name can be faked, so each bot gets at most 500 different
-- pages a day; anything past that is counted together.
create or replace function public.log_ai_crawler_visit(p_bot text, p_path text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  d date := (now() at time zone 'America/Edmonton')::date;
  p text := left(p_path, 300);
begin
  if not exists (select 1 from public.ai_crawler_visits v where v.day = d and v.bot = p_bot and v.path = p)
     and (select count(*) from public.ai_crawler_visits v where v.day = d and v.bot = p_bot) >= 500 then
    p := '(other pages)';
  end if;
  insert into public.ai_crawler_visits as v (day, bot, path) values (d, p_bot, p)
  on conflict (day, bot, path) do update set visits = v.visits + 1;
end $$;
revoke all on function public.log_ai_crawler_visit(text, text) from public, anon, authenticated;
grant execute on function public.log_ai_crawler_visit(text, text) to service_role;
