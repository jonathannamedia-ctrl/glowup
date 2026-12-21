-- Wakora Lab v3.0: finger signatures, editable pacts, places with arrive/leave alerts.
-- Live location is never stored. Only "got to X" / "left X" events for places a person set up, kept 7 days.

-- ---------- pacts: signatures + editing ----------
alter table public.pact_signs add column if not exists sig text;
alter table public.pact_signs drop constraint if exists pact_signs_sig_ok;
alter table public.pact_signs add constraint pact_signs_sig_ok check (sig is null or (char_length(sig) <= 9000 and sig ~ '^[ML0-9 ]+$'));
alter table public.pacts add column if not exists edited_at timestamptz;

-- rules: 1 to 10 short strings
create or replace function public.clean_rules(r jsonb) returns jsonb language sql immutable set search_path = public as $$
  select coalesce(jsonb_agg(left(trim(x), 120)), '[]'::jsonb) from (
    select x from jsonb_array_elements_text(case when jsonb_typeof(r) = 'array' then r else '[]'::jsonb end) x where trim(x) <> '' limit 10) q;
$$;

-- starting a pact no longer signs it for you: the owner signs like everyone else
create or replace function public.start_pact(cid uuid, t text, r jsonb, days int) returns json
language plpgsql security definer set search_path = public as $$
declare pid uuid; d0 date := (now() at time zone 'America/Los_Angeles')::date;
begin
  if not exists (select 1 from public.circles where id = cid and owner = auth.uid()) then raise exception 'Only the circle owner can start a pact.'; end if;
  update public.pacts set ended = true where circle_id = cid and not ended;
  insert into public.pacts (circle_id, title, rules, starts, ends, created_by)
  values (cid, trim(t), public.clean_rules(r), d0, d0 + greatest(1, least(days, 365)) - 1, auth.uid()) returning id into pid;
  return json_build_object('id', pid);
end $$;

-- changing a pact clears every signature: nobody is held to rules they didn't sign
create or replace function public.edit_pact(pid uuid, t text, r jsonb, days int) returns json
language plpgsql security definer set search_path = public as $$
declare p record; e date;
begin
  select pa.* into p from public.pacts pa join public.circles c on c.id = pa.circle_id where pa.id = pid and c.owner = auth.uid() and not pa.ended;
  if not found then raise exception 'Only the circle owner can change the pact.'; end if;
  e := p.starts + greatest(1, least(days, 365)) - 1;
  if e < (now() at time zone 'America/Los_Angeles')::date then raise exception 'That length has already passed. Make it longer.'; end if;
  update public.pacts set title = trim(t), rules = public.clean_rules(r), ends = e, edited_at = now() where id = pid;
  delete from public.pact_signs where pact_id = pid;
  return json_build_object('id', pid);
end $$;

create or replace function public.sign_pact(pid uuid, s text) returns json
language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from public.pacts p where p.id = pid and not p.ended and public.in_circle(p.circle_id)) then raise exception 'You can''t sign this pact.'; end if;
  if s is null or char_length(s) < 12 then raise exception 'Sign with your finger first.'; end if;
  insert into public.pact_signs (pact_id, user_id, sig, signed_at) values (pid, auth.uid(), s, now())
  on conflict (pact_id, user_id) do update set sig = excluded.sig, signed_at = now();
  return json_build_object('ok', true);
end $$;

-- ---------- places ----------
create or replace function public.is_minor(u uuid) returns boolean language sql security definer stable set search_path = public as $$
  select coalesce((select sp.minor from public.social_profiles sp where sp.id = u), false)
      or coalesce((select case when p.answers->>'age' ~ '^\d{1,3}$' then (p.answers->>'age')::int < 18 else false end from public.profiles p where p.id = u), false);
$$;

create table if not exists public.places (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 30),
  lat double precision not null check (lat between -90 and 90),
  lng double precision not null check (lng between -180 and 180),
  radius int not null default 150 check (radius between 50 and 1000),
  circles uuid[] not null default '{}',
  show_pin boolean not null default false,
  token text unique not null default replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''),
  created_at timestamptz not null default now()
);
create index if not exists places_user on public.places(user_id);
create table if not exists public.place_events (
  id bigint generated always as identity primary key,
  place_id uuid not null references public.places(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  kind text not null check (kind in ('arrive','leave')),
  at timestamptz not null default now()
);
create index if not exists place_events_place on public.place_events(place_id, at desc);
create table if not exists public.loc_prefs (user_id uuid primary key default auth.uid() references auth.users(id) on delete cascade, paused boolean not null default false);

alter table public.places enable row level security;
alter table public.place_events enable row level security;
alter table public.loc_prefs enable row level security;
drop policy if exists places_own on public.places;
create policy places_own on public.places for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
drop policy if exists pe_own on public.place_events;
create policy pe_own on public.place_events for select to authenticated using (user_id = auth.uid());
drop policy if exists lp_own on public.loc_prefs;
create policy lp_own on public.loc_prefs for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
grant select, insert, update, delete on public.places to authenticated;
grant select on public.place_events to authenticated;
grant select, insert, update, delete on public.loc_prefs to authenticated;
grant all on public.places, public.place_events, public.loc_prefs to service_role;
revoke all on public.places, public.place_events, public.loc_prefs from anon;

create or replace function public.places_guard() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if public.is_minor(new.user_id) then raise exception 'Places are for members 18 and up.'; end if;
  if tg_op = 'INSERT' and (select count(*) from public.places where user_id = new.user_id) >= 10 then raise exception 'You can have up to 10 places.'; end if;
  return new;
end $$;
drop trigger if exists places_guard on public.places;
create trigger places_guard before insert or update on public.places for each row execute function public.places_guard();

-- called only by the server ("push" function) with a place's private token. Returns who to notify, or null.
create or replace function public.place_ping(tok text, ev text, late boolean) returns json
language plpgsql security definer set search_path = public as $$
declare p record; l record; quiet boolean := coalesce(late, false);
begin
  if ev not in ('arrive','leave') then return null; end if;
  select * into p from public.places where token = tok for update;
  if not found then return null; end if;
  if public.is_minor(p.user_id) or exists (select 1 from public.loc_prefs where user_id = p.user_id and paused) then return json_build_object('name', p.name, 'quiet', true); end if;
  delete from public.place_events where user_id = p.user_id and at < now() - interval '7 days';
  if (select count(*) from public.place_events where user_id = p.user_id and at > now() - interval '1 day') >= 40 then return null; end if;
  select * into l from public.place_events where place_id = p.id order by at desc limit 1;
  if found then
    if l.kind = ev and l.at > now() - interval '18 hours' then return json_build_object('name', p.name, 'quiet', true); end if;
    if l.at > now() - interval '2 minutes' then quiet := true; end if;
  end if;
  insert into public.place_events (place_id, user_id, kind) values (p.id, p.user_id, ev);
  return json_build_object('uid', p.user_id, 'pid', p.id, 'name', p.name, 'quiet', quiet, 'to',
    (select coalesce(json_agg(distinct o.user_id), '[]'::json) from public.circle_members me join public.circle_members o on o.circle_id = me.circle_id
      where me.user_id = p.user_id and me.circle_id = any(p.circles) and o.user_id <> p.user_id));
end $$;

-- signatures + who's where, for one circle. Exact spots only when the owner turned "show pin" on.
create or replace function public.circle_extra(cid uuid) returns json
language plpgsql security definer stable set search_path = public as $$
begin
  if not public.in_circle(cid) then raise exception 'Not in this circle'; end if;
  return json_build_object(
    'signs', (select coalesce(json_agg(json_build_object('id', s.user_id, 'sig', s.sig, 'at', s.signed_at)), '[]'::json) from public.pact_signs s
       where s.pact_id = (select p.id from public.pacts p where p.circle_id = cid and not p.ended order by p.created_at desc limit 1)),
    'places', (select coalesce(json_agg(json_build_object('id', p.id, 'uid', p.user_id, 'name', p.name, 'kind', e.kind, 'at', e.at,
         'lat', case when p.show_pin or p.user_id = auth.uid() then p.lat end, 'lng', case when p.show_pin or p.user_id = auth.uid() then p.lng end,
         'r', case when p.show_pin or p.user_id = auth.uid() then p.radius end) order by e.at desc nulls last), '[]'::json)
       from public.places p join public.circle_members m on m.circle_id = cid and m.user_id = p.user_id
       left join lateral (select kind, at from public.place_events x where x.place_id = p.id and x.at > now() - interval '18 hours' order by x.at desc limit 1) e on true
       where cid = any(p.circles) and not public.is_minor(p.user_id)
         and not exists (select 1 from public.loc_prefs lp where lp.user_id = p.user_id and lp.paused)));
end $$;

revoke execute on function public.place_ping(text, text, boolean), public.is_minor(uuid), public.places_guard() from public, anon, authenticated;
grant execute on function public.place_ping(text, text, boolean), public.is_minor(uuid) to service_role;
revoke execute on function public.edit_pact(uuid, text, jsonb, int), public.sign_pact(uuid, text), public.circle_extra(uuid), public.start_pact(uuid, text, jsonb, int) from public, anon;
grant execute on function public.edit_pact(uuid, text, jsonb, int), public.sign_pact(uuid, text), public.circle_extra(uuid), public.start_pact(uuid, text, jsonb, int) to authenticated;
-- signing only goes through sign_pact now
revoke insert on public.pact_signs from authenticated;

select 'places ok' as status;
