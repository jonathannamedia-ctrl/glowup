-- v5.1: in-app notifications, money, progress photos, the founder's practice friend. Safe to run twice.

-- ---------- notifications inside the app ----------
-- the push function writes one row per person. If the app is open it shows here first, the phone only buzzes if nobody saw it.
create table if not exists public.notes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  from_id uuid references auth.users(id) on delete cascade,
  kind text not null,
  title text not null,
  body text not null default '',
  url text,
  ref uuid,
  created_at timestamptz not null default now(),
  got_at timestamptz,
  read_at timestamptz
);
create index if not exists notes_mine on public.notes (user_id, created_at desc);
create index if not exists notes_ref on public.notes (ref) where ref is not null;
alter table public.notes enable row level security;
drop policy if exists notes_read on public.notes;
create policy notes_read on public.notes for select to authenticated using (user_id = auth.uid());
create or replace function public.notes_got(ids uuid[]) returns void language sql security definer set search_path = public as $$
  update public.notes set got_at = now() where user_id = auth.uid() and id = any(ids[1:100]) and got_at is null $$;
create or replace function public.notes_seen() returns void language sql security definer set search_path = public as $$
  update public.notes set read_at = now(), got_at = coalesce(got_at, now()) where user_id = auth.uid() and read_at is null $$;
-- a deleted message takes its notification with it
create or replace function public.notes_unsend() returns trigger language plpgsql security definer set search_path = public as $$
begin delete from public.notes where ref = old.id; return old; end $$;
drop trigger if exists notes_unsend_t on public.messages;
create trigger notes_unsend_t after delete on public.messages for each row execute function public.notes_unsend();
-- "the app is open on this phone right now"
alter table public.push_subs add column if not exists open_until timestamptz;
create or replace function public.app_here(ep text, open boolean) returns void language sql security definer set search_path = public as $$
  update public.push_subs set open_until = case when open then now() + interval '45 seconds' end where endpoint = ep and user_id = auth.uid() $$;
do $$ begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') and not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and tablename = 'notes') then
    alter publication supabase_realtime add table public.notes; end if; end $$;

-- ---------- money: only ever readable by the person it belongs to ----------
create table if not exists public.money_tx (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  day date not null default current_date,
  amt numeric(12,2) not null check (amt <> 0 and abs(amt) <= 1000000),
  cat text not null default 'Other' check (char_length(cat) <= 30),
  note text not null default '' check (char_length(note) <= 100),
  ext text check (char_length(ext) <= 200),
  created_at timestamptz not null default now(),
  unique (user_id, ext)
);
create index if not exists money_tx_day on public.money_tx (user_id, day desc);
create table if not exists public.money_set (
  user_id uuid primary key default auth.uid() references auth.users(id) on delete cascade,
  data jsonb not null default '{}'::jsonb check (pg_column_size(data) < 60000),
  updated_at timestamptz not null default now()
);

-- ---------- progress photos ----------
create table if not exists public.body_shots (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  day date not null default current_date,
  pose text not null check (pose in ('front', 'side', 'back')),
  path text not null check (char_length(path) <= 200),
  created_at timestamptz not null default now()
);
create index if not exists body_shots_day on public.body_shots (user_id, day desc);

do $$ declare t text; begin
  foreach t in array array['money_tx', 'money_set', 'body_shots'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists own_rows on public.%I', t);
    execute format('create policy own_rows on public.%I for all to authenticated using (auth.uid() = user_id) with check (auth.uid() = user_id)', t);
    execute format('revoke all on public.%I from anon', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
    execute format('grant all on public.%I to service_role', t);
  end loop; end $$;

-- ---------- practice friend: one fixed account nobody can sign in to. Only the founder can use it ----------
do $$ declare b uuid := 'b07b07b0-0000-4000-8000-000000000001'; begin
  set local session_replication_role = replica;
  insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at, confirmation_token, recovery_token, email_change_token_new, email_change, banned_until)
    values (b, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'practice-friend@wakoralab.com', '', now(), '{"provider":"email","providers":["email"]}', '{}', now(), now(), '', '', '', '', now() + interval '100 years') on conflict (id) do nothing;
  insert into public.profiles (id, name, answers) values (b, 'Lab Bot', '{"name":"Lab Bot","age":"30"}') on conflict (id) do nothing;
  insert into public.social_profiles (id, username, display_name, bio, public, streak, best_streak, streak_on) values (b, 'lab.bot', 'Lab Bot', 'Practice friend. I''m a bot for testing messages.', false, 12, 30, current_date) on conflict (id) do nothing;
end $$;
create or replace function public.find_people(q text) returns json language sql stable security definer set search_path = public as $$
  select public.people(array(select id from public.social_profiles where id <> auth.uid() and id <> 'b07b07b0-0000-4000-8000-000000000001' and not public.mod_hidden(id)
    and char_length(q) >= 2 and username like regexp_replace(lower(q), '([\\%_])', '\\\1', 'g') || '%' order by username limit 12)) $$;

revoke all on public.notes from anon, authenticated;
grant select on public.notes to authenticated;
grant all on public.notes to service_role;
revoke execute on function public.notes_got(uuid[]), public.notes_seen(), public.app_here(text, boolean), public.notes_unsend() from public, anon, authenticated;
grant execute on function public.notes_got(uuid[]), public.notes_seen(), public.app_here(text, boolean) to authenticated;
notify pgrst, 'reload schema';
select 'v5.1 ok' as status;
