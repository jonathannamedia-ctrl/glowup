-- v6.0: block people, delete your own account, invites that land in a circle, and a count of how far new people get.
create table if not exists public.blocks (
  blocker uuid not null references auth.users(id) on delete cascade,
  blocked uuid not null references auth.users(id) on delete cascade,
  at timestamptz not null default now(),
  primary key (blocker, blocked), check (blocker <> blocked));
create index if not exists blocks_other on public.blocks (blocked);
alter table public.blocks enable row level security;
revoke all on public.blocks from anon, authenticated;
grant all on public.blocks to service_role;
-- no policies: people only reach it through the functions below, so nobody can look up who blocked them

create or replace function public.blk(a uuid, b uuid) returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.blocks where (blocker = a and blocked = b) or (blocker = b and blocked = a)) $$;

create or replace function public.block_person(u uuid) returns json language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); begin
  if me is null then raise exception 'not signed in'; end if;
  if u is null or u = me then return json_build_object('ok', false); end if;
  if not exists (select 1 from auth.users where id = u) then return json_build_object('ok', false); end if;
  if (select count(*) from public.blocks where blocker = me) >= 500 then return json_build_object('ok', false); end if;
  if exists (select 1 from public.blocks where blocker = me and blocked = u) then return json_build_object('ok', true); end if;
  insert into public.blocks (blocker, blocked) values (me, u) on conflict do nothing;
  delete from public.friendships where (requester = me and addressee = u) or (requester = u and addressee = me);
  delete from public.notes where (user_id = me and from_id = u) or (user_id = u and from_id = me);
  insert into public.reports (reporter, user_id, reason) select me, u, 'blocked this person'
    where not exists (select 1 from public.reports where reporter = me and user_id = u and reason = 'blocked this person' and created_at > now() - interval '30 days');
  return json_build_object('ok', true); end $$;

create or replace function public.unblock_person(u uuid) returns void language sql security definer set search_path = public as $$
  delete from public.blocks where blocker = auth.uid() and blocked = u $$;

create or replace function public.my_blocks() returns json language sql stable security definer set search_path = public as $$
  select coalesce(json_agg(json_build_object('id', b.blocked, 'username', p.username, 'name', coalesce(p.display_name, p.username), 'at', b.at) order by b.at desc), '[]'::json)
  from public.blocks b left join public.social_profiles p on p.id = b.blocked where b.blocker = auth.uid() $$;

-- "restrictive" rules sit on top of every other rule: whatever else allows it, a block says no
drop policy if exists po_blk on public.posts;
create policy po_blk on public.posts as restrictive for select to authenticated using (user_id = auth.uid() or not public.blk(auth.uid(), user_id));
drop policy if exists st_blk on public.stories;
create policy st_blk on public.stories as restrictive for select to authenticated using (user_id = auth.uid() or not public.blk(auth.uid(), user_id) or public.story_mod(id));
drop policy if exists cm_blk on public.post_comments;
create policy cm_blk on public.post_comments as restrictive for select to authenticated using (user_id = auth.uid() or not public.blk(auth.uid(), user_id));
drop policy if exists lk_blk on public.post_likes;
create policy lk_blk on public.post_likes as restrictive for select to authenticated using (user_id = auth.uid() or not public.blk(auth.uid(), user_id));
drop policy if exists sp_blk on public.social_profiles;
create policy sp_blk on public.social_profiles as restrictive for select to authenticated using (id = auth.uid() or not public.blk(auth.uid(), id));
drop policy if exists fr_blk on public.friendships;
create policy fr_blk on public.friendships as restrictive for insert to authenticated with check (not public.blk(requester, addressee));
drop policy if exists fr_blk_u on public.friendships;
create policy fr_blk_u on public.friendships as restrictive for update to authenticated using (not public.blk(requester, addressee));
drop policy if exists dm_blk on public.messages;
create policy dm_blk on public.messages as restrictive for select to authenticated using (not public.blk(user_id, to_id));
drop policy if exists dm_blk_a on public.messages;
create policy dm_blk_a on public.messages as restrictive for insert to authenticated with check (not public.blk(user_id, to_id));

-- the functions that skip those rules get the same check
CREATE OR REPLACE FUNCTION public.are_friends(a uuid, b uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select exists (select 1 from public.friendships where status = 'accepted' and ((requester = a and addressee = b) or (requester = b and addressee = a))) and not public.blk(a, b)
$function$;

CREATE OR REPLACE FUNCTION public.people(ids uuid[])
 RETURNS json
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select coalesce(json_agg(case when p.id = auth.uid() or (p.public and not p.minor) or public.are_friends(auth.uid(), p.id)
    then json_build_object('id', p.id, 'username', p.username, 'display_name', p.display_name, 'bio', p.bio, 'avatar_path', p.avatar_path, 'streak', p.streak, 'best_streak', p.best_streak, 'streak_on', p.streak_on, 'public', p.public, 'founder', p.founder,
      'banner_path', p.banner_path, 'gender', p.gender, 'goals', p.goals, 'xp', p.xp)
    else json_build_object('id', p.id, 'username', p.username, 'display_name', p.display_name, 'avatar_path', p.avatar_path, 'public', false, 'founder', p.founder, 'locked', true) end), '[]'::json)
  from public.social_profiles p where auth.uid() is not null and p.id = any(ids[1:200]) and not public.blk(auth.uid(), p.id) $function$;

CREATE OR REPLACE FUNCTION public.global_board(d date)
 RETURNS json
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  with b as (select p.id, p.username, p.display_name, p.avatar_path, p.founder, p.best_streak, p.streak_on, p.public, p.xp, case when p.streak_on >= least(d, current_date + 1) - 1 then p.streak else 0 end as streak
      from public.social_profiles p where p.public and not p.minor and not public.mod_hidden(p.id) and not public.blk(auth.uid(), p.id)),
    r as (select b.*, row_number() over (order by streak desc, best_streak desc, username) as rank from b)
  select case when auth.uid() is null then null else json_build_object('total', (select count(*) from r), 'mine', (select rank from r where id = auth.uid()),
    'rows', (select coalesce(json_agg(x order by x.rank), '[]'::json) from (select * from r where rank <= 100 or id = auth.uid()) x)) end $function$;

CREATE OR REPLACE FUNCTION public.dm_inbox()
 RETURNS json
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select coalesce(json_agg(x order by x.at desc), '[]'::json) from (
    select distinct on (o) case when m.user_id = auth.uid() then m.to_id else m.user_id end as o, m.body, m.att, m.created_at as at, m.user_id = auth.uid() as mine,
      (select count(*) from public.messages u where u.to_id = auth.uid() and u.user_id = case when m.user_id = auth.uid() then m.to_id else m.user_id end and u.read_at is null) as unread
    from public.messages m where auth.uid() in (m.user_id, m.to_id) and not public.blk(m.user_id, m.to_id) order by o, m.created_at desc) x $function$;

CREATE OR REPLACE FUNCTION public.dm_thread(o uuid, before timestamp with time zone DEFAULT NULL::timestamp with time zone)
 RETURNS json
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select json_build_object('can', public.can_dm(o), 'rows', (select coalesce(json_agg(x order by x.created_at), '[]'::json) from (
    select id, user_id, body, att, created_at, read_at from public.messages where least(user_id, to_id) = least(auth.uid(), o) and greatest(user_id, to_id) = greatest(auth.uid(), o)
      and auth.uid() in (user_id, to_id) and not public.blk(user_id, to_id) and (before is null or created_at < before) order by created_at desc limit 60) x)) $function$;

CREATE OR REPLACE FUNCTION public.founder_friend(u uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare f uuid; kid boolean; begin
  select id into f from public.members where member_no = 1;
  if f is null or f = u or u = 'b07b07b0-0000-4000-8000-000000000001' then return; end if;
  if exists (select 1 from public.friendships where (requester = f and addressee = u) or (requester = u and addressee = f)) then return; end if;
  if public.blk(f, u) then return; end if;
  kid := coalesce((select minor from public.social_profiles where id = u), false) or coalesce(public.is_minor(u), false);
  insert into public.friendships (requester, addressee, status) values (f, u, case when kid then 'pending' else 'accepted' end) on conflict do nothing;
exception when others then null; -- never let this stop someone from joining
end $function$;

CREATE OR REPLACE FUNCTION public.locks_now()
 RETURNS json
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select coalesce(json_agg(json_build_object('id', l.id, 'uid', l.user_id, 'what', l.what, 'mins', l.mins, 'ends', l.ends_at) order by l.ends_at desc), '[]'::json) from locks l
  where l.done is null and not l.quiet and l.ends_at > now() and l.user_id <> auth.uid() and not public.blk(auth.uid(), l.user_id) and (public.are_friends(auth.uid(), l.user_id)
    or (not public.is_minor(l.user_id) and exists (select 1 from circle_members a join circle_members b on a.circle_id = b.circle_id where a.user_id = auth.uid() and b.user_id = l.user_id))) $function$;

CREATE OR REPLACE FUNCTION public.spot_to(u uuid)
 RETURNS uuid[]
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select coalesce(array_agg(distinct x), '{}') from (
    select case when f.requester = u then f.addressee else f.requester end as x from public.friendships f, public.spots s where s.user_id = u and s.friends and f.status = 'accepted' and u in (f.requester, f.addressee)
    union select o.user_id from public.spots s join public.circle_members me on me.user_id = u and me.circle_id = any(s.circles) join public.circle_members o on o.circle_id = me.circle_id where s.user_id = u and o.user_id <> u) q
  where not public.blk(u, x) and (not public.is_minor(u) or public.are_friends(u, x)) $function$;

CREATE OR REPLACE FUNCTION public.circle_board(cid uuid, d date)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare out json;
begin
  if not public.in_circle(cid) then raise exception 'Not in this circle'; end if;
  select json_build_object(
    'circle', (select json_build_object('id', c.id, 'name', c.name, 'code', c.code, 'owner', c.owner, 'mine', c.owner = auth.uid()) from public.circles c where c.id = cid),
    'pact', (select json_build_object('id', p.id, 'title', p.title, 'rules', p.rules, 'starts', p.starts, 'ends', p.ends,
                     'signed', (select coalesce(json_agg(s.user_id), '[]'::json) from public.pact_signs s where s.pact_id = p.id))
             from public.pacts p where p.circle_id = cid and not p.ended order by p.created_at desc limit 1),
    'members', (select coalesce(json_agg(row_to_json(x) order by x.me desc, x.joined), '[]'::json) from (
      select m.user_id as id, m.user_id = auth.uid() as me, m.role, m.joined_at as joined, m.share,
             coalesce(sp.display_name, sp.username, pr.name, 'Member') as name, sp.username, sp.avatar_path as avatar, mb.member_no as no,
             case when (m.share->>'streak')::boolean is not false then
               case when sp.streak_on >= d - 1 then coalesce(sp.streak, 0) else 0 end end as streak,
             public.day_total(m.user_id, d) as total,
             public.day_done(m.user_id, d) as done,
             case when (m.share->>'checklist')::boolean then
               (select json_agg(json_build_object('t', h->>'text', 'g', h->>'group', 'ok', (dd.data->>(h->>'id')) = 'true'))
                  from jsonb_array_elements(coalesce(pr.plan->'habits','[]'::jsonb)) h where public.hab_on(h, d)) end as checklist,
             case when (m.share->>'journal')::boolean then public.shared_note(m.user_id, d) end as journal,
             case when (m.share->>'gym')::boolean then coalesce((dd.data->>'gym')::boolean, false) end as gym,
             case when (m.share->>'water')::boolean then coalesce((dd.data->>'water')::int, 0) end as water,
             case when (m.share->>'food')::boolean then
               (select coalesce(sum((e->>'cal')::numeric), 0)::int from jsonb_array_elements(coalesce(dd.data->'log','[]'::jsonb)) e) end as cal,
             case when (m.share->>'week')::boolean then
               (select json_agg(public.day_done(m.user_id, g::date) order by g) from generate_series(d - 6, d, interval '1 day') g) end as week,
             (select count(*)::int from public.pacts p, generate_series(p.starts, least(p.ends, d), interval '1 day') g
                where p.circle_id = cid and not p.ended
                  and public.day_ok(m.user_id, g::date)) as kept
      from public.circle_members m
      left join public.social_profiles sp on sp.id = m.user_id
      left join public.profiles pr on pr.id = m.user_id
      left join public.members mb on mb.id = m.user_id
      left join public.days dd on dd.user_id = m.user_id and dd.day = d
      where m.circle_id = cid and not public.blk(auth.uid(), m.user_id)) x)
  ) into out;
  return out;
end $function$;

CREATE OR REPLACE FUNCTION public.circle_extra(cid uuid)
 RETURNS json
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if not public.in_circle(cid) then raise exception 'Not in this circle'; end if;
  return json_build_object(
    'signs', (select coalesce(json_agg(json_build_object('id', s.user_id, 'sig', s.sig, 'at', s.signed_at)), '[]'::json) from public.pact_signs s
       where s.pact_id = (select p.id from public.pacts p where p.circle_id = cid and not p.ended order by p.created_at desc limit 1) and not public.blk(auth.uid(), s.user_id)),
    'places', (select coalesce(json_agg(json_build_object('id', q.id, 'uid', q.user_id, 'name', q.name, 'kind', q.kind, 'at', q.at,
         'lat', case when q.pin then q.lat end, 'lng', case when q.pin then q.lng end, 'r', case when q.pin then q.radius end) order by q.at desc nulls last), '[]'::json)
       from (select p.*, e.kind, e.at, (p.user_id = auth.uid() or (p.show_pin and not public.is_minor(p.user_id))) as pin
         from public.places p join public.circle_members m on m.circle_id = cid and m.user_id = p.user_id and not public.blk(auth.uid(), p.user_id)
         left join lateral (select kind, at from public.place_events x where x.place_id = p.id and x.at > now() - interval '18 hours' order by x.at desc limit 1) e on true
         where cid = any(p.circles) and not public.is_under13(p.user_id)
           and (p.user_id = auth.uid() or not public.is_minor(p.user_id) or public.are_friends(auth.uid(), p.user_id))
           and not exists (select 1 from public.loc_prefs lp where lp.user_id = p.user_id and lp.paused)) q));
end $function$;

CREATE OR REPLACE FUNCTION public.my_circles(d date)
 RETURNS json
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select coalesce(json_agg(json_build_object(
    'id', c.id, 'name', c.name, 'code', c.code, 'mine', c.owner = auth.uid(),
    'count', (select count(*) from public.circle_members x where x.circle_id = c.id),
    'locked', (select count(*) from public.circle_members x
                 left join public.profiles pr on pr.id = x.user_id
                where x.circle_id = c.id
                  and public.day_ok(x.user_id, d)),
    'faces', (select json_agg(json_build_object('name', coalesce(sp.display_name, sp.username, 'M'), 'username', sp.username, 'avatar', sp.avatar_path))
                from (select * from public.circle_members x where x.circle_id = c.id and not public.blk(auth.uid(), x.user_id) order by x.joined_at limit 5) x
                left join public.social_profiles sp on sp.id = x.user_id),
    'pact', (select json_build_object('title', p.title, 'starts', p.starts, 'ends', p.ends) from public.pacts p
               where p.circle_id = c.id and not p.ended order by p.created_at desc limit 1)
  ) order by cm.joined_at), '[]'::json)
  from public.circle_members cm join public.circles c on c.id = cm.circle_id
  where cm.user_id = auth.uid();
$function$;


-- deleting your account: circles you own go to whoever has been there longest, so your friends don't lose theirs
create or replace function public.leave_all(u uuid) returns int language plpgsql security definer set search_path = public as $$
declare c record; nx uuid; n int := 0; begin
  if exists (select 1 from public.members where id = u and member_no = 1) then raise exception 'FOUNDER'; end if;
  for c in select id from public.circles where owner = u loop
    select user_id into nx from public.circle_members where circle_id = c.id and user_id <> u order by joined_at, user_id limit 1;
    if nx is null then continue; end if; -- nobody else in it: it goes with the account
    update public.circles set owner = nx where id = c.id;
    update public.circle_members set role = 'owner' where circle_id = c.id and user_id = nx;
    n := n + 1;
  end loop;
  update public.pacts p set created_by = o.owner from public.circles o where o.id = p.circle_id and p.created_by = u and o.owner <> u;
  delete from public.waitlist w using auth.users a where a.id = u and w.email = lower(a.email);
  return n; end $$;

-- invites: the circle new people land in, picked by the person inviting
alter table public.members add column if not exists invite_circle uuid references public.circles(id) on delete set null;
create or replace function public.set_invite_circle(cid uuid) returns void language plpgsql security definer set search_path = public as $$
begin
  if cid is not null and not public.in_circle(cid) then raise exception 'Not in this circle'; end if;
  update public.members set invite_circle = cid where id = auth.uid(); end $$;
create or replace function public.my_invite_circle() returns uuid language sql stable security definer set search_path = public as $$
  select m.invite_circle from public.members m where m.id = auth.uid() and exists (select 1 from public.circle_members x where x.circle_id = m.invite_circle and x.user_id = m.id) $$;

-- what someone sees before they sign up: who asked them, and which circle. Works signed out, only with a real code
create or replace function public.invite_preview(c text, circ text default '') returns json language plpgsql stable security definer set search_path = public as $$
declare m record; r record; nm text; ok boolean := false; ci jsonb; begin
  c := upper(trim(coalesce(c, ''))); circ := upper(trim(coalesce(circ, '')));
  select * into m from public.members where invite_code = c;
  if found then ok := true; select coalesce(display_name, username) into nm from public.social_profiles where id = m.id;
  elsif exists (select 1 from public.founder_codes where code = c and used_by is null) then ok := true; nm := 'Wakora Lab'; end if;
  if not ok then return json_build_object('ok', false); end if;
  select x.id, x.name, x.code into r from public.circles x where circ <> '' and x.code = circ;
  if not found and m.id is not null then
    select x.id, x.name, x.code into r from public.circles x join public.circle_members cm on cm.circle_id = x.id and cm.user_id = m.id where x.id = m.invite_circle; end if;
  if found then
    ci := jsonb_build_object('name', r.name, 'code', r.code, 'count', (select count(*) from public.circle_members where circle_id = r.id),
      'pact', (select p.title from public.pacts p where p.circle_id = r.id and not p.ended order by p.created_at desc limit 1)); end if;
  return json_build_object('ok', true, 'by', nm, 'no', m.member_no, 'circle', ci); end $$;

-- how far new people get. Only a number per day, never who
create table if not exists public.steps (day date not null, step text not null, n int not null default 0, primary key (day, step));
alter table public.steps enable row level security;
revoke all on public.steps from anon, authenticated;
grant all on public.steps to service_role;
create or replace function public.step(p text) returns void language sql security definer set search_path = public as $$
  insert into public.steps as s (day, step, n) select current_date, p, 1 where p in ('open', 'code', 'account', 'setup', 'circle', 'locked', 'wait')
  on conflict (day, step) do update set n = s.n + 1 where s.n < 100000 $$;
create or replace function public.step_list(days int default 30) returns json language plpgsql stable security definer set search_path = public as $$
begin if not public.is_founder(auth.uid()) then raise exception 'Founder only'; end if;
  return json_build_object('steps', (select coalesce(json_object_agg(step, n), '{}'::json) from (select step, sum(n) n from public.steps where day > current_date - days group by step) x),
    'waiting', (select count(*) from public.waitlist where not invited)); end $$;

revoke execute on function public.blk(uuid, uuid) from public, anon, authenticated;
grant execute on function public.blk(uuid, uuid) to authenticated;
revoke execute on function public.block_person(uuid) from public, anon, authenticated;
grant execute on function public.block_person(uuid) to authenticated;
revoke execute on function public.unblock_person(uuid) from public, anon, authenticated;
grant execute on function public.unblock_person(uuid) to authenticated;
revoke execute on function public.my_blocks() from public, anon, authenticated;
grant execute on function public.my_blocks() to authenticated;
revoke execute on function public.leave_all(uuid) from public, anon, authenticated;
grant execute on function public.leave_all(uuid) to service_role;
revoke execute on function public.set_invite_circle(uuid) from public, anon, authenticated;
grant execute on function public.set_invite_circle(uuid) to authenticated;
revoke execute on function public.my_invite_circle() from public, anon, authenticated;
grant execute on function public.my_invite_circle() to authenticated;
revoke execute on function public.invite_preview(text, text) from public, anon, authenticated;
grant execute on function public.invite_preview(text, text) to anon, authenticated;
revoke execute on function public.step(text) from public, anon, authenticated;
grant execute on function public.step(text) to anon, authenticated;
revoke execute on function public.step_list(integer) from public, anon, authenticated;
grant execute on function public.step_list(integer) to authenticated;
