-- Wakora Lab push notifications.
-- push_config: the server's VAPID key pair, made by the "push" function itself. Only the server can read it.
-- push_subs:   each person's phones/browsers that allowed notifications.
-- push_prefs:  which kinds of notifications each person wants.
-- push_log:    makes sure each event notifies once.
create table if not exists public.push_config (id int primary key check (id = 1), pub text not null, priv jsonb not null, created_at timestamptz not null default now());
alter table public.push_config enable row level security;
revoke all on public.push_config from anon, authenticated;

create table if not exists public.push_subs (
  endpoint text primary key,
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  p256dh text not null,
  auth text not null,
  tz text,
  created_at timestamptz not null default now()
);
alter table public.push_subs enable row level security;
drop policy if exists ps_own on public.push_subs;
create policy ps_own on public.push_subs for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
grant select, insert, update, delete on public.push_subs to authenticated;
create index if not exists push_subs_user on public.push_subs(user_id);

create table if not exists public.push_prefs (
  user_id uuid primary key default auth.uid() references auth.users(id) on delete cascade,
  prefs jsonb not null default '{"circle":true,"posts":true,"social":true,"friends":true,"nudge":true}'::jsonb,
  updated_at timestamptz not null default now()
);
alter table public.push_prefs enable row level security;
drop policy if exists pp_own on public.push_prefs;
create policy pp_own on public.push_prefs for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
grant select, insert, update, delete on public.push_prefs to authenticated;

create table if not exists public.push_log (key text primary key, at timestamptz not null default now());
alter table public.push_log enable row level security;
revoke all on public.push_log from anon, authenticated;

grant all on public.push_config, public.push_subs, public.push_prefs, public.push_log to service_role;
grant execute on function public.day_done(uuid, date) to service_role;

select 'push ok' as status;

-- evening reminders: run the push function's cron action every 30 minutes (RAN)
create extension if not exists pg_cron; create extension if not exists pg_net;
select cron.unschedule('wl-nudge') where exists (select 1 from cron.job where jobname = 'wl-nudge');
select cron.schedule('wl-nudge', '*/30 * * * *', $$ select net.http_post(url := 'https://zwjfgzvulmthyqhzwsaq.supabase.co/functions/v1/push', headers := '{"Content-Type":"application/json"}'::jsonb, body := '{"action":"cron"}'::jsonb) $$);
