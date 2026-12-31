-- v7.4: live location with the people you pick, SOS, "where are you?" asks, 3 badges on your profile, stickers are only yours.

-- ---------- live location. One row per person: where they are now. No trail, nothing older is kept ----------
create table if not exists public.live_loc (
  user_id uuid primary key references auth.users(id) on delete cascade,
  on_ boolean not null default false,          -- sharing with the people below
  until timestamptz,                           -- null = until they turn it off
  friends boolean not null default false,
  circles uuid[] not null default '{}',
  sos uuid[] not null default '{}',            -- up to 5 friends who get an SOS
  sos_at timestamptz,                          -- an SOS is running (2 hours at most)
  lat double precision, lng double precision, acc int, speed real, batt smallint, chg boolean,
  place text,                                  -- the name of one of their own saved places, when they're in it
  since timestamptz,                           -- in this spot since
  alat double precision, alng double precision,-- where "since" is measured from
  at timestamptz
);
create table if not exists public.live_asks (id bigint generated always as identity primary key, from_id uuid not null references auth.users(id) on delete cascade, to_id uuid not null references auth.users(id) on delete cascade, at timestamptz not null default now());
create index if not exists live_asks_i on public.live_asks (from_id, to_id, at desc);
create index if not exists live_asks_to on public.live_asks (to_id);
alter table public.live_loc enable row level security;
alter table public.live_asks enable row level security;
revoke all on public.live_loc, public.live_asks from anon, authenticated;
grant all on public.live_loc, public.live_asks to service_role;

create or replace function public.live_sos(l public.live_loc) returns boolean language sql stable set search_path = public as $$ select l.sos_at is not null and l.sos_at > now() - interval '2 hours' $$;
create or replace function public.live_on(l public.live_loc) returns boolean language sql stable set search_path = public as $$ select l.on_ and (l.until is null or l.until > now()) $$;
create or replace function public.m_between(a double precision, b double precision, c double precision, d double precision) returns double precision language sql immutable set search_path = public as $$
  select 12742000 * asin(least(1, sqrt(power(sin(radians(c - a) / 2), 2) + cos(radians(a)) * cos(radians(c)) * power(sin(radians(d - b) / 2), 2)))) $$;

-- can v see where u is right now? Checked every time, so unfriending, leaving a circle or blocking cuts it off on the spot
create or replace function public.live_sees(v uuid, u uuid) returns boolean language sql stable security definer set search_path = public as $$
  select v is not null and v <> u and not public.is_minor(u) and not public.is_minor(v) and not public.blk(v, u) and exists (select 1 from public.live_loc l where l.user_id = u and (
    (public.live_sos(l) and v = any(l.sos) and public.are_friends(v, u))
    or (public.live_on(l) and not exists (select 1 from public.loc_prefs p where p.user_id = u and p.paused)
      and ((l.friends and public.are_friends(v, u)) or exists (select 1 from public.circle_members a join public.circle_members b on b.circle_id = a.circle_id where a.user_id = u and b.user_id = v and a.circle_id = any(l.circles)))))) $$;

create or replace function public.live_me() returns json language sql stable security definer set search_path = public as $$
  select json_build_object('on', public.live_on(l), 'until', l.until, 'friends', l.friends, 'circles', l.circles, 'sos', l.sos, 'sos_on', public.live_sos(l), 'at', l.at, 'place', l.place, 'since', l.since, 'lat', l.lat, 'lng', l.lng) from public.live_loc l where l.user_id = auth.uid() $$;

create or replace function public.live_set(go boolean, fr boolean, cs uuid[], hrs int default null) returns json language plpgsql security definer set search_path = public as $$
declare u uuid := auth.uid(); mine uuid[]; begin
  if u is null then raise exception 'Sign in first.'; end if;
  if go and public.is_minor(u) then raise exception 'Live location is for members 18 and up.'; end if;
  if go then perform public.mod_gate(u); end if;
  mine := array(select circle_id from public.circle_members where user_id = u and circle_id = any(coalesce(cs, '{}')));
  if go and not coalesce(fr, false) and cardinality(mine) = 0 then raise exception 'Pick who sees it.'; end if;
  insert into public.live_loc (user_id, on_, until, friends, circles) values (u, go, case when hrs is null then null else now() + make_interval(hours => greatest(1, least(hrs, 48))) end, coalesce(fr, false), mine)
  on conflict (user_id) do update set on_ = excluded.on_, until = excluded.until, friends = case when go then excluded.friends else live_loc.friends end, circles = case when go then excluded.circles else live_loc.circles end;
  if go then insert into public.loc_prefs (user_id, paused) values (u, false) on conflict (user_id) do update set paused = false;
  else -- turned off means gone, unless an SOS is still running
    update public.live_loc l set lat = null, lng = null, acc = null, speed = null, place = null, since = null, alat = null, alng = null, at = null where user_id = u and not public.live_sos(l); end if;
  return public.live_me(); end $$;

create or replace function public.live_put(la double precision, lo double precision, ac int, sp real, bt int, ch boolean) returns json language plpgsql security definer set search_path = public as $$
declare u uuid := auth.uid(); l public.live_loc; p text; moved boolean; begin
  select * into l from public.live_loc where user_id = u for update;
  if not found or not (public.live_on(l) or public.live_sos(l)) then return json_build_object('on', false); end if;
  if la is null or lo is null or la not between -90 and 90 or lo not between -180 and 180 then return json_build_object('on', true); end if;
  select name into p from public.places where user_id = u and public.m_between(la, lo, lat, lng) <= radius + least(coalesce(ac, 0), 60) order by public.m_between(la, lo, lat, lng) limit 1;
  moved := l.alat is null or coalesce(p, '') <> coalesce(l.place, '') or (p is null and public.m_between(la, lo, l.alat, l.alng) > 120 + least(coalesce(ac, 0), 150));
  update public.live_loc set lat = la, lng = lo, acc = least(greatest(coalesce(ac, 0), 0), 100000), speed = case when sp between 0 and 90 then sp end, batt = case when bt between 0 and 100 then bt end, chg = ch, place = p, at = now(),
    since = case when moved then now() else since end, alat = case when moved then la else alat end, alng = case when moved then lo else alng end where user_id = u;
  return json_build_object('on', true, 'place', p); end $$;

-- everyone who lets me see them. Nothing older than a day
create or replace function public.live_now() returns json language sql stable security definer set search_path = public as $$
  select coalesce(json_agg(json_build_object('uid', l.user_id, 'lat', l.lat, 'lng', l.lng, 'acc', l.acc, 'speed', l.speed, 'batt', l.batt, 'chg', l.chg, 'place', l.place, 'since', l.since, 'at', l.at,
    'sos', public.live_sos(l) and auth.uid() = any(l.sos), 'circles', (select coalesce(json_agg(c), '[]'::json) from unnest(l.circles) c where public.in_circle(c))) order by l.at desc nulls last), '[]'::json)
  from public.live_loc l where auth.uid() is not null and (l.on_ or l.sos_at is not null) and public.live_sees(auth.uid(), l.user_id) and not public.mod_hidden(l.user_id) and (l.at is null or l.at > now() - interval '24 hours') $$;

-- who hears about me: for the count on the button
create or replace function public.live_who() returns json language sql stable security definer set search_path = public as $$
  select coalesce(json_agg(x), '[]'::json) from (select distinct m.user_id as x from (
    select case when f.requester = auth.uid() then f.addressee else f.requester end as user_id from public.friendships f where f.status = 'accepted' and auth.uid() in (f.requester, f.addressee)
    union select o.user_id from public.circle_members me join public.circle_members o on o.circle_id = me.circle_id where me.user_id = auth.uid()) m where public.live_sees(m.user_id, auth.uid())) q $$;

-- "where are you?": one every 10 minutes to the same person. The push function sends it
create or replace function public.live_ask(o uuid) returns json language plpgsql security definer set search_path = public as $$
declare u uuid := auth.uid(); begin
  if u is null or o is null or u = o or not public.are_friends(u, o) or public.blk(u, o) or public.is_minor(u) or public.is_minor(o) then raise exception 'You can only ask your friends.'; end if;
  if exists (select 1 from public.live_asks where from_id = u and to_id = o and at > now() - interval '10 minutes') then raise exception 'You just asked. Give them a few minutes.'; end if;
  if (select count(*) from public.live_asks where from_id = u and at > now() - interval '1 day') >= 30 then raise exception 'That''s enough asking for today.'; end if;
  delete from public.live_asks where at < now() - interval '2 days';
  insert into public.live_asks (from_id, to_id) values (u, o); return json_build_object('ok', true); end $$;

-- SOS: the friends picked ahead of time see where they are for up to 2 hours, even with sharing off
create or replace function public.sos_people(ids uuid[]) returns json language plpgsql security definer set search_path = public as $$
declare u uuid := auth.uid(); l uuid[]; begin
  if u is null or public.is_minor(u) then raise exception 'SOS is for members 18 and up.'; end if;
  l := array(select x from (select distinct unnest(coalesce(ids, '{}')) x) q where public.are_friends(u, x) and not public.is_minor(x) limit 5);
  insert into public.live_loc (user_id, sos) values (u, l) on conflict (user_id) do update set sos = excluded.sos; return public.live_me(); end $$;
create or replace function public.sos_go(go boolean) returns json language plpgsql security definer set search_path = public as $$
declare u uuid := auth.uid(); l public.live_loc; begin
  select * into l from public.live_loc where user_id = u for update;
  if go then
    if u is null or public.is_minor(u) then raise exception 'SOS is for members 18 and up.'; end if;
    if l.user_id is null or not exists (select 1 from unnest(l.sos) x where public.are_friends(u, x) and not public.blk(u, x)) then raise exception 'Pick who gets your SOS first.'; end if;
    update public.live_loc set sos_at = now() where user_id = u;
  elsif l.user_id is not null then
    update public.live_loc set sos_at = null where user_id = u;
    if not public.live_on(l) then update public.live_loc set lat = null, lng = null, acc = null, speed = null, place = null, since = null, alat = null, alng = null, at = null where user_id = u; end if;
  end if; return public.live_me(); end $$;

-- run by the push function every half hour: anything that ran out is wiped
create or replace function public.live_clean() returns void language sql security definer set search_path = public as $$
  update public.live_loc l set on_ = public.live_on(l), sos_at = case when public.live_sos(l) then sos_at end, lat = null, lng = null, acc = null, speed = null, place = null, since = null, alat = null, alng = null, at = null
    where not public.live_on(l) and not public.live_sos(l) and (l.lat is not null or l.on_ or l.sos_at is not null) $$;

-- a saved place that checks in by itself (iPhone automation) moves you on the map too, with the app closed
create or replace function public.live_place() returns trigger language plpgsql security definer set search_path = public as $$
declare p public.places; begin
  select * into p from public.places where id = new.place_id;
  if new.kind = 'arrive' then update public.live_loc l set lat = p.lat, lng = p.lng, acc = p.radius, speed = null, place = p.name, at = now(), alat = p.lat, alng = p.lng, since = case when l.place is distinct from p.name then now() else l.since end
      where l.user_id = new.user_id and (public.live_on(l) or public.live_sos(l)) and (l.at is null or l.at < now() - interval '2 minutes');
  else update public.live_loc set place = null, since = now(), alat = null, alng = null where user_id = new.user_id and place = p.name; end if;
  return new; end $$;
drop trigger if exists live_place_t on public.place_events;
create trigger live_place_t after insert on public.place_events for each row execute function public.live_place();

revoke execute on function public.live_sos(public.live_loc), public.live_on(public.live_loc), public.m_between(double precision, double precision, double precision, double precision), public.live_sees(uuid, uuid), public.live_me(), public.live_set(boolean, boolean, uuid[], int), public.live_put(double precision, double precision, int, real, int, boolean),
  public.live_now(), public.live_who(), public.live_ask(uuid), public.sos_people(uuid[]), public.sos_go(boolean), public.live_clean(), public.live_place() from public, anon, authenticated;
grant execute on function public.live_me(), public.live_set(boolean, boolean, uuid[], int), public.live_put(double precision, double precision, int, real, int, boolean), public.live_now(), public.live_who(), public.live_ask(uuid), public.sos_people(uuid[]), public.sos_go(boolean) to authenticated;
grant execute on function public.live_clean(), public.live_sees(uuid, uuid) to service_role;

-- ---------- 3 badges on your profile ----------
alter table public.social_profiles add column if not exists pins text[] not null default '{}';
alter table public.social_profiles drop constraint if exists sp_pins_ok;
alter table public.social_profiles add constraint sp_pins_ok check (cardinality(pins) <= 3 and char_length(array_to_string(pins, '')) <= 90);
CREATE OR REPLACE FUNCTION public.people(ids uuid[])
 RETURNS json
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select coalesce(json_agg(case when p.id = auth.uid() or (p.public and not p.minor) or public.are_friends(auth.uid(), p.id)
    then json_build_object('id', p.id, 'username', p.username, 'display_name', p.display_name, 'bio', p.bio, 'avatar_path', p.avatar_path, 'streak', p.streak, 'best_streak', p.best_streak, 'streak_on', p.streak_on, 'public', p.public, 'founder', p.founder,
      'banner_path', p.banner_path, 'gender', p.gender, 'goals', p.goals, 'xp', p.xp, 'pins', p.pins,
      'invited', (select count(*) from public.members m where m.invited_by = p.id and exists (select 1 from public.profiles x where x.id = m.id)))
    else json_build_object('id', p.id, 'username', p.username, 'display_name', p.display_name, 'avatar_path', p.avatar_path, 'public', false, 'founder', p.founder, 'locked', true) end), '[]'::json)
  from public.social_profiles p where auth.uid() is not null and p.id = any(ids[1:200]) and not public.blk(auth.uid(), p.id) $function$;

-- ---------- stickers: only yours. Someone you send one to still sees it in that message or comment ----------
create index if not exists messages_stk on public.messages (att) where att like 'st:%';
create index if not exists comments_stk on public.post_comments (att) where att like 'st:%';
create index if not exists chat_msgs_stk on public.chat_msgs (att) where att like 'st:%';
drop policy if exists stk_read on public.stickers;
create policy stk_read on public.stickers for select to authenticated using (user_id = auth.uid()
  or exists (select 1 from public.messages m where m.att = 'st:' || stickers.id and m.att like 'st:%')
  or exists (select 1 from public.post_comments c where c.att = 'st:' || stickers.id and c.att like 'st:%')
  or exists (select 1 from public.chat_msgs g where g.att = 'st:' || stickers.id and g.att like 'st:%'));
create or replace function public.att_guard() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.att is null then return new; end if;
  if new.att ~ '^wk:[a-z0-9-]{1,20}$' then return new; end if;
  if char_length(new.att) <= 500 and new.att ~ '^gif:https://([a-z0-9-]+\.)*klipy\.(com|co)/[A-Za-z0-9._~/%?=&+-]+$' then return new; end if;
  if new.att ~ '^st:[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' and exists (select 1 from public.stickers where id = substr(new.att, 4)::uuid and user_id = new.user_id) then return new; end if;
  raise exception 'That sticker can''t be used.';
end $$;
