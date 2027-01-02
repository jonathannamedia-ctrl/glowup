-- v8.5b founder tools leave the app. Everything runs from the founder's sheet now, and no login in the app can use them, not even the founder's
-- 1) tags (Tester, OG, ...). Nobody can give themselves one: the trigger copies them from a table only the server writes
create table if not exists public.member_tags (user_id uuid primary key references auth.users(id) on delete cascade, tags text[] not null);
alter table public.member_tags enable row level security;
revoke all on public.member_tags from anon, authenticated;
alter table public.social_profiles add column if not exists tags text[] not null default '{}';
create or replace function public.sp_set_tags() returns trigger language plpgsql security definer set search_path = public as $$
begin new.tags := coalesce((select t.tags from member_tags t where t.user_id = new.id), '{}'); return new; end $$;
revoke execute on function public.sp_set_tags() from public, anon, authenticated;
drop trigger if exists sp_tags on public.social_profiles; create trigger sp_tags before insert or update on public.social_profiles for each row execute function public.sp_set_tags();
CREATE OR REPLACE FUNCTION public.people(ids uuid[])
 RETURNS json
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select coalesce(json_agg(case when p.id = auth.uid() or (p.public and not p.minor) or public.are_friends(auth.uid(), p.id)
    then json_build_object('id', p.id, 'username', p.username, 'display_name', p.display_name, 'bio', p.bio, 'avatar_path', p.avatar_path, 'streak', p.streak, 'best_streak', p.best_streak, 'streak_on', p.streak_on, 'public', p.public, 'founder', p.founder, 'amb', p.amb, 'tags', p.tags,
      'banner_path', p.banner_path, 'gender', p.gender, 'goals', p.goals, 'xp', p.xp, 'pins', p.pins,
      'invited', (select count(*) from public.members m where m.invited_by = p.id and exists (select 1 from public.profiles x where x.id = m.id)))
    else json_build_object('id', p.id, 'username', p.username, 'display_name', p.display_name, 'avatar_path', p.avatar_path, 'public', false, 'founder', p.founder, 'amb', p.amb, 'tags', p.tags, 'locked', true) end), '[]'::json)
  from public.social_profiles p where auth.uid() is not null and p.id = any(ids[1:200]) and not public.blk(auth.uid(), p.id) $function$;
CREATE OR REPLACE FUNCTION public.global_board(d date)
 RETURNS json
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  with b as (select p.id, p.username, p.display_name, p.avatar_path, p.founder, p.amb, p.tags, p.best_streak, p.streak_on, p.public, p.xp, case when p.streak_on >= least(d, current_date + 1) - 1 then p.streak else 0 end as streak
      from public.social_profiles p where p.public and not p.minor and not public.mod_hidden(p.id) and not public.blk(auth.uid(), p.id)),
    r as (select b.*, row_number() over (order by streak desc, best_streak desc, username) as rank from b)
  select case when auth.uid() is null then null else json_build_object('total', (select count(*) from r), 'mine', (select rank from r where id = auth.uid()),
    'rows', (select coalesce(json_agg(x order by x.rank), '[]'::json) from (select * from r where rank <= 100 or id = auth.uid()) x)) end $function$;
create or replace function public.mb_rows() returns json language sql stable security definer set search_path = public as $$
  select coalesce(json_agg(json_build_object('no', m.member_no, 'name', coalesce(nullif(s.display_name, ''), nullif(p.answers->>'name', '')), 'username', s.username, 'email', u.email, 'at', m.joined_at,
    'by', case when m.invited_by is null then null else coalesce(i.display_name, i.username, 'Member ' || (select x.member_no from members x where x.id = m.invited_by)) end,
    'seen', d.seen, 'days', d.days, 'week', d.week, 'streak', case when s.streak_on >= uday(m.id) - 1 then s.streak else 0 end, 'setup', p.id is not null,
    'tags', coalesce(s.tags, '{}'), 'mod', mod_now(m.id), 'until', (select z.until from mod_status z where z.user_id = m.id), 'why', (select z.reason from mod_status z where z.user_id = m.id)) order by m.member_no), '[]'::json)
  from members m join auth.users u on u.id = m.id left join social_profiles s on s.id = m.id left join profiles p on p.id = m.id left join social_profiles i on i.id = m.invited_by
  left join lateral (select max(day) seen, count(*) filter (where did) days, count(*) filter (where did and day > uday(m.id) - 7) week from member_days where user_id = m.id) d on true
  where m.id <> 'b07b07b0-0000-4000-8000-000000000001' $$;
create or replace function public.admin_act(act text, no int, mail text, hours numeric default null, why text default null) returns json language plpgsql security definer set search_path = public as $$
declare u uuid; tg text[]; begin
  select m.id into u from members m join auth.users a on a.id = m.id where m.member_no = no and lower(a.email) = lower(trim(mail));
  if u is null then return json_build_object('error', 'Couldn''t find that person. Wait for the sheet to refresh and try again.'); end if;
  if act = 'tag' then -- works on everybody, the founder too. Two at most, picked only from the sheet
    select coalesce(array_agg(x order by o), '{}') into tg from (select x, min(o) o from (select left(trim(regexp_replace(y, '[^[:alnum:] ''&.!-]', '', 'g')), 14) x, o from unnest(string_to_array(coalesce(why, ''), ',')) with ordinality z(y, o)) q where x <> '' and lower(x) <> 'founder' group by x order by o limit 2) w;
    if tg = '{}' then delete from member_tags where user_id = u; else insert into member_tags (user_id, tags) values (u, tg) on conflict (user_id) do update set tags = excluded.tags; end if;
    update social_profiles set updated_at = updated_at where id = u; return json_build_object('ok', true, 'id', u);
  end if;
  if no = 1 or u = 'b07b07b0-0000-4000-8000-000000000001' then return json_build_object('error', 'You can''t do that to this account.'); end if;
  why := nullif(left(trim(coalesce(why, '')), 200), '');
  if act = 'suspend' then
    if hours is not null and (hours <= 0 or hours > 87600) then return json_build_object('error', 'Pick a time between 1 hour and 10 years.'); end if;
    perform mod_set(u, 'banned', hours, why); insert into mod_events (user_id, type, note, by_user, seen) values (u, 'ban', why, (select id from members where member_no = 1), true);
  elsif act = 'lift' then
    perform mod_set(u, 'ok', null, null); insert into mod_events (user_id, type, by_user, seen) values (u, 'clear', (select id from members where member_no = 1), true);
  elsif act = 'why' then -- a new reason for someone who's suspended already
    if not mod_out(u) then return json_build_object('error', 'They aren''t suspended.'); end if;
    update mod_status set reason = why, updated_at = now() where user_id = u; return json_build_object('ok', true, 'id', u);
  elsif act = 'delete' then
    -- a stolen sheet can't empty the app in one go
    if (select count(*) from admin_log l where l.act = 'delete' and l.at > now() - interval '24 hours') >= 20 then return json_build_object('error', '20 deletes a day is the limit. Try again tomorrow.'); end if;
  else return json_build_object('error', 'Unknown action.'); end if;
  insert into admin_log (act, member_no, hours) values (act, no, hours);
  return json_build_object('ok', true, 'id', u); end $$;

-- 2) the old founder functions: closed for every app login
do $$ declare r record; begin
  for r in select p.oid::regprocedure f from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.prosrc like '%''Founder only''%' loop
    execute format('revoke execute on function %s from public, anon, authenticated', r.f); end loop; end $$;
create or replace function public.story_mod(s uuid) returns boolean language sql stable security definer set search_path = public as $$ select false $$;
create or replace function public.sticker_del(sid uuid) returns json language plpgsql security definer set search_path = public as $$
begin delete from public.stickers where id = sid and user_id = auth.uid(); if not found then raise exception 'That one isn''t yours.'; end if; return json_build_object('ok', true); end $$;

-- 3) the same tools for the sheet, server only
create or replace function public.adm_as() returns uuid language plpgsql security definer set search_path = public as $$
declare f uuid := (select id from members where member_no = 1); begin
  perform set_config('request.jwt.claim.sub', f::text, true), set_config('request.jwt.claims', json_build_object('sub', f, 'role', 'authenticated')::text, true); return f; end $$;
create or replace function public.adm_list() returns json language sql stable security definer set search_path = public as $$
  select coalesce(json_agg(q order by q.at desc), '[]'::json) from (
    select 'R' || r.id id, r.created_at at, 'Reported' kind, coalesce(sp.username, pname(w.u)) who, coalesce(p.caption, nullif(c.body, ''), s.body, nullif(m.body, '')) body, r.reason why, rp.username by,
      coalesce(p.media_path, s.media_path) media, coalesce(p.media_type, case when s.id is not null then 'story' end) mtype, coalesce(c.att, m.att) att,
      case when c.id is not null then 'comment' when p.id is not null then 'post' when s.id is not null then 'story' when m.id is not null then 'message' end what
    from reports r left join posts p on p.id = r.post_id left join post_comments c on c.id = r.comment_id left join stories s on s.id = r.story_id left join messages m on m.id = r.message_id and m.to_id = r.reporter
      cross join lateral (select coalesce(m.user_id, c.user_id, r.user_id, p.user_id, s.user_id) u) w left join social_profiles sp on sp.id = w.u left join social_profiles rp on rp.id = r.reporter where r.open
    union all
    select 'E' || e.id, e.created_at, case e.type when 'strike' then 'Blocked by the filter' else 'Maybe bad, it is up' end, coalesce(sp.username, pname(e.user_id)), e.snippet, e.kind, null, null, null, null, e.source
    from mod_events e left join social_profiles sp on sp.id = e.user_id where not e.seen and (e.type = 'review' or (e.type = 'strike' and e.active))
    order by 2 desc limit 200) q $$;
create or replace function public.adm_do(ref text, act text) returns json language plpgsql security definer set search_path = public as $$
declare k text := left(ref, 1); n bigint; r reports%rowtype; e mod_events%rowtype; u uuid; f uuid := adm_as(); begin
  if ref !~ '^[RE]\d{1,12}$' or act not in ('del', 'warn', 'timeout', 'clear') then return json_build_object('error', 'Unknown action.'); end if; n := substr(ref, 2)::bigint;
  if k = 'R' then
    select * into r from reports where id = n and open; if not found then return json_build_object('error', 'That one is handled already.'); end if;
    u := coalesce((select user_id from messages where id = r.message_id), (select user_id from post_comments where id = r.comment_id), r.user_id, (select user_id from posts where id = r.post_id), (select user_id from stories where id = r.story_id));
    if act = 'del' then
      if r.comment_id is not null then perform mod_act('del_comment', null, r.comment_id::text); elsif r.post_id is not null then perform mod_act('del_post', null, r.post_id::text);
      elsif r.story_id is not null then perform mod_del_story(r.story_id); elsif r.message_id is not null then delete from messages where id = r.message_id;
      else return json_build_object('error', 'There''s nothing to delete here. Use the Members tab for the person.'); end if;
    elsif act in ('warn', 'timeout') then if u is null or u = f then return json_build_object('error', 'You can''t do that to this account.'); end if; perform mod_act(act, u); end if;
    update reports set open = false where id = n;
  else
    select * into e from mod_events where id = n and not seen; if not found then return json_build_object('error', 'That one is handled already.'); end if;
    if act = 'del' then
      if e.type = 'strike' or e.ref is null or e.source not in ('posts', 'post_comments') then return json_build_object('error', case when e.type = 'strike' then 'The filter blocked it, so it never went up.' else 'There''s nothing to delete here. Use the Members tab for the person.' end); end if;
      perform mod_act(case e.source when 'posts' then 'del_post' else 'del_comment' end, null, e.ref::text);
    elsif act in ('warn', 'timeout') then if e.user_id = f then return json_build_object('error', 'You can''t do that to this account.'); end if; perform mod_act(act, e.user_id);
    end if;
    update mod_events set seen = true, active = active and not (act = 'clear' and type = 'strike') where id = n;
  end if; return json_build_object('ok', true); end $$;
create or replace function public.adm_nums() returns json language plpgsql security definer set search_path = public as $$
begin perform adm_as(); return json_build_object('ai', ai_spend(), 'steps', step_list(30), 'stay', stay_list()); end $$;
revoke execute on function public.adm_as(), public.adm_list(), public.adm_do(text, text), public.adm_nums() from public, anon, authenticated;
grant execute on function public.adm_list(), public.adm_do(text, text), public.adm_nums() to service_role;

-- 4) a report buzzes the founder, since there's no panel in the app to look at. Blocking someone files one too, that stays quiet
create or replace function public.report_ping() returns trigger language plpgsql security definer set search_path = public as $$
begin if new.reason is distinct from 'blocked this person' then
  begin perform net.http_post(url := 'https://zwjfgzvulmthyqhzwsaq.supabase.co/functions/v1/push', headers := '{"Content-Type":"application/json"}'::jsonb, body := jsonb_build_object('action', 'newrep', 'id', new.id), timeout_milliseconds := 15000); exception when others then null; end; end if; return new; end $$;
revoke execute on function public.report_ping() from public, anon, authenticated;
drop trigger if exists report_ping on public.reports; create trigger report_ping after insert on public.reports for each row execute function public.report_ping();
notify pgrst, 'reload schema';
