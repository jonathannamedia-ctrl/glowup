-- v3.2: journal, coach chat history, moderation (strikes, timeouts, suspensions, bans).
-- The word list itself is NOT in this public repo. It lives only in public.mod_terms.

-- ---------- journal ----------
create table if not exists public.journal_entries (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  day date not null,
  title text not null default '' check (char_length(title) <= 120),
  body text not null default '' check (char_length(body) <= 20000),
  mood smallint check (mood between 1 and 5),
  tags text[] not null default '{}',
  kind text not null default 'free',
  photo_path text,
  voice boolean not null default false,
  shared boolean not null default false,
  pinned boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists journal_by_day on public.journal_entries (user_id, day desc, created_at desc);
alter table public.journal_entries enable row level security;
drop policy if exists own_rows on public.journal_entries;
create policy own_rows on public.journal_entries for all to authenticated using (auth.uid() = user_id) with check (auth.uid() = user_id);
grant select, insert, update, delete on public.journal_entries to authenticated;
grant all on public.journal_entries to service_role;
-- old one-box notes become real entries once. They were already visible to circles with the journal toggle on, so they keep that.
insert into public.journal_entries (user_id, day, body, kind, shared, created_at)
  select d.user_id, d.day, left(d.data->>'note', 20000), 'note', true, d.day::timestamptz + interval '20 hours' from public.days d
  where coalesce(d.data->>'note', '') <> '' and exists (select 1 from auth.users u where u.id = d.user_id)
    and not exists (select 1 from public.journal_entries j where j.user_id = d.user_id and j.day = d.day and j.kind = 'note');
-- what a circle sees: only entries the writer marked as shared
create or replace function public.shared_note(u uuid, d date) returns text language sql stable security definer set search_path = public as $$
  select nullif(left(string_agg(case when title <> '' then title || E'\n' else '' end || body, E'\n\n' order by created_at), 1500), '')
  from public.journal_entries where user_id = u and day = d and shared and (body <> '' or title <> '') $$;
revoke execute on function public.shared_note(uuid, date) from public, anon, authenticated;

-- ---------- coach chats ----------
create table if not exists public.chat_threads (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  title text not null default 'New chat' check (char_length(title) <= 80),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.chat_threads enable row level security;
drop policy if exists own_rows on public.chat_threads;
create policy own_rows on public.chat_threads for all to authenticated using (auth.uid() = user_id) with check (auth.uid() = user_id);
grant select, insert, update, delete on public.chat_threads to authenticated;
grant all on public.chat_threads to service_role;
alter table public.chat add column if not exists thread_id uuid references public.chat_threads(id) on delete cascade;
create index if not exists chat_by_thread on public.chat (thread_id, id);
do $$ declare r record; t uuid; begin
  for r in select user_id, min(created_at) a, max(created_at) b from public.chat where thread_id is null group by user_id loop
    insert into public.chat_threads (user_id, title, created_at, updated_at) values (r.user_id, 'Earlier chat', r.a, r.b) returning id into t;
    update public.chat set thread_id = t where user_id = r.user_id and thread_id is null;
  end loop; end $$;

-- ---------- moderation ----------
create table if not exists public.mod_terms (id bigint generated always as identity primary key, pattern text unique not null, level text not null check (level in ('block','review')), kind text not null);
create table if not exists public.mod_status (
  user_id uuid primary key references auth.users(id) on delete cascade,
  status text not null default 'ok' check (status in ('ok','timeout','suspended','banned')),
  until timestamptz, reason text, updated_at timestamptz not null default now());
create table if not exists public.mod_events (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  type text not null,              -- strike | review | warn | timeout | suspend | ban | clear
  kind text, source text, snippet text, ref uuid, note text,
  by_user uuid, active boolean not null default true, seen boolean not null default false,
  created_at timestamptz not null default now());
create index if not exists mod_events_user on public.mod_events (user_id, created_at desc);
alter table public.mod_terms enable row level security; alter table public.mod_status enable row level security; alter table public.mod_events enable row level security;
revoke all on public.mod_terms, public.mod_status, public.mod_events from anon, authenticated;
grant all on public.mod_terms, public.mod_status, public.mod_events to service_role;
alter table public.reports add column if not exists user_id uuid references auth.users(id) on delete cascade;
alter table public.reports add column if not exists comment_id uuid;
alter table public.reports add column if not exists open boolean not null default true;

create or replace function public.is_founder(u uuid) returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.members where id = u and member_no = 1) $$;
-- undo the usual tricks: look-alike letters, symbols for letters, s p a c e d out words
create or replace function public.mod_norm(t text) returns text language plpgsql immutable as $$
declare a text; b text; begin
  a := lower(regexp_replace(coalesce(t, ''), '[\u200B-\u200F\u2060\uFEFF\u00AD]', '', 'g'));
  a := translate(a, 'áàâäãåéèêëíìîïóòôöõúùûüñçаеорсухіїı', 'aaaaaaeeeeiiiiooooouuuuncaeopcyxiii');
  a := regexp_replace(a, '([a-z])[1!|]|[1!|](?=[a-z])', '\1i', 'g');
  a := regexp_replace(a, '(?<=[a-z])3|3(?=[a-z])', 'e', 'g'); a := regexp_replace(a, '(?<=[a-z])[4@]|[4@](?=[a-z]{2})', 'a', 'g');
  a := regexp_replace(a, '(?<=[a-z])0|0(?=[a-z])', 'o', 'g'); a := regexp_replace(a, '(?<=[a-z])[5$]|[5$](?=[a-z]{2})', 's', 'g');
  a := trim(regexp_replace(a, '[^a-z0-9]+', ' ', 'g'));
  b := (select coalesce(string_agg(replace(m[1], ' ', ''), ' '), '') from regexp_matches(a, '((?:\m[a-z]\M ?){3,})', 'g') m);
  return a || ' | ' || b; end $$;
create or replace function public.mod_scan(t text) returns public.mod_terms language sql stable security definer set search_path = public as $$
  select m.* from public.mod_terms m where coalesce(t, '') <> '' and public.mod_norm(t) ~ m.pattern order by (m.level = 'block') desc limit 1 $$;
create or replace function public.mod_now(u uuid) returns text language sql stable security definer set search_path = public as $$
  select coalesce((select case when status in ('timeout','suspended') and until is not null and until <= now() then 'ok' else status end from public.mod_status where user_id = u), 'ok') $$;
create or replace function public.mod_strikes(u uuid) returns int language sql stable security definer set search_path = public as $$
  select count(*)::int from public.mod_events where user_id = u and type in ('strike','warn') and active and created_at > now() - interval '90 days' $$;
create or replace function public.mod_set(u uuid, s text, h numeric, r text) returns void language sql security definer set search_path = public as $$
  insert into public.mod_status (user_id, status, until, reason, updated_at) values (u, s, case when h is null then null else now() + h * interval '1 hour' end, r, now())
  on conflict (user_id) do update set status = excluded.status, until = excluded.until, reason = excluded.reason, updated_at = now() $$;
-- strike ladder: 1 = warning, 2 = 24 hour timeout, 3 = 7 day suspension, 4 = locked until the founder decides
create or replace function public.mod_strike(u uuid, k text, src text, snip text) returns void language plpgsql security definer set search_path = public as $$
declare n int; begin
  insert into public.mod_events (user_id, type, kind, source, snippet) values (u, 'strike', k, src, left(snip, 300));
  if public.is_founder(u) then return; end if;
  if public.mod_now(u) = 'banned' then return; end if;
  n := public.mod_strikes(u);
  if n = 2 then perform public.mod_set(u, 'timeout', 24, k); elsif n = 3 then perform public.mod_set(u, 'suspended', 168, k); elsif n >= 4 then perform public.mod_set(u, 'suspended', null, k); end if;
end $$;
create or replace function public.mod_gate(u uuid, soft boolean default false) returns void language plpgsql stable security definer set search_path = public as $$
declare s text := public.mod_now(u); begin
  if s = 'banned' or s = 'suspended' or (s = 'timeout' and not soft) then raise exception 'MOD:%', s; end if; end $$;
-- posts, comments, profiles: a hit saves the strike and drops the write (returning null keeps the strike, an error would undo it)
create or replace function public.mod_text() returns trigger language plpgsql security definer set search_path = public as $$
declare t text; u uuid; hit public.mod_terms; j jsonb := to_jsonb(new); o jsonb; begin
  if tg_table_name = 'social_profiles' then u := new.id;
    t := concat_ws(' . ', j->>'username', j->>'display_name', j->>'bio');
    select to_jsonb(p) into o from public.social_profiles p where p.id = u;
    if o is not null and t = concat_ws(' . ', o->>'username', o->>'display_name', o->>'bio') then return new; end if;
  elsif tg_table_name = 'posts' then u := new.user_id; t := j->>'caption'; else u := new.user_id; t := j->>'body'; end if;
  perform public.mod_gate(u);
  hit := public.mod_scan(t);
  if hit.id is null then return new; end if;
  if hit.level = 'review' then insert into public.mod_events (user_id, type, kind, source, snippet, ref) values (u, 'review', hit.kind, tg_table_name, left(t, 300), new.id); return new; end if;
  perform public.mod_strike(u, hit.kind, tg_table_name, t); return null; end $$;
drop trigger if exists mod_text_t on public.posts; create trigger mod_text_t before insert or update of caption on public.posts for each row execute function public.mod_text();
drop trigger if exists mod_text_t on public.post_comments; create trigger mod_text_t before insert or update of body on public.post_comments for each row execute function public.mod_text();
drop trigger if exists mod_text_t on public.social_profiles; create trigger mod_text_t before insert or update of username, display_name, bio on public.social_profiles for each row execute function public.mod_text();
-- circle names, pacts: refused with a message
create or replace function public.mod_name() returns trigger language plpgsql security definer set search_path = public as $$
declare j jsonb := to_jsonb(new); hit public.mod_terms; begin
  if auth.uid() is not null then perform public.mod_gate(auth.uid()); end if;
  hit := public.mod_scan(concat_ws(' . ', j->>'name', j->>'title', j->>'rules'));
  if hit.id is not null and hit.level = 'block' then raise exception 'That breaks the rules. Hate speech isn''t allowed here.'; end if; return new; end $$;
drop trigger if exists mod_name_t on public.circles; create trigger mod_name_t before insert or update of name on public.circles for each row execute function public.mod_name();
drop trigger if exists mod_name_t on public.pacts; create trigger mod_name_t before insert or update of title, rules on public.pacts for each row execute function public.mod_name();
drop trigger if exists mod_name_t on public.places; create trigger mod_name_t before insert or update of name on public.places for each row execute function public.mod_name();
create or replace function public.mod_soft() returns trigger language plpgsql security definer set search_path = public as $$
begin if auth.uid() is not null then perform public.mod_gate(auth.uid(), true); end if; return new; end $$;
drop trigger if exists mod_soft_t on public.post_likes; create trigger mod_soft_t before insert on public.post_likes for each row execute function public.mod_soft();
drop trigger if exists mod_soft_t on public.friendships; create trigger mod_soft_t before insert on public.friendships for each row execute function public.mod_soft();
drop trigger if exists mod_soft_t on public.circle_members; create trigger mod_soft_t before insert on public.circle_members for each row execute function public.mod_soft();
-- journals are private: never a strike. An entry with a slur just can't be shown to a circle.
create or replace function public.mod_journal() returns trigger language plpgsql security definer set search_path = public as $$
declare hit public.mod_terms; begin if new.shared then hit := public.mod_scan(new.title || ' . ' || new.body); if (hit.id is not null and hit.level = 'block') or public.mod_now(new.user_id) <> 'ok' then new.shared := false; end if; end if; new.updated_at := now(); return new; end $$;
drop trigger if exists mod_journal_t on public.journal_entries; create trigger mod_journal_t before insert or update on public.journal_entries for each row execute function public.mod_journal();
-- a suspended or banned member's posts disappear for everyone else, and they can't read the feed
create or replace function public.mod_hidden(u uuid) returns boolean language sql stable security definer set search_path = public as $$ select public.mod_now(u) in ('suspended','banned') $$;
drop policy if exists po_mod on public.posts; create policy po_mod on public.posts as restrictive for select to authenticated using (user_id = auth.uid() or not (public.mod_hidden(user_id) or public.mod_hidden(auth.uid())));

create or replace function public.mod_me() returns json language sql stable security definer set search_path = public as $$
  select json_build_object('status', public.mod_now(auth.uid()), 'until', (select until from public.mod_status where user_id = auth.uid()), 'reason', (select reason from public.mod_status where user_id = auth.uid()),
    'strikes', public.mod_strikes(auth.uid()), 'last', (select json_build_object('id', id, 'type', type, 'kind', kind, 'source', source, 'note', note, 'at', created_at) from public.mod_events where user_id = auth.uid() and type <> 'review' order by id desc limit 1)) $$;
create or replace function public.mod_list() returns json language plpgsql stable security definer set search_path = public as $$
begin if not public.is_founder(auth.uid()) then raise exception 'Founder only'; end if;
  return json_build_object(
    'events', (select coalesce(json_agg(x), '[]'::json) from (select e.id, e.user_id, e.type, e.kind, e.source, e.snippet, e.ref, e.note, e.active, e.seen, e.created_at, sp.username, coalesce(sp.display_name, pr.name) as name from public.mod_events e left join public.social_profiles sp on sp.id = e.user_id left join public.profiles pr on pr.id = e.user_id order by e.id desc limit 80) x),
    'reports', (select coalesce(json_agg(x), '[]'::json) from (select r.id, r.reason, r.created_at, r.post_id, r.comment_id, coalesce(r.user_id, p.user_id) as user_id, coalesce(p.caption, c.body) as body, p.media_type, sp.username, rp.username as by from public.reports r left join public.posts p on p.id = r.post_id left join public.post_comments c on c.id = r.comment_id left join public.social_profiles sp on sp.id = coalesce(r.user_id, p.user_id, c.user_id) left join public.social_profiles rp on rp.id = r.reporter where r.open order by r.id desc limit 60) x),
    'people', (select coalesce(json_agg(x), '[]'::json) from (select s.user_id, public.mod_now(s.user_id) as status, s.until, s.reason, public.mod_strikes(s.user_id) as strikes, sp.username, coalesce(sp.display_name, pr.name) as name from public.mod_status s left join public.social_profiles sp on sp.id = s.user_id left join public.profiles pr on pr.id = s.user_id where public.mod_now(s.user_id) <> 'ok' order by s.updated_at desc) x)); end $$;
create or replace function public.mod_act(act text, uid uuid default null, ref text default null, note text default null) returns json language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); begin
  if not public.is_founder(me) then raise exception 'Founder only'; end if;
  if uid = me then raise exception 'You can''t do that to yourself.'; end if;
  if act = 'seen' then update public.mod_events set seen = true where id = ref::bigint;
  elsif act = 'unstrike' then update public.mod_events set active = false, seen = true where id = ref::bigint;
  elsif act = 'close' then update public.reports set open = false where id = ref::bigint;
  elsif act = 'del_post' then delete from public.posts where id = ref::uuid; update public.mod_events e set seen = true where e.ref = mod_act.ref::uuid;
  elsif act = 'del_comment' then delete from public.post_comments where id = ref::uuid; update public.mod_events e set seen = true where e.ref = mod_act.ref::uuid;
  elsif uid is null then raise exception 'Pick a person';
  elsif act = 'warn' then insert into public.mod_events (user_id, type, note, by_user, seen) values (uid, 'warn', note, me, true);
  elsif act = 'timeout' then perform public.mod_set(uid, 'timeout', 24, note); insert into public.mod_events (user_id, type, note, by_user, seen) values (uid, 'timeout', note, me, true);
  elsif act = 'suspend' then perform public.mod_set(uid, 'suspended', 168, note); insert into public.mod_events (user_id, type, note, by_user, seen) values (uid, 'suspend', note, me, true);
  elsif act = 'ban' then perform public.mod_set(uid, 'banned', null, note); insert into public.mod_events (user_id, type, note, by_user, seen) values (uid, 'ban', note, me, true);
  elsif act = 'clear' then perform public.mod_set(uid, 'ok', null, null); update public.mod_events set active = false where user_id = uid; insert into public.mod_events (user_id, type, note, by_user, seen) values (uid, 'clear', note, me, true);
  else raise exception 'Unknown action'; end if; return json_build_object('ok', true); end $$;
revoke execute on function public.mod_scan(text), public.mod_set(uuid, text, numeric, text), public.mod_strike(uuid, text, text, text), public.mod_strikes(uuid), public.mod_text(), public.mod_name(), public.mod_soft(), public.mod_journal(), public.mod_now(uuid), public.mod_gate(uuid, boolean), public.mod_norm(text), public.is_founder(uuid) from public, anon, authenticated;
revoke execute on function public.mod_me(), public.mod_list(), public.mod_act(text, uuid, text, text), public.mod_hidden(uuid) from public, anon;
grant execute on function public.mod_me(), public.mod_list(), public.mod_act(text, uuid, text, text), public.mod_hidden(uuid) to authenticated;
grant execute on function public.mod_now(uuid) to service_role;

-- circles read shared journal entries instead of the old note
create or replace function public.circle_board(cid uuid, d date) returns json
language plpgsql security definer set search_path = public as $$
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
             jsonb_array_length(coalesce(pr.plan->'habits','[]'::jsonb)) as total,
             public.day_done(m.user_id, d) as done,
             case when (m.share->>'checklist')::boolean then
               (select json_agg(json_build_object('t', h->>'text', 'g', h->>'group', 'ok', (dd.data->>(h->>'id')) = 'true'))
                  from jsonb_array_elements(coalesce(pr.plan->'habits','[]'::jsonb)) h) end as checklist,
             case when (m.share->>'journal')::boolean then public.shared_note(m.user_id, d) end as journal,
             case when (m.share->>'gym')::boolean then coalesce((dd.data->>'gym')::boolean, false) end as gym,
             case when (m.share->>'water')::boolean then coalesce((dd.data->>'water')::int, 0) end as water,
             case when (m.share->>'food')::boolean then
               (select coalesce(sum((e->>'cal')::numeric), 0)::int from jsonb_array_elements(coalesce(dd.data->'log','[]'::jsonb)) e) end as cal,
             case when (m.share->>'week')::boolean then
               (select json_agg(public.day_done(m.user_id, g::date) order by g) from generate_series(d - 6, d, interval '1 day') g) end as week,
             (select count(*)::int from public.pacts p, generate_series(p.starts, least(p.ends, d), interval '1 day') g
                where p.circle_id = cid and not p.ended
                  and public.day_done(m.user_id, g::date) >= greatest(1, ceil(jsonb_array_length(coalesce(pr.plan->'habits','[]'::jsonb)) * 0.8))) as kept
      from public.circle_members m
      left join public.social_profiles sp on sp.id = m.user_id
      left join public.profiles pr on pr.id = m.user_id
      left join public.members mb on mb.id = m.user_id
      left join public.days dd on dd.user_id = m.user_id and dd.day = d
      where m.circle_id = cid) x)
  ) into out;
  return out;
end $$;
select 'v3.2 ok' as status, (select count(*) from public.journal_entries) as journal, (select count(*) from public.chat_threads) as chats;
