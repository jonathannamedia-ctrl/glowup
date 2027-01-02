-- v7.6: better to-dos, to-dos count a little toward the day, circle rename, pacts that track themselves, check-ins.

-- ---------- to-dos ----------
alter table public.todos add column if not exists at smallint check (at between 0 and 1439);      -- due time, minutes after midnight
alter table public.todos add column if not exists pri smallint not null default 0 check (pri between 0 and 2);
alter table public.todos add column if not exists rep text check (rep in ('day','wd','wk','mo'));   -- every day, weekdays, every week, every month
alter table public.todos add column if not exists pos double precision;
alter table public.todos add column if not exists first date;                                        -- the first day it was meant for
alter table public.todos add column if not exists nx uuid;                                           -- the next round of a repeating one
alter table public.todos add column if not exists from_id uuid references auth.users(id) on delete set null;
alter table public.todos add column if not exists send_id uuid;
create index if not exists todos_due on public.todos (day) where at is not null and done_at is null;

create table if not exists public.todo_sends (
  id uuid primary key default gen_random_uuid(),
  from_id uuid not null references auth.users(id) on delete cascade,
  to_id uuid not null references auth.users(id) on delete cascade,
  t text not null check (char_length(t) between 1 and 120),
  note text check (char_length(note) <= 300),
  day date, at smallint check (at between 0 and 1439),
  state text not null default 'new' check (state in ('new','yes','no')),
  done_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists ts_to on public.todo_sends (to_id, created_at desc);
create index if not exists ts_from on public.todo_sends (from_id, created_at desc);
alter table public.todo_sends enable row level security;
revoke all on public.todo_sends from anon, authenticated;
grant all on public.todo_sends to service_role;

-- someone's own clock. The app's day turns at 4 AM
create or replace function public.utz(u uuid) returns text language plpgsql stable security definer set search_path = public as $$
declare z text; begin select tz into z from public.push_subs where user_id = u and tz is not null limit 1;
  if z is null then return 'America/Los_Angeles'; end if; perform now() at time zone z; return z; exception when others then return 'America/Los_Angeles'; end $$;
create or replace function public.uday(u uuid) returns date language sql stable security definer set search_path = public as $$ select ((now() at time zone public.utz(u)) - interval '4 hours')::date $$;
create or replace function public.pname(u uuid) returns text language sql stable security definer set search_path = public as $$
  select left(coalesce((select coalesce(nullif(display_name, ''), username) from public.social_profiles where id = u), (select nullif(name, '') from public.profiles where id = u), 'Someone'), 30) $$;
-- true = it had a slur in it. Keeps the strike, so the caller has to return, not raise
create or replace function public.mod_hit(u uuid, t text, src text) returns boolean language plpgsql security definer set search_path = public as $$
declare h public.mod_terms; begin perform public.mod_gate(u); h := public.mod_scan(t); if h.id is null or h.level <> 'block' then return false; end if;
  perform public.mod_strike(u, h.kind, src, '(blocked private message)'); return true; end $$;

create or replace function public.todo_send(o uuid, t text, n text default null, d date default null, a int default null) returns json language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); i uuid; x text := left(btrim(coalesce(t, '')), 120); y text := nullif(left(btrim(coalesce(n, '')), 300), ''); begin
  if me is null or o = me or x = '' then return json_build_object('ok', false, 'error', 'Type what it is first.'); end if;
  if not public.are_friends(me, o) or public.blk(me, o) then return json_build_object('ok', false, 'error', 'You can only send to-dos to friends.'); end if;
  perform pg_advisory_xact_lock(hashtext('ts' || me::text));
  if (select count(*) from public.todo_sends where from_id = me and created_at > now() - interval '1 day') >= 10 then return json_build_object('ok', false, 'error', 'That''s 10 sent today. Try again tomorrow.'); end if;
  if (select count(*) from public.todo_sends where from_id = me and to_id = o and state = 'new') >= 3 then return json_build_object('ok', false, 'error', 'They have 3 from you to answer first.'); end if;
  if public.mod_hit(me, concat_ws(' . ', x, y), 'todo') then return json_build_object('ok', false, 'mod', true); end if;
  insert into public.todo_sends (from_id, to_id, t, note, day, at) values (me, o, x, y, d, case when a between 0 and 1439 then a end) returning id into i;
  return json_build_object('ok', true, 'id', i); end $$;
create or replace function public.todo_answer(s uuid, yes boolean) returns json language plpgsql security definer set search_path = public as $$
declare r public.todo_sends; me uuid := auth.uid(); td date; w public.todos; begin
  select * into r from public.todo_sends where id = s and to_id = me and state = 'new' for update; if not found then return json_build_object('ok', false); end if;
  update public.todo_sends set state = case when yes then 'yes' else 'no' end where id = s;
  if not yes then return json_build_object('ok', true); end if;
  td := public.uday(me);
  insert into public.todos (user_id, t, note, day, first, at, from_id, send_id) values (me, r.t, r.note, greatest(coalesce(r.day, td), td), greatest(coalesce(r.day, td), td), r.at, r.from_id, r.id) returning * into w;
  return json_build_object('ok', true, 'row', to_json(w)); end $$;
create or replace function public.todo_box() returns json language sql stable security definer set search_path = public as $$
  select json_build_object(
    'in', (select coalesce(json_agg(json_build_object('id', s.id, 'uid', s.from_id, 'name', public.pname(s.from_id), 't', s.t, 'note', s.note, 'day', s.day, 'at', s.at, 'created_at', s.created_at) order by s.created_at), '[]'::json)
      from public.todo_sends s where s.to_id = auth.uid() and s.state = 'new' and s.created_at > now() - interval '14 days' and not public.blk(auth.uid(), s.from_id)),
    'out', (select coalesce(json_agg(json_build_object('id', s.id, 'uid', s.to_id, 'name', public.pname(s.to_id), 't', s.t, 'state', s.state, 'done_at', s.done_at, 'created_at', s.created_at) order by s.created_at desc), '[]'::json)
      from (select * from public.todo_sends where from_id = auth.uid() and created_at > now() - interval '14 days' order by created_at desc limit 20) s where not public.blk(auth.uid(), s.to_id))) $$;
create or replace function public.todo_done_t() returns trigger language plpgsql security definer set search_path = public as $$
begin if new.send_id is not null and new.done_at is distinct from old.done_at then update public.todo_sends set done_at = new.done_at where id = new.send_id and to_id = new.user_id; end if; return null; end $$;
drop trigger if exists todo_done_t on public.todos; create trigger todo_done_t after update on public.todos for each row execute function public.todo_done_t();

-- finishing to-dos adds 2% to the day each, 5 at most. The app keeps their ids in days.data.td. Same numbers as TDB in app.js
create or replace function public.day_tb(uid uuid, d date) returns int language sql security definer stable set search_path = public as $$
  select coalesce((select case when jsonb_typeof(data->'td') = 'array' then least(5, jsonb_array_length(data->'td')) else 0 end from public.days where user_id = uid and day = d), 0) $$;
create or replace function public.day_need(uid uuid, d date) returns int language sql security definer stable set search_path = public as $$
  select greatest(1, ceil(public.day_total(uid, d) * (60 - 2 * public.day_tb(uid, d)) / 100.0))::int $$;
create or replace function public.day_ok(uid uuid, d date) returns boolean language sql security definer stable set search_path = public as $$
  select public.day_done(uid, d) >= public.day_need(uid, d) $$;

-- ---------- circles: the owner can change the name every 14 days ----------
alter table public.circles add column if not exists renamed_at timestamptz;
revoke update on public.circles from authenticated;
drop policy if exists circles_owner on public.circles;
create or replace function public.rename_circle(cid uuid, n text) returns json language plpgsql security definer set search_path = public as $$
declare c public.circles; x text := left(btrim(regexp_replace(coalesce(n, ''), '\s+', ' ', 'g')), 30); begin
  select * into c from public.circles where id = cid and owner = auth.uid() for update; if not found then return json_build_object('ok', false, 'error', 'Only the person who runs the circle can rename it.'); end if;
  if char_length(x) < 2 then return json_build_object('ok', false, 'error', 'Give it a name (2+ letters).'); end if;
  if x = c.name then return json_build_object('ok', true, 'name', x, 'same', true); end if;
  if c.renamed_at > now() - interval '14 days' then return json_build_object('ok', false, 'error', 'You can rename it once every 14 days.', 'next', c.renamed_at + interval '14 days'); end if;
  update public.circles set name = x, renamed_at = now() where id = cid; return json_build_object('ok', true, 'name', x); end $$;

-- ---------- pacts that track themselves ----------
-- a rule is {id, t: words, k: what's tracked ("hand" = ticked by hand), n: how much, w: days a week}. Older pacts hold plain text, which still works.
-- misses: -1 just track it, 0 none allowed, 1 to 3 a week for each person
alter table public.pacts add column if not exists misses smallint not null default -1 check (misses between -1 and 3);
create table if not exists public.pact_days (
  pact_id uuid not null references public.pacts(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  day date not null,
  m jsonb not null default '{}'::jsonb,
  primary key (pact_id, user_id, day));
alter table public.pact_days enable row level security;
revoke all on public.pact_days from anon, authenticated;
grant all on public.pact_days to service_role;
create or replace function public.clean_rules(r jsonb) returns jsonb language sql immutable set search_path = public as $$
  select coalesce(jsonb_agg(case when jsonb_typeof(x) = 'string' then to_jsonb(left(btrim(x #>> '{}'), 120)) else jsonb_strip_nulls(jsonb_build_object(
      'id', 'r' || o, 't', left(btrim(x->>'t'), 120),
      'k', case when x->>'k' in ('day','gym','water','protein','meals','journal','lock','sleep','bed','up') then x->>'k' else 'hand' end,
      'n', case when x->>'n' ~ '^\d{1,5}(\.\d{1,2})?$' then (x->>'n')::numeric end,
      'w', case when x->>'w' ~ '^[1-7]$' then (x->>'w')::int else 7 end)) end order by o), '[]'::jsonb)
  from (select x, row_number() over (order by o0) as o from jsonb_array_elements(case when jsonb_typeof(r) = 'array' then r else '[]'::jsonb end) with ordinality e(x, o0)
    where (jsonb_typeof(x) = 'string' and btrim(x #>> '{}') <> '') or (jsonb_typeof(x) = 'object' and btrim(coalesce(x->>'t', '')) <> '') limit 10) q $$;
drop function if exists public.start_pact(uuid, text, jsonb, int);
create or replace function public.start_pact(cid uuid, t text, r jsonb, days int, miss int default -1) returns json language plpgsql security definer set search_path = public as $$
declare pid uuid; d0 date := public.uday(auth.uid()); begin
  if not exists (select 1 from public.circles where id = cid and owner = auth.uid()) then raise exception 'Only the circle owner can start a contract.'; end if;
  update public.pacts set ended = true where circle_id = cid and not ended;
  insert into public.pacts (circle_id, title, rules, starts, ends, created_by, misses)
  values (cid, trim(t), public.clean_rules(r), d0, d0 + greatest(1, least(days, 365)) - 1, auth.uid(), greatest(-1, least(3, coalesce(miss, -1)))) returning id into pid;
  return json_build_object('id', pid); end $$;
drop function if exists public.edit_pact(uuid, text, jsonb, int);
create or replace function public.edit_pact(pid uuid, t text, r jsonb, days int, miss int default -1) returns json language plpgsql security definer set search_path = public as $$
declare p record; e date; nr jsonb := public.clean_rules(r); begin
  select pa.* into p from public.pacts pa join public.circles c on c.id = pa.circle_id where pa.id = pid and c.owner = auth.uid() and not pa.ended;
  if not found then raise exception 'Only the circle owner can change the contract.'; end if;
  e := p.starts + greatest(1, least(days, 365)) - 1;
  if e < public.uday(auth.uid()) then raise exception 'That length has already passed. Make it longer.'; end if;
  -- rule ids are their place in the list, so new rules start with a clean record
  if nr is distinct from p.rules then delete from public.pact_days where pact_id = pid; end if;
  update public.pacts set title = trim(t), rules = nr, ends = e, misses = greatest(-1, least(3, coalesce(miss, -1))), edited_at = now() where id = pid;
  delete from public.pact_signs where pact_id = pid;
  return json_build_object('id', pid); end $$;
-- what my own pacts need from me, so the app can tick them off
create or replace function public.my_pacts() returns json language sql stable security definer set search_path = public as $$
  select coalesce(json_agg(json_build_object('id', p.id, 'title', p.title, 'rules', p.rules, 'starts', p.starts, 'ends', p.ends, 'misses', p.misses, 'cid', c.id, 'circle', c.name,
    'since', greatest(p.starts, ((s.signed_at at time zone public.utz(s.user_id)) - interval '4 hours')::date),
    'm', (select coalesce(json_object_agg(x.day, x.m), '{}'::json) from public.pact_days x where x.pact_id = p.id and x.user_id = s.user_id and x.day >= current_date - 9))), '[]'::json)
  from public.pact_signs s join public.pacts p on p.id = s.pact_id and not p.ended join public.circles c on c.id = p.circle_id join public.circle_members cm on cm.circle_id = c.id and cm.user_id = s.user_id
  where s.user_id = auth.uid() and p.ends >= current_date - 1 $$;
-- only done or not done, only for the pact's own rules, only after signing
create or replace function public.pact_mark(pid uuid, d date, x jsonb) returns json language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); p public.pacts; v jsonb; begin
  select pa.* into p from public.pacts pa join public.pact_signs s on s.pact_id = pa.id and s.user_id = me where pa.id = pid and not pa.ended and public.in_circle(pa.circle_id);
  if not found or d < p.starts or d > p.ends or d < current_date - 8 or d > current_date + 1 then return json_build_object('ok', false); end if;
  select coalesce(jsonb_object_agg(k, 1), '{}'::jsonb) into v from (select 'r' || o as k from jsonb_array_elements(p.rules) with ordinality e(r, o)) q where x->>q.k in ('1', 'true');
  insert into public.pact_days (pact_id, user_id, day, m) values (pid, me, d, v) on conflict (pact_id, user_id, day) do update set m = excluded.m;
  return json_build_object('ok', true); end $$;
create or replace function public.circle_pact(cid uuid) returns json language plpgsql stable security definer set search_path = public as $$
declare pid uuid; begin
  if not public.in_circle(cid) then raise exception 'Not in this circle'; end if;
  select p.id into pid from public.pacts p where p.circle_id = cid and not p.ended order by p.created_at desc limit 1;
  return (select coalesce(json_agg(json_build_object('id', s.user_id, 'since', greatest(p.starts, ((s.signed_at at time zone public.utz(s.user_id)) - interval '4 hours')::date),
      'm', (select coalesce(json_object_agg(x.day, x.m), '{}'::json) from public.pact_days x where x.pact_id = pid and x.user_id = s.user_id))), '[]'::json)
    from public.pact_signs s join public.pacts p on p.id = s.pact_id join public.circle_members m on m.circle_id = cid and m.user_id = s.user_id
    where s.pact_id = pid and not public.blk(auth.uid(), s.user_id)); end $$;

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
    'circle', (select json_build_object('id', c.id, 'name', c.name, 'code', c.code, 'owner', c.owner, 'mine', c.owner = auth.uid(), 'renamed', case when c.owner = auth.uid() then c.renamed_at end) from public.circles c where c.id = cid),
    'pact', (select json_build_object('id', p.id, 'title', p.title, 'rules', p.rules, 'starts', p.starts, 'ends', p.ends, 'misses', p.misses,
                     'signed', (select coalesce(json_agg(s.user_id), '[]'::json) from public.pact_signs s where s.pact_id = p.id))
             from public.pacts p where p.circle_id = cid and not p.ended order by p.created_at desc limit 1),
    'members', (select coalesce(json_agg(row_to_json(x) order by x.me desc, x.joined), '[]'::json) from (
      select m.user_id as id, m.user_id = auth.uid() as me, m.role, m.joined_at as joined, m.share,
             coalesce(sp.display_name, sp.username, pr.name, 'Member') as name, sp.username, sp.avatar_path as avatar, mb.member_no as no,
             case when (m.share->>'streak')::boolean is not false then
               case when sp.streak_on >= d - 1 then coalesce(sp.streak, 0) else 0 end end as streak,
             public.day_total(m.user_id, d) as total,
             public.day_done(m.user_id, d) as done, public.day_tb(m.user_id, d) as tb,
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

-- ---------- check-ins: a nudge from someone in your circle when you're behind ----------
create table if not exists public.circle_checks (
  id uuid primary key default gen_random_uuid(),
  circle_id uuid not null references public.circles(id) on delete cascade,
  from_id uuid not null references auth.users(id) on delete cascade,
  to_id uuid not null references auth.users(id) on delete cascade,
  note text check (char_length(note) <= 80),
  reply text check (reply in ('on','rough','did')),
  created_at timestamptz not null default now(), replied_at timestamptz);
create index if not exists cc_to on public.circle_checks (to_id, created_at desc);
alter table public.circle_checks enable row level security;
revoke all on public.circle_checks from anon, authenticated;
grant all on public.circle_checks to service_role;
create or replace function public.hm(s text) returns int language plpgsql immutable set search_path = public as $$
declare m text[] := regexp_match(coalesce(s, ''), '(\d{1,2}):(\d{2})\s*(am|pm)?', 'i'); h int; begin if m is null then return null; end if; h := m[1]::int; if h > 23 or m[2]::int > 59 then return null; end if;
  if m[3] is not null then h := h % 12; if lower(m[3]) = 'pm' then h := h + 12; end if; end if; return h * 60 + m[2]::int; end $$;
-- from bedtime until 2 hours after they usually get up, nobody can check on them
create or replace function public.is_quiet(u uuid) returns boolean language plpgsql stable security definer set search_path = public as $$
declare t timestamp := now() at time zone public.utz(u); mi int := extract(hour from t)::int * 60 + extract(minute from t)::int; dw int := extract(dow from public.uday(u))::int; a jsonb; tg jsonb; b int; w int; begin
  select answers, plan->'targets' into a, tg from public.profiles where id = u;
  b := coalesce(public.hm(coalesce(a->'beds'->>dw, a->'beds'->>(dw::text))), public.hm(tg->>'bed'), public.hm(a->>'bedtime'), 1350); w := (coalesce(public.hm(coalesce(a->'wakes'->>dw, a->'wakes'->>(dw::text))), public.hm(tg->>'wake'), public.hm(a->>'wake'), 480) + 120) % 1440;
  return case when b < w then mi >= b and mi < w else mi >= b or mi < w end; end $$;
-- null = you can check on them. Otherwise the reason you can't
create or replace function public.check_why(cid uuid, me uuid, o uuid) returns text language plpgsql stable security definer set search_path = public as $$
declare d date := public.uday(o); p public.pacts; m jsonb; behind boolean; begin
  if me = o or public.blk(me, o) or (select count(*) from public.circle_members where circle_id = cid and user_id in (me, o)) < 2 then return 'no'; end if;
  behind := public.day_total(o, d) > 0 and not public.day_ok(o, d);
  if not behind then select pa.* into p from public.pacts pa join public.pact_signs s on s.pact_id = pa.id and s.user_id = o where pa.circle_id = cid and not pa.ended and d between pa.starts and pa.ends order by pa.created_at desc limit 1;
    if found then select x.m into m from public.pact_days x where x.pact_id = p.id and x.user_id = o and x.day = d;
      behind := exists (select 1 from jsonb_array_elements(p.rules) with ordinality e(r, n) where coalesce((case when jsonb_typeof(r) = 'object' then r->>'w' end)::int, 7) = 7 and not coalesce(m, '{}'::jsonb) ? ('r' || n)); end if; end if;
  if not behind then return 'ok'; end if;
  if public.is_quiet(o) then return 'quiet'; end if;
  if (select count(*) from public.circle_checks where to_id = o and created_at > now() - interval '16 hours') >= 3 then return 'full'; end if;
  if exists (select 1 from public.circle_checks where to_id = o and from_id = me and created_at > now() - interval '4 hours') then return 'sent'; end if;
  if exists (select 1 from public.circle_checks where to_id = o and created_at > now() - interval '90 minutes') then return 'recent'; end if;
  return null; end $$;
create or replace function public.check_state(cid uuid) returns json language plpgsql stable security definer set search_path = public as $$
begin if not public.in_circle(cid) then raise exception 'Not in this circle'; end if;
  return (select coalesce(json_agg(json_build_object('id', m.user_id, 'why', public.check_why(cid, auth.uid(), m.user_id),
      'note', public.are_friends(auth.uid(), m.user_id) or not (public.is_minor(m.user_id) or public.is_minor(auth.uid())),
      'last', (select json_build_object('by', k.from_id, 'name', public.pname(k.from_id), 'reply', k.reply, 'at', k.created_at) from public.circle_checks k where k.to_id = m.user_id and k.circle_id = cid and k.created_at > now() - interval '16 hours' and not public.blk(auth.uid(), k.from_id) order by k.created_at desc limit 1))), '[]'::json)
    from public.circle_members m where m.circle_id = cid and m.user_id <> auth.uid() and not public.blk(auth.uid(), m.user_id)); end $$;
create or replace function public.check_send(cid uuid, o uuid, n text default null) returns json language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); w text; i uuid; x text := nullif(left(btrim(regexp_replace(coalesce(n, ''), '\s+', ' ', 'g')), 80), ''); begin
  if me is null then return json_build_object('ok', false, 'why', 'no'); end if;
  perform pg_advisory_xact_lock(hashtext('cc' || o::text)); w := public.check_why(cid, me, o); if w is not null then return json_build_object('ok', false, 'why', w); end if;
  if public.mod_hit(me, x, 'check-in') then return json_build_object('ok', false, 'mod', true); end if;
  if x is not null and (public.is_minor(o) or public.is_minor(me)) and not public.are_friends(me, o) then x := null; end if;
  insert into public.circle_checks (circle_id, from_id, to_id, note) values (cid, me, o, x) returning id into i; return json_build_object('ok', true, 'id', i); end $$;
create or replace function public.check_reply(i uuid, r text) returns json language plpgsql security definer set search_path = public as $$
begin if r is null or r not in ('on','rough','did') then return json_build_object('ok', false); end if;
  update public.circle_checks set reply = r, replied_at = now() where id = i and to_id = auth.uid() and reply is null; return json_build_object('ok', found); end $$;
create or replace function public.my_checks() returns json language sql stable security definer set search_path = public as $$
  select coalesce(json_agg(json_build_object('id', k.id, 'uid', k.from_id, 'name', public.pname(k.from_id), 'note', k.note, 'cid', k.circle_id, 'circle', c.name, 'at', k.created_at) order by k.created_at desc), '[]'::json)
  from public.circle_checks k join public.circles c on c.id = k.circle_id where k.to_id = auth.uid() and k.reply is null and k.created_at > now() - interval '16 hours' and not public.blk(auth.uid(), k.from_id) $$;

-- ---------- journal pages ----------
alter table public.journal_entries add column if not exists photos text[] not null default '{}' check (coalesce(array_length(photos, 1), 0) <= 6);

revoke execute on function public.utz(uuid), public.uday(uuid), public.pname(uuid), public.mod_hit(uuid, text, text), public.todo_done_t(), public.day_tb(uuid, date), public.day_need(uuid, date), public.day_ok(uuid, date), public.is_quiet(uuid), public.check_why(uuid, uuid, uuid), public.hm(text),
  public.todo_send(uuid, text, text, date, int), public.todo_answer(uuid, boolean), public.todo_box(), public.rename_circle(uuid, text), public.start_pact(uuid, text, jsonb, int, int), public.edit_pact(uuid, text, jsonb, int, int), public.my_pacts(), public.pact_mark(uuid, date, jsonb), public.circle_pact(uuid), public.circle_board(uuid, date),
  public.check_state(uuid), public.check_send(uuid, uuid, text), public.check_reply(uuid, text), public.my_checks() from public, anon, authenticated;
grant execute on function public.todo_send(uuid, text, text, date, int), public.todo_answer(uuid, boolean), public.todo_box(), public.rename_circle(uuid, text), public.start_pact(uuid, text, jsonb, int, int), public.edit_pact(uuid, text, jsonb, int, int), public.my_pacts(), public.pact_mark(uuid, date, jsonb), public.circle_pact(uuid), public.circle_board(uuid, date),
  public.check_state(uuid), public.check_send(uuid, uuid, text), public.check_reply(uuid, text), public.my_checks() to authenticated;
grant execute on function public.day_need(uuid, date), public.day_ok(uuid, date) to service_role;
notify pgrst, 'reload schema';
select 'v7.6 ok' as status;
