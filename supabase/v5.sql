-- v5.0: one profile (banner, gender, goals, xp), GIFs and stickers in comments, friends-only messages, "I'm at" check-ins.

-- ---------- profile ----------
alter table public.social_profiles add column if not exists banner_path text;
alter table public.social_profiles add column if not exists gender text;
alter table public.social_profiles add column if not exists goals text[] not null default '{}';
alter table public.social_profiles add column if not exists xp int not null default 0;
alter table public.social_profiles drop constraint if exists social_profiles_bio_check;
alter table public.social_profiles add constraint social_profiles_bio_check check (char_length(bio) <= 160);
alter table public.social_profiles drop constraint if exists sp_v5_ok;
-- banner must be your own file: otherwise pointing at someone's private file would open it
alter table public.social_profiles add constraint sp_v5_ok check ((banner_path is null or (char_length(banner_path) <= 200 and split_part(banner_path, '/', 1) = id::text))
  and (gender is null or char_length(gender) <= 24) and cardinality(goals) <= 3 and char_length(array_to_string(goals, '')) <= 120 and xp between 0 and 100000000);
create index if not exists sp_banner on public.social_profiles (banner_path);
-- same rule for posts
drop policy if exists po_path on public.posts;
create policy po_path on public.posts as restrictive for insert to authenticated with check (media_path is null or split_part(media_path, '/', 1) = auth.uid()::text);

create or replace function public.people(ids uuid[]) returns json language sql stable security definer set search_path = public as $$
  select coalesce(json_agg(case when p.id = auth.uid() or (p.public and not p.minor) or public.are_friends(auth.uid(), p.id)
    then json_build_object('id', p.id, 'username', p.username, 'display_name', p.display_name, 'bio', p.bio, 'avatar_path', p.avatar_path, 'streak', p.streak, 'best_streak', p.best_streak, 'streak_on', p.streak_on, 'public', p.public, 'founder', p.founder,
      'banner_path', p.banner_path, 'gender', p.gender, 'goals', p.goals, 'xp', p.xp)
    else json_build_object('id', p.id, 'username', p.username, 'display_name', p.display_name, 'avatar_path', p.avatar_path, 'public', false, 'founder', p.founder, 'locked', true) end), '[]'::json)
  from public.social_profiles p where auth.uid() is not null and p.id = any(ids[1:200]) $$;
create or replace function public.global_board(d date) returns json language sql stable security definer set search_path = public as $$
  with b as (select p.id, p.username, p.display_name, p.avatar_path, p.founder, p.best_streak, p.streak_on, p.public, p.xp, case when p.streak_on >= least(d, current_date + 1) - 1 then p.streak else 0 end as streak
      from public.social_profiles p where p.public and not p.minor and not public.mod_hidden(p.id)),
    r as (select b.*, row_number() over (order by streak desc, best_streak desc, username) as rank from b)
  select case when auth.uid() is null then null else json_build_object('total', (select count(*) from r), 'mine', (select rank from r where id = auth.uid()),
    'rows', (select coalesce(json_agg(x order by x.rank), '[]'::json) from (select * from r where rank <= 100 or id = auth.uid()) x)) end $$;

-- ---------- stickers: only the server adds them, after the picture passed the check ----------
create table if not exists public.stickers (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  path text unique not null,
  created_at timestamptz not null default now()
);
create index if not exists stickers_user on public.stickers (user_id, created_at desc);
alter table public.stickers enable row level security;
drop policy if exists stk_read on public.stickers;
create policy stk_read on public.stickers for select to authenticated using (true);
create or replace function public.sticker_del(sid uuid) returns json language plpgsql security definer set search_path = public as $$
begin delete from public.stickers where id = sid and (user_id = auth.uid() or public.is_founder(auth.uid())); if not found then raise exception 'That one isn''t yours.'; end if; return json_build_object('ok', true); end $$;

-- what may be attached: a built-in sticker, a GIF from KLIPY, or a checked sticker. Nothing else.
create or replace function public.att_guard() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.att is null then return new; end if;
  if new.att ~ '^wk:[a-z0-9-]{1,20}$' then return new; end if;
  if char_length(new.att) <= 500 and new.att ~ '^gif:https://([a-z0-9-]+\.)*klipy\.(com|co)/[A-Za-z0-9._~/%?=&+-]+$' then return new; end if;
  if new.att ~ '^st:[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' and exists (select 1 from public.stickers where id = substr(new.att, 4)::uuid) then return new; end if;
  raise exception 'That sticker can''t be used.';
end $$;
alter table public.post_comments add column if not exists att text;
alter table public.post_comments alter column body set default '';
alter table public.post_comments drop constraint if exists post_comments_body_check;
alter table public.post_comments add constraint post_comments_body_check check (char_length(body) <= 300 and (char_length(body) > 0 or att is not null));
drop trigger if exists att_guard_t on public.post_comments;
create trigger att_guard_t before insert or update of att on public.post_comments for each row execute function public.att_guard();

-- ---------- messages: friends only, text, GIFs and stickers ----------
create table if not exists public.messages (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  to_id uuid not null references auth.users(id) on delete cascade,
  body text not null default '',
  att text,
  created_at timestamptz not null default now(),
  read_at timestamptz,
  check (user_id <> to_id), check (char_length(body) <= 1000 and (char_length(body) > 0 or att is not null))
);
create index if not exists messages_pair on public.messages (least(user_id, to_id), greatest(user_id, to_id), created_at desc);
create index if not exists messages_unread on public.messages (to_id) where read_at is null;
alter table public.messages enable row level security;
create or replace function public.can_dm(o uuid) returns boolean language sql stable security definer set search_path = public as $$
  select auth.uid() is not null and public.are_friends(auth.uid(), o) and not public.is_minor(auth.uid()) and not public.is_minor(o)
    and (select count(*) < 300 from public.messages where user_id = auth.uid() and created_at > now() - interval '1 hour') $$;
drop policy if exists dm_read_p on public.messages;
create policy dm_read_p on public.messages for select to authenticated using (auth.uid() in (user_id, to_id));
drop policy if exists dm_add_p on public.messages;
create policy dm_add_p on public.messages for insert to authenticated with check (user_id = auth.uid() and public.can_dm(to_id));
drop policy if exists dm_del_p on public.messages;
create policy dm_del_p on public.messages for delete to authenticated using (user_id = auth.uid());
drop trigger if exists att_guard_t on public.messages;
create trigger att_guard_t before insert on public.messages for each row execute function public.att_guard();
create or replace function public.dm_inbox() returns json language sql stable security definer set search_path = public as $$
  select coalesce(json_agg(x order by x.at desc), '[]'::json) from (
    select distinct on (o) case when m.user_id = auth.uid() then m.to_id else m.user_id end as o, m.body, m.att, m.created_at as at, m.user_id = auth.uid() as mine,
      (select count(*) from public.messages u where u.to_id = auth.uid() and u.user_id = case when m.user_id = auth.uid() then m.to_id else m.user_id end and u.read_at is null) as unread
    from public.messages m where auth.uid() in (m.user_id, m.to_id) order by o, m.created_at desc) x $$;
create or replace function public.dm_thread(o uuid, before timestamptz default null) returns json language sql stable security definer set search_path = public as $$
  select json_build_object('can', public.can_dm(o), 'rows', (select coalesce(json_agg(x order by x.created_at), '[]'::json) from (
    select id, user_id, body, att, created_at, read_at from public.messages where least(user_id, to_id) = least(auth.uid(), o) and greatest(user_id, to_id) = greatest(auth.uid(), o)
      and auth.uid() in (user_id, to_id) and (before is null or created_at < before) order by created_at desc limit 60) x)) $$;
create or replace function public.dm_seen(o uuid) returns void language sql security definer set search_path = public as $$
  update public.messages set read_at = now() where to_id = auth.uid() and user_id = o and read_at is null $$;

-- ---------- slur filter: now also reads messages and the new profile fields ----------
create or replace function public.mod_text() returns trigger language plpgsql security definer set search_path = public as $$
declare t text; u uuid; hit public.mod_terms; j jsonb := to_jsonb(new); o jsonb; begin
  if tg_table_name = 'social_profiles' then u := new.id;
    t := concat_ws(' . ', j->>'username', j->>'display_name', j->>'bio', j->>'gender', j->>'goals');
    select to_jsonb(p) into o from public.social_profiles p where p.id = u;
    if o is not null and t = concat_ws(' . ', o->>'username', o->>'display_name', o->>'bio', o->>'gender', o->>'goals') then return new; end if;
  elsif tg_table_name = 'posts' then u := new.user_id; t := j->>'caption'; else u := new.user_id; t := j->>'body'; end if;
  perform public.mod_gate(u);
  hit := public.mod_scan(t);
  if hit.id is null then return new; end if;
  if hit.level = 'review' then
    -- private messages are never sent to the founder unless the other person reports them
    if tg_table_name <> 'messages' then insert into public.mod_events (user_id, type, kind, source, snippet, ref) values (u, 'review', hit.kind, tg_table_name, left(t, 300), new.id); end if; return new; end if;
  perform public.mod_strike(u, hit.kind, tg_table_name, case when tg_table_name = 'messages' then '(blocked private message)' else t end); return null; end $$;
drop trigger if exists mod_text_t on public.messages; create trigger mod_text_t before insert on public.messages for each row execute function public.mod_text();
drop trigger if exists mod_text_t on public.social_profiles; create trigger mod_text_t before insert or update of username, display_name, bio, gender, goals on public.social_profiles for each row execute function public.mod_text();

-- a reported message shows up for the founder, only if the person who got it reported it
alter table public.reports add column if not exists message_id uuid references public.messages(id) on delete set null;
create or replace function public.mod_list() returns json language plpgsql stable security definer set search_path = public as $$
begin if not public.is_founder(auth.uid()) then raise exception 'Founder only'; end if;
  return json_build_object(
    'events', (select coalesce(json_agg(x), '[]'::json) from (select e.id, e.user_id, e.type, e.kind, e.source, e.snippet, e.ref, e.note, e.active, e.seen, e.created_at, sp.username, coalesce(sp.display_name, pr.name) as name from public.mod_events e left join public.social_profiles sp on sp.id = e.user_id left join public.profiles pr on pr.id = e.user_id order by e.id desc limit 80) x),
    'reports', (select coalesce(json_agg(x), '[]'::json) from (select r.id, r.reason, r.created_at, r.post_id, r.comment_id, r.story_id, r.message_id, coalesce(m.user_id, c.user_id, r.user_id, p.user_id, s.user_id) as user_id, coalesce(p.caption, nullif(c.body, ''), s.body, nullif(m.body, '')) as body, coalesce(c.att, m.att) as att, coalesce(p.media_type, case when s.id is not null then 'story' end) as media_type, sp.username, rp.username as by from public.reports r left join public.posts p on p.id = r.post_id left join public.post_comments c on c.id = r.comment_id left join public.stories s on s.id = r.story_id left join public.messages m on m.id = r.message_id and m.to_id = r.reporter left join public.social_profiles sp on sp.id = coalesce(m.user_id, c.user_id, r.user_id, p.user_id, s.user_id) left join public.social_profiles rp on rp.id = r.reporter where r.open order by r.id desc limit 60) x),
    'people', (select coalesce(json_agg(x), '[]'::json) from (select s.user_id, public.mod_now(s.user_id) as status, s.until, s.reason, public.mod_strikes(s.user_id) as strikes, sp.username, coalesce(sp.display_name, pr.name) as name from public.mod_status s left join public.social_profiles sp on sp.id = s.user_id left join public.profiles pr on pr.id = s.user_id where public.mod_now(s.user_id) <> 'ok' order by s.updated_at desc) x)); end $$;

-- ---------- "I'm at": where someone says they are, for a few hours. No tracking: they tap it, or a saved place does it for them ----------
create table if not exists public.spots (
  user_id uuid primary key references auth.users(id) on delete cascade,
  label text not null check (char_length(label) between 1 and 30),
  note text check (char_length(note) <= 80),
  lat double precision, lng double precision,
  friends boolean not null default true,
  circles uuid[] not null default '{}',
  at timestamptz not null default now(),
  until timestamptz not null
);
alter table public.spots enable row level security;
alter table public.places add column if not exists friends boolean not null default false;
create or replace function public.spot_to(u uuid) returns uuid[] language sql stable security definer set search_path = public as $$
  select coalesce(array_agg(distinct x), '{}') from (
    select case when f.requester = u then f.addressee else f.requester end as x from public.friendships f, public.spots s where s.user_id = u and s.friends and f.status = 'accepted' and u in (f.requester, f.addressee)
    union select o.user_id from public.spots s join public.circle_members me on me.user_id = u and me.circle_id = any(s.circles) join public.circle_members o on o.circle_id = me.circle_id where s.user_id = u and o.user_id <> u) q
  where not public.is_minor(u) or public.are_friends(u, x) $$;
create or replace function public.spot_set(l text, n text, la double precision, lo double precision, fr boolean, cs uuid[], hrs int) returns json language plpgsql security definer set search_path = public as $$
declare u uuid := auth.uid(); hit public.mod_terms; begin
  if u is null then raise exception 'Sign in first.'; end if;
  if public.is_under13(u) then raise exception 'Places are for members 16 and up.'; end if;
  perform public.mod_gate(u); hit := public.mod_scan(concat_ws(' . ', l, n));
  if hit.id is not null and hit.level = 'block' then raise exception 'That breaks the rules. Hate speech isn''t allowed here.'; end if;
  if trim(coalesce(l, '')) = '' then raise exception 'Say where you are.'; end if;
  if public.is_minor(u) then la := null; lo := null; end if;
  delete from public.spots where until < now() - interval '1 hour';
  if la is null or lo is null or la not between -90 and 90 or lo not between -180 and 180 then la := null; lo := null; end if;
  insert into public.spots (user_id, label, note, lat, lng, friends, circles, at, until) values (u, left(trim(l), 30), nullif(left(trim(coalesce(n, '')), 80), ''), la, lo, coalesce(fr, true),
    array(select circle_id from public.circle_members where user_id = u and circle_id = any(coalesce(cs, '{}'))), now(), now() + make_interval(hours => greatest(1, least(coalesce(hrs, 3), 12))))
  on conflict (user_id) do update set label = excluded.label, note = excluded.note, lat = excluded.lat, lng = excluded.lng, friends = excluded.friends, circles = excluded.circles, at = excluded.at, until = excluded.until;
  return json_build_object('ok', true, 'people', cardinality(public.spot_to(u))); end $$;
create or replace function public.spot_clear() returns void language sql security definer set search_path = public as $$ delete from public.spots where user_id = auth.uid() $$;
create or replace function public.spots_now() returns json language sql stable security definer set search_path = public as $$
  select coalesce(json_agg(json_build_object('uid', s.user_id, 'label', s.label, 'note', s.note, 'lat', s.lat, 'lng', s.lng, 'at', s.at, 'until', s.until, 'me', s.user_id = auth.uid(), 'friends', s.friends) order by s.at desc), '[]'::json)
  from public.spots s where auth.uid() is not null and s.until > now() and (s.user_id = auth.uid() or (auth.uid() = any(public.spot_to(s.user_id)) and not public.mod_hidden(s.user_id)
    and not exists (select 1 from public.loc_prefs lp where lp.user_id = s.user_id and lp.paused))) $$;

-- saved places can now ping friends too, and arriving shows you as "there" until you leave
create or replace function public.place_ping(tok text, ev text, late boolean) returns json
language plpgsql security definer set search_path = public as $$
declare p record; l record; quiet boolean := coalesce(late, false); teen boolean;
begin
  if ev not in ('arrive','leave') then return null; end if;
  select * into p from public.places where token = tok for update;
  if not found then return null; end if;
  if public.is_under13(p.user_id) or exists (select 1 from public.loc_prefs where user_id = p.user_id and paused) then return json_build_object('name', p.name, 'quiet', true); end if;
  teen := public.is_minor(p.user_id);
  delete from public.place_events where user_id = p.user_id and at < now() - interval '7 days';
  if (select count(*) from public.place_events where user_id = p.user_id and at > now() - interval '1 day') >= 40 then return null; end if;
  select * into l from public.place_events where place_id = p.id order by at desc limit 1;
  if found then
    if l.kind = ev and l.at > now() - interval '18 hours' then return json_build_object('name', p.name, 'quiet', true); end if;
    if l.at > now() - interval '2 minutes' then quiet := true; end if;
  end if;
  insert into public.place_events (place_id, user_id, kind) values (p.id, p.user_id, ev);
  if ev = 'arrive' and (p.friends or cardinality(p.circles) > 0) then
    insert into public.spots (user_id, label, note, lat, lng, friends, circles, at, until) values (p.user_id, p.name, null, case when p.show_pin and not teen then p.lat end, case when p.show_pin and not teen then p.lng end, p.friends, p.circles, now(), now() + interval '6 hours')
    on conflict (user_id) do update set label = excluded.label, note = null, lat = excluded.lat, lng = excluded.lng, friends = excluded.friends, circles = excluded.circles, at = excluded.at, until = excluded.until;
  elsif ev = 'leave' then delete from public.spots where user_id = p.user_id and label = p.name; end if;
  return json_build_object('uid', p.user_id, 'pid', p.id, 'name', p.name, 'quiet', quiet, 'to',
    (select coalesce(json_agg(distinct x), '[]'::json) from (
      select o.user_id as x from public.circle_members me join public.circle_members o on o.circle_id = me.circle_id where me.user_id = p.user_id and me.circle_id = any(p.circles) and o.user_id <> p.user_id
      union select case when f.requester = p.user_id then f.addressee else f.requester end from public.friendships f where p.friends and f.status = 'accepted' and p.user_id in (f.requester, f.addressee)) q
      where not teen or public.are_friends(p.user_id, x)));
end $$;

-- ---------- files ----------
update storage.buckets set allowed_mime_types = array['image/jpeg','image/png','image/webp','image/gif','image/heic','video/mp4','video/quicktime','video/webm'] where id = 'social';
drop policy if exists social_read on storage.objects;
create policy social_read on storage.objects for select to authenticated using (bucket_id = 'social' and (
  (storage.foldername(name))[1] = auth.uid()::text or storage.filename(name) like 'avatar-%'
  or exists (select 1 from public.posts p where p.media_path = objects.name)
  or exists (select 1 from public.stories s where s.media_path = objects.name or s.overlay_path = objects.name)
  or exists (select 1 from public.social_profiles b where b.banner_path = objects.name)
  or exists (select 1 from public.stickers k where k.path = objects.name)));

-- ---------- grants (this project never grants by itself) ----------
revoke all on public.stickers, public.messages, public.spots from anon, authenticated;
grant select on public.stickers to authenticated;
grant select, delete on public.messages to authenticated;
grant insert (user_id, to_id, body, att) on public.messages to authenticated;
grant all on public.stickers, public.messages, public.spots to service_role;
revoke execute on function public.sticker_del(uuid), public.can_dm(uuid), public.dm_inbox(), public.dm_thread(uuid, timestamptz), public.dm_seen(uuid), public.spot_to(uuid), public.spot_set(text, text, double precision, double precision, boolean, uuid[], int), public.spot_clear(), public.spots_now() from public, anon, authenticated;
grant execute on function public.sticker_del(uuid), public.can_dm(uuid), public.dm_inbox(), public.dm_thread(uuid, timestamptz), public.dm_seen(uuid), public.spot_set(text, text, double precision, double precision, boolean, uuid[], int), public.spot_clear(), public.spots_now() to authenticated;
grant execute on function public.spot_to(uuid) to service_role;
notify pgrst, 'reload schema';
select 'v5 ok' as status;
