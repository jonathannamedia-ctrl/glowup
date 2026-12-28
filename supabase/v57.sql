-- Wakora Lab v5.7: hashtags with counts, edit a post, recipes, calendar (events, tasks, Google/Apple links), and new people start as friends with the founder.

-- ---------- hashtags ----------
create or replace function public.tags_of(t text) returns text[] language sql immutable set search_path = public as $$
  select coalesce(array_agg(distinct m[1]), '{}') from regexp_matches(lower(coalesce(t, '')), '(?:^|[\s(])#([[:alnum:]_]{2,30})', 'g') m $$;
alter table public.posts add column if not exists tags text[] not null default '{}';
alter table public.posts add column if not exists edited_at timestamptz;
alter table public.stories add column if not exists tags text[] not null default '{}';
create or replace function public.set_tags() returns trigger language plpgsql set search_path = public as $$
begin
  if tg_table_name = 'posts' then
    new.tags := public.tags_of(to_jsonb(new)->>'caption');
    if tg_op = 'UPDATE' and (to_jsonb(new)->>'caption') is distinct from (to_jsonb(old)->>'caption') then new.edited_at := now(); end if;
  else new.tags := public.tags_of(to_jsonb(new)->>'body'); end if;
  return new; end $$;
update public.posts set tags = public.tags_of(caption) where caption like '%#%';
update public.stories set tags = public.tags_of(body) where body like '%#%';
drop trigger if exists set_tags_t on public.posts; create trigger set_tags_t before insert or update on public.posts for each row execute function public.set_tags();
drop trigger if exists set_tags_t on public.stories; create trigger set_tags_t before insert on public.stories for each row execute function public.set_tags();
create index if not exists posts_tags on public.posts using gin (tags);
create index if not exists stories_tags on public.stories using gin (tags);
-- counts run as the person asking, so nobody learns about posts they aren't allowed to see
create or replace function public.tag_find(q text default '', n int default 12) returns table (tag text, posts bigint, stories bigint) language sql stable security invoker set search_path = public as $$
  select t, count(*) filter (where k = 'p'), count(*) filter (where k = 's') from (
    select unnest(tags) t, 'p' k from public.posts where tags <> '{}' union all
    select unnest(tags), 's' from public.stories where tags <> '{}' and expires_at > now()) x
  where starts_with(t, lower(coalesce(q, ''))) group by t order by (t = lower(coalesce(q, ''))) desc, count(*) desc, t limit least(greatest(n, 1), 40) $$;

-- ---------- edit a post: only yours, only the words and who sees it ----------
drop policy if exists po_upd on public.posts;
create policy po_upd on public.posts for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid()
  and (visibility = 'friends' or not coalesce((select minor from public.social_profiles where id = auth.uid()), false)));
revoke update on public.posts from authenticated;
grant update (caption, visibility) on public.posts to authenticated;

-- ---------- recipes: food you or your family make ----------
create table if not exists public.recipes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 60),
  by_who text not null default 'me' check (by_who in ('me','family','out','store')),
  servings numeric not null default 1 check (servings between 0.25 and 100),
  items jsonb not null default '[]' check (jsonb_typeof(items) = 'array' and pg_column_size(items) < 24000),
  score int check (score between 1 and 10),
  uses int not null default 0,
  updated_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);
create index if not exists recipes_user on public.recipes (user_id, updated_at desc);
alter table public.recipes enable row level security;
drop policy if exists rc_own on public.recipes;
create policy rc_own on public.recipes for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());

-- ---------- calendar ----------
create table if not exists public.cal_events (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  kind text not null default 'event' check (kind in ('event','task')),
  title text not null check (char_length(title) between 1 and 120),
  day date not null,
  start_min int check (start_min between 0 and 1439),
  end_min int check (end_min between 0 and 1439),
  repeat text not null default 'none' check (repeat in ('none','daily','weekdays','weekly','biweekly','monthly','yearly')),
  until date,
  remind int check (remind between 0 and 10080),
  place text check (char_length(place) <= 120),
  note text check (char_length(note) <= 1000),
  color text not null default 'a' check (color ~ '^[a-f]$'),
  done_days date[] not null default '{}',
  skip date[] not null default '{}',
  created_at timestamptz not null default now()
);
create index if not exists cal_events_user on public.cal_events (user_id, day);
create index if not exists cal_events_remind on public.cal_events (user_id) where remind is not null;
alter table public.cal_events enable row level security;
create or replace function public.cal_room(u uuid) returns boolean language sql stable security definer set search_path = public as $$ select count(*) < 5000 from public.cal_events where user_id = u $$;
drop policy if exists ce_own on public.cal_events; drop policy if exists ce_add on public.cal_events; drop policy if exists ce_upd on public.cal_events; drop policy if exists ce_del on public.cal_events;
create policy ce_own on public.cal_events for select to authenticated using (user_id = auth.uid());
create policy ce_add on public.cal_events for insert to authenticated with check (user_id = auth.uid() and public.cal_room(auth.uid()));
create policy ce_upd on public.cal_events for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy ce_del on public.cal_events for delete to authenticated using (user_id = auth.uid());

-- calendars brought in from Google, Apple or Outlook by their private link. The link itself is never sent back to a phone.
create table if not exists public.cal_feeds (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null check (char_length(name) <= 80),
  kind text not null default 'other' check (kind in ('google','apple','outlook','other')),
  url text not null check (char_length(url) <= 600),
  tz text,
  last_at timestamptz,
  err text,
  created_at timestamptz not null default now(),
  unique (user_id, url)
);
create table if not exists public.cal_ext (
  id bigint generated always as identity primary key,
  feed_id uuid not null references public.cal_feeds(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  title text not null, day date not null, end_day date, start_min int, end_min int, place text
);
create index if not exists cal_ext_user on public.cal_ext (user_id, day);
create index if not exists cal_ext_feed on public.cal_ext (feed_id);
-- the link other calendars use to show your Wakora events
create table if not exists public.cal_share (
  user_id uuid primary key references auth.users(id) on delete cascade,
  token text unique not null, tz text not null default 'America/Los_Angeles', created_at timestamptz not null default now()
);
alter table public.cal_feeds enable row level security; alter table public.cal_ext enable row level security; alter table public.cal_share enable row level security;
drop policy if exists cf_own on public.cal_feeds; create policy cf_own on public.cal_feeds for select to authenticated using (user_id = auth.uid());
drop policy if exists cf_del on public.cal_feeds; create policy cf_del on public.cal_feeds for delete to authenticated using (user_id = auth.uid());
drop policy if exists cx_own on public.cal_ext; create policy cx_own on public.cal_ext for select to authenticated using (user_id = auth.uid());
drop policy if exists cs_own on public.cal_share; create policy cs_own on public.cal_share for select to authenticated using (user_id = auth.uid());

-- ---------- new people start with one friend: the founder. Under 18 it's a normal request they can accept or ignore ----------
create or replace function public.founder_friend(u uuid) returns void language plpgsql security definer set search_path = public as $$
declare f uuid; kid boolean; begin
  select id into f from public.members where member_no = 1;
  if f is null or f = u or u = 'b07b07b0-0000-4000-8000-000000000001' then return; end if;
  if exists (select 1 from public.friendships where (requester = f and addressee = u) or (requester = u and addressee = f)) then return; end if;
  kid := coalesce((select minor from public.social_profiles where id = u), false) or coalesce(public.is_minor(u), false);
  insert into public.friendships (requester, addressee, status) values (f, u, case when kid then 'pending' else 'accepted' end) on conflict do nothing;
exception when others then null; -- never let this stop someone from joining
end $$;
create or replace function public.founder_friend_t() returns trigger language plpgsql security definer set search_path = public as $$ begin perform public.founder_friend(new.id); return new; end $$;
drop trigger if exists founder_friend_t on public.social_profiles;
create trigger founder_friend_t after insert on public.social_profiles for each row execute function public.founder_friend_t();
select public.founder_friend(id) from public.social_profiles;

-- ---------- access ----------
revoke all on public.cal_feeds, public.cal_ext, public.cal_share from anon, authenticated;
grant select, insert, update, delete on public.recipes, public.cal_events to authenticated;
grant select (id, user_id, name, kind, last_at, err, created_at), delete on public.cal_feeds to authenticated;
grant select on public.cal_ext, public.cal_share to authenticated;
grant all on public.recipes, public.cal_events, public.cal_feeds, public.cal_ext, public.cal_share to service_role;
grant usage, select on all sequences in schema public to service_role;
revoke execute on function public.founder_friend(uuid), public.founder_friend_t(), public.set_tags() from public, anon, authenticated;
grant execute on function public.tag_find(text, int), public.tags_of(text), public.cal_room(uuid) to authenticated, service_role;

-- reminders need to be on time, so this one runs every 5 minutes
select cron.unschedule('wl-cal') where exists (select 1 from cron.job where jobname = 'wl-cal');
select cron.schedule('wl-cal', '*/5 * * * *', $$ select net.http_post(url := 'https://zwjfgzvulmthyqhzwsaq.supabase.co/functions/v1/push', headers := '{"Content-Type":"application/json"}'::jsonb, body := '{"action":"cal_due"}'::jsonb, timeout_milliseconds := 25000) $$);
select 'v57 ok' as result;
