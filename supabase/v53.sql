-- v5.3: linked bank and investing accounts (read-only) + lock-in sessions. Safe to run twice.
-- the login tokens: encrypted by the bank function, and no app or website can read this table
create table if not exists public.bank_items (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  item_id text unique, token text, kind text not null default 'bank', inst text not null default 'Your bank', cursor text,
  status text not null default 'ok', synced_at timestamptz, created_at timestamptz not null default now());
create table if not exists public.bank_links (link_token text primary key, user_id uuid not null references auth.users(id) on delete cascade, kind text not null, item uuid, created_at timestamptz not null default now());
alter table public.bank_items enable row level security; alter table public.bank_links enable row level security;
revoke all on public.bank_items, public.bank_links from anon, authenticated;
-- what the person sees: balances and what they own. Only their own, and read-only
create table if not exists public.bank_accts (
  id text primary key, user_id uuid not null references auth.users(id) on delete cascade, item uuid not null references public.bank_items(id) on delete cascade,
  name text not null, mask text, kind text not null, sub text, bal numeric, avail numeric, lim numeric, cur text, updated_at timestamptz not null default now());
create table if not exists public.bank_hold (
  acct text not null references public.bank_accts(id) on delete cascade, sec text not null, user_id uuid not null references auth.users(id) on delete cascade,
  name text, ticker text, type text, qty numeric, value numeric, cost numeric, primary key (acct, sec));
create index if not exists bank_accts_u on public.bank_accts(user_id); create index if not exists bank_hold_u on public.bank_hold(user_id); create index if not exists bank_items_u on public.bank_items(user_id);
alter table public.bank_accts enable row level security; alter table public.bank_hold enable row level security;
revoke all on public.bank_accts, public.bank_hold from anon, authenticated; grant select on public.bank_accts, public.bank_hold to authenticated;
drop policy if exists ba_read on public.bank_accts; create policy ba_read on public.bank_accts for select to authenticated using (user_id = auth.uid());
drop policy if exists bh_read on public.bank_hold; create policy bh_read on public.bank_hold for select to authenticated using (user_id = auth.uid());
alter table public.money_tx add column if not exists acct text;
create or replace function public.bank_mine() returns json language sql stable security definer set search_path = public as $$
  select coalesce(json_agg(json_build_object('id', id, 'inst', inst, 'kind', kind, 'status', status, 'at', synced_at) order by created_at), '[]'::json) from bank_items where user_id = auth.uid() and token is not null $$;
revoke execute on function public.bank_mine() from public, anon; grant execute on function public.bank_mine() to authenticated;

-- lock-in sessions: a timer your friends and circles can see while it runs
create table if not exists public.locks (
  id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users(id) on delete cascade,
  what text not null default 'Locked in' check (char_length(what) between 1 and 60), mins int not null check (mins between 5 and 180),
  started_at timestamptz not null default now(), ends_at timestamptz not null, done boolean, quiet boolean not null default false);
create index if not exists locks_u on public.locks(user_id, started_at desc);
alter table public.locks enable row level security;
revoke all on public.locks from anon; grant select, insert, update, delete on public.locks to authenticated;
grant all on public.bank_items, public.bank_links, public.bank_accts, public.bank_hold, public.locks to service_role;
drop policy if exists lk_own on public.locks; create policy lk_own on public.locks for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid() and ends_at <= started_at + interval '3 hours' and started_at between now() - interval '2 days' and now() + interval '5 minutes');
create or replace function public.locks_now() returns json language sql stable security definer set search_path = public as $$
  select coalesce(json_agg(json_build_object('id', l.id, 'uid', l.user_id, 'what', l.what, 'mins', l.mins, 'ends', l.ends_at) order by l.ends_at desc), '[]'::json) from locks l
  where l.done is null and not l.quiet and l.ends_at > now() and l.user_id <> auth.uid() and (public.are_friends(auth.uid(), l.user_id)
    or (not public.is_minor(l.user_id) and exists (select 1 from circle_members a join circle_members b on a.circle_id = b.circle_id where a.user_id = auth.uid() and b.user_id = l.user_id))) $$;
revoke execute on function public.locks_now() from public, anon; grant execute on function public.locks_now() to authenticated;
