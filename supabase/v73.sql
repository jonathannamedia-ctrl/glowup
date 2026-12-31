-- v7.3: group chats. Up to 20 people. You can only add your own friends, adults only, same as messages.
create table if not exists public.chat_groups (
  id uuid primary key default gen_random_uuid(), name text check (char_length(name) between 1 and 40),
  owner uuid references auth.users(id) on delete set null, created_at timestamptz not null default now());
create table if not exists public.chat_members (
  group_id uuid not null references public.chat_groups(id) on delete cascade, user_id uuid not null references auth.users(id) on delete cascade,
  at timestamptz not null default now(), read_at timestamptz not null default now(), muted boolean not null default false,
  added_by uuid references auth.users(id) on delete set null, primary key (group_id, user_id));
create index if not exists chat_members_user on public.chat_members (user_id);
create table if not exists public.chat_msgs (
  id uuid primary key default gen_random_uuid(), group_id uuid not null references public.chat_groups(id) on delete cascade,
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade, body text not null default '', att text,
  sys boolean not null default false, created_at timestamptz not null default now(),
  check (char_length(body) <= 1000 and (char_length(body) > 0 or att is not null)));
create index if not exists chat_msgs_group on public.chat_msgs (group_id, created_at desc);
create index if not exists chat_msgs_user on public.chat_msgs (user_id, created_at desc);
alter table public.chat_groups enable row level security; alter table public.chat_members enable row level security; alter table public.chat_msgs enable row level security;
revoke all on public.chat_groups, public.chat_members, public.chat_msgs from anon, authenticated;
grant all on public.chat_groups, public.chat_members, public.chat_msgs to service_role;
grant select, delete on public.chat_msgs to authenticated;
grant insert (group_id, user_id, body, att) on public.chat_msgs to authenticated;
-- groups and members have no policies: people only reach them through the functions below

-- you see what was said since you joined, never from someone you blocked or who blocked you
create or replace function public.gc_sees(g uuid, w timestamptz, u uuid) returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.chat_members where group_id = g and user_id = auth.uid() and w >= at) and (u = auth.uid() or not public.blk(auth.uid(), u)) $$;
create or replace function public.gc_can(g uuid) returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.chat_members where group_id = g and user_id = auth.uid()) and not public.is_minor(auth.uid())
    and (select count(*) < 300 from public.chat_msgs where user_id = auth.uid() and created_at > now() - interval '1 hour') $$;
drop policy if exists gc_read_p on public.chat_msgs;
create policy gc_read_p on public.chat_msgs for select to authenticated using (public.gc_sees(group_id, created_at, user_id));
drop policy if exists gc_add_p on public.chat_msgs;
create policy gc_add_p on public.chat_msgs for insert to authenticated with check (user_id = auth.uid() and public.gc_can(group_id));
drop policy if exists gc_del_p on public.chat_msgs;
create policy gc_del_p on public.chat_msgs for delete to authenticated using (user_id = auth.uid() and not sys);

-- the word filter reads group messages too, and like messages it never copies them to the founder
create or replace function public.mod_text() returns trigger language plpgsql security definer set search_path = public as $$
declare t text; u uuid; hit public.mod_terms; j jsonb := to_jsonb(new); o jsonb; priv boolean := tg_table_name in ('messages', 'chat_msgs'); begin
  if tg_table_name = 'social_profiles' then u := new.id;
    t := concat_ws(' . ', j->>'username', j->>'display_name', j->>'bio', j->>'gender', j->>'goals');
    select to_jsonb(p) into o from public.social_profiles p where p.id = u;
    if o is not null and t = concat_ws(' . ', o->>'username', o->>'display_name', o->>'bio', o->>'gender', o->>'goals') then return new; end if;
  elsif tg_table_name = 'posts' then u := new.user_id; t := j->>'caption'; else u := new.user_id; t := j->>'body'; end if;
  if tg_table_name = 'chat_msgs' and (j->>'sys')::boolean then return new; end if;
  perform public.mod_gate(u);
  hit := public.mod_scan(t);
  if hit.id is null then return new; end if;
  if hit.level = 'review' then
    -- private messages are never sent to the founder unless the other person reports them
    if not priv then insert into public.mod_events (user_id, type, kind, source, snippet, ref) values (u, 'review', hit.kind, tg_table_name, left(t, 300), new.id); end if; return new; end if;
  perform public.mod_strike(u, hit.kind, tg_table_name, case when priv then '(blocked private message)' else t end); return null; end $$;
drop trigger if exists mod_text_t on public.chat_msgs; create trigger mod_text_t before insert on public.chat_msgs for each row execute function public.mod_text();
drop trigger if exists att_guard_t on public.chat_msgs; create trigger att_guard_t before insert on public.chat_msgs for each row execute function public.att_guard();
drop trigger if exists notes_unsend_t on public.chat_msgs; create trigger notes_unsend_t after delete on public.chat_msgs for each row execute function public.notes_unsend();

create or replace function public.gc_nm(u uuid) returns text language sql stable security definer set search_path = public as $$ select left(coalesce((select coalesce(nullif(display_name, ''), username) from public.social_profiles where id = u), 'someone'), 40) $$;
create or replace function public.gc_say(g uuid, t text) returns void language sql security definer set search_path = public as $$ insert into public.chat_msgs (group_id, user_id, body, sys) values (g, auth.uid(), t, true) $$;
-- whoever made it runs it. If they're gone, it's whoever has been in the longest
create or replace function public.gc_boss(g uuid) returns uuid language sql stable security definer set search_path = public as $$
  select m.user_id from public.chat_members m join public.chat_groups c on c.id = m.group_id where m.group_id = g order by (m.user_id = c.owner) desc nulls last, m.at, m.user_id limit 1 $$;
create or replace function public.gc_name_ok(n text) returns text language plpgsql stable security definer set search_path = public as $$
declare t text := nullif(left(btrim(regexp_replace(coalesce(n, ''), '\s+', ' ', 'g')), 40), ''); h public.mod_terms; begin
  h := public.mod_scan(t); if h.id is not null and h.level = 'block' then raise exception 'Pick a different name.'; end if; return t; end $$;

create or replace function public.gc_add(g uuid, ids uuid[]) returns json language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); ok uuid[]; begin
  if me is null or not exists (select 1 from public.chat_members where group_id = g and user_id = me) then raise exception 'You''re not in that group.'; end if;
  perform public.mod_gate(me);
  if public.is_minor(me) then raise exception 'Messages are for people 18 and up.'; end if;
  perform 1 from public.chat_groups where id = g for update;
  select array_agg(distinct i) into ok from unnest(ids[1:20]) i where i <> me and public.are_friends(me, i) and not public.is_minor(i) and i <> 'b07b07b0-0000-4000-8000-000000000001'
    and not exists (select 1 from public.chat_members where group_id = g and user_id = i);
  if ok is null then raise exception 'You can only add your friends.'; end if;
  if (select count(*) from public.chat_members where group_id = g) + cardinality(ok) > 20 then raise exception 'A group holds 20 people.'; end if;
  insert into public.chat_members (group_id, user_id, added_by) select g, i, me from unnest(ok) i;
  perform public.gc_say(g, 'added ' || (select string_agg(public.gc_nm(i), ', ') from unnest(ok[1:12]) i));
  return json_build_object('ok', true, 'added', to_json(ok)); end $$;
create or replace function public.gc_new(ids uuid[], n text default null) returns json language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); g uuid; t text := public.gc_name_ok(n); begin
  if me is null then raise exception 'Sign in first.'; end if;
  if (select count(*) from public.chat_groups where owner = me and created_at > now() - interval '1 day') >= 15 then raise exception 'That''s a lot of groups for one day. Try again tomorrow.'; end if;
  insert into public.chat_groups (name, owner) values (t, me) returning id into g;
  insert into public.chat_members (group_id, user_id) values (g, me);
  perform public.gc_add(g, ids);
  if (select count(*) from public.chat_members where group_id = g) < 3 then raise exception 'Pick at least 2 friends.'; end if;
  return json_build_object('id', g); end $$;
create or replace function public.gc_rename(g uuid, n text) returns void language plpgsql security definer set search_path = public as $$
declare t text := public.gc_name_ok(n); begin
  if not exists (select 1 from public.chat_members where group_id = g and user_id = auth.uid()) then raise exception 'You''re not in that group.'; end if; perform public.mod_gate(auth.uid());
  if t is not distinct from (select name from public.chat_groups where id = g) then return; end if;
  update public.chat_groups set name = t where id = g; perform public.gc_say(g, case when t is null then 'removed the group name' else 'named the group ' || t end); end $$;
create or replace function public.gc_leave(g uuid, u uuid default null) returns void language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); w uuid := coalesce(u, auth.uid()); begin
  if me is null or not exists (select 1 from public.chat_members where group_id = g and user_id = me) then return; end if;
  if w <> me then if public.gc_boss(g) <> me then raise exception 'Only the person running the group can do that.'; end if;
    delete from public.chat_members where group_id = g and user_id = w; if found then perform public.gc_say(g, 'removed ' || public.gc_nm(w)); end if; return; end if;
  perform public.gc_say(g, 'left'); delete from public.chat_members where group_id = g and user_id = me;
  if not exists (select 1 from public.chat_members where group_id = g) then delete from public.chat_groups where id = g; end if; end $$;
create or replace function public.gc_mute(g uuid, m boolean) returns void language sql security definer set search_path = public as $$ update public.chat_members set muted = coalesce(m, false) where group_id = g and user_id = auth.uid() $$;
create or replace function public.gc_seen(g uuid) returns void language sql security definer set search_path = public as $$ update public.chat_members set read_at = now() where group_id = g and user_id = auth.uid() $$;
create or replace function public.gc_inbox() returns json language sql stable security definer set search_path = public as $$
  select coalesce(json_agg(x order by x.at desc), '[]'::json) from (
    select c.id, c.name, me.muted, l.body, l.att, l.sys, l.user_id as by, coalesce(l.created_at, me.at) as at, l.user_id = auth.uid() as mine,
      (select json_agg(m.user_id order by m.at, m.user_id) from public.chat_members m where m.group_id = c.id) as ids,
      (select count(*) from public.chat_msgs u where u.group_id = c.id and u.created_at > me.read_at and u.created_at >= me.at and u.user_id <> auth.uid() and not u.sys and not public.blk(auth.uid(), u.user_id)) as unread
    from public.chat_members me join public.chat_groups c on c.id = me.group_id
      left join lateral (select * from public.chat_msgs k where k.group_id = c.id and k.created_at >= me.at and not public.blk(auth.uid(), k.user_id) order by k.created_at desc limit 1) l on true
    where me.user_id = auth.uid()) x $$;
create or replace function public.gc_thread(g uuid, before timestamptz default null) returns json language sql stable security definer set search_path = public as $$
  select json_build_object('can', public.gc_can(g), 'name', c.name, 'boss', public.gc_boss(g), 'muted', me.muted,
    'members', (select json_agg(json_build_object('id', m.user_id, 'read', m.read_at) order by m.at, m.user_id) from public.chat_members m where m.group_id = g),
    'rows', (select coalesce(json_agg(x order by x.created_at), '[]'::json) from (select id, user_id, body, att, sys, created_at from public.chat_msgs k
      where k.group_id = g and k.created_at >= me.at and not public.blk(auth.uid(), k.user_id) and (before is null or k.created_at < before) order by k.created_at desc limit 80) x))
  from public.chat_members me join public.chat_groups c on c.id = me.group_id where me.group_id = g and me.user_id = auth.uid() $$;
-- a report carries the message, because the founder can't open the chat
create or replace function public.gc_report(m uuid) returns json language plpgsql security definer set search_path = public as $$
declare r record; begin select * into r from public.chat_msgs where id = m; if not found or r.user_id = auth.uid() or not public.gc_sees(r.group_id, r.created_at, r.user_id) then return json_build_object('ok', false); end if;
  if (select count(*) from public.reports where reporter = auth.uid() and created_at > now() - interval '1 day') < 40 then insert into public.reports (reporter, user_id, reason) values (auth.uid(), r.user_id, left('group chat message: ' || coalesce(nullif(r.body, ''), r.att), 280)); end if;
  return json_build_object('ok', true); end $$;
revoke execute on function public.gc_sees(uuid, timestamptz, uuid), public.gc_can(uuid), public.gc_nm(uuid), public.gc_say(uuid, text), public.gc_boss(uuid), public.gc_name_ok(text), public.gc_add(uuid, uuid[]), public.gc_new(uuid[], text), public.gc_rename(uuid, text), public.gc_leave(uuid, uuid), public.gc_mute(uuid, boolean), public.gc_seen(uuid), public.gc_inbox(), public.gc_thread(uuid, timestamptz), public.gc_report(uuid) from public, anon, authenticated;
grant execute on function public.gc_sees(uuid, timestamptz, uuid), public.gc_can(uuid), public.gc_add(uuid, uuid[]), public.gc_new(uuid[], text), public.gc_rename(uuid, text), public.gc_leave(uuid, uuid), public.gc_mute(uuid, boolean), public.gc_seen(uuid), public.gc_inbox(), public.gc_thread(uuid, timestamptz), public.gc_report(uuid) to authenticated;
notify pgrst, 'reload schema';
