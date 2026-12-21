-- Wakora Lab: circles (small groups that lock in together) + pacts (a promise with a start and end).
-- Members choose per circle what the others can see. Everything others see goes through circle_board(),
-- which reads each member's own share settings. Nobody reads anyone's raw data directly.

create table if not exists public.circles (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 2 and 30),
  owner uuid not null references auth.users(id) on delete cascade,
  code text unique not null,
  created_at timestamptz not null default now()
);

create table if not exists public.circle_members (
  circle_id uuid not null references public.circles(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null default 'member' check (role in ('owner','member')),
  share jsonb not null default '{"streak":true,"checklist":true,"journal":false,"gym":true,"water":true,"food":false,"week":true}'::jsonb,
  joined_at timestamptz not null default now(),
  primary key (circle_id, user_id)
);

create table if not exists public.pacts (
  id uuid primary key default gen_random_uuid(),
  circle_id uuid not null references public.circles(id) on delete cascade,
  title text not null check (char_length(title) between 2 and 60),
  rules jsonb not null default '[]'::jsonb,
  starts date not null,
  ends date not null,
  created_by uuid not null references auth.users(id) on delete cascade,
  ended boolean not null default false,
  created_at timestamptz not null default now()
);

create table if not exists public.pact_signs (
  pact_id uuid not null references public.pacts(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  signed_at timestamptz not null default now(),
  primary key (pact_id, user_id)
);

alter table public.circles enable row level security;
alter table public.circle_members enable row level security;
alter table public.pacts enable row level security;
alter table public.pact_signs enable row level security;

create or replace function public.in_circle(c uuid) returns boolean
language sql security definer stable set search_path = public as $$
  select exists (select 1 from public.circle_members where circle_id = c and user_id = auth.uid());
$$;

drop policy if exists circles_read on public.circles;
create policy circles_read on public.circles for select to authenticated using (public.in_circle(id));
drop policy if exists circles_owner on public.circles;
create policy circles_owner on public.circles for update to authenticated using (owner = auth.uid()) with check (owner = auth.uid());
drop policy if exists circles_del on public.circles;
create policy circles_del on public.circles for delete to authenticated using (owner = auth.uid());

drop policy if exists cm_read on public.circle_members;
create policy cm_read on public.circle_members for select to authenticated using (public.in_circle(circle_id));
drop policy if exists cm_mine on public.circle_members;
create policy cm_mine on public.circle_members for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
drop policy if exists cm_leave on public.circle_members;
create policy cm_leave on public.circle_members for delete to authenticated
  using (user_id = auth.uid() or exists (select 1 from public.circles c where c.id = circle_id and c.owner = auth.uid()));

drop policy if exists pacts_read on public.pacts;
create policy pacts_read on public.pacts for select to authenticated using (public.in_circle(circle_id));
drop policy if exists ps_read on public.pact_signs;
create policy ps_read on public.pact_signs for select to authenticated
  using (exists (select 1 from public.pacts p where p.id = pact_id and public.in_circle(p.circle_id)));
drop policy if exists ps_sign on public.pact_signs;
create policy ps_sign on public.pact_signs for insert to authenticated
  with check (user_id = auth.uid() and exists (select 1 from public.pacts p where p.id = pact_id and public.in_circle(p.circle_id)));

grant select, update, delete on public.circles to authenticated;
grant select, update, delete on public.circle_members to authenticated;
grant select on public.pacts to authenticated;
grant select, insert on public.pact_signs to authenticated;
grant all on public.circles, public.circle_members, public.pacts, public.pact_signs to service_role;
grant execute on function public.in_circle(uuid) to authenticated;

-- make a circle (you become its owner)
create or replace function public.create_circle(n text) returns json
language plpgsql security definer set search_path = public as $$
declare cid uuid; c text;
begin
  if auth.uid() is null then raise exception 'not signed in'; end if;
  if (select count(*) from public.circle_members where user_id = auth.uid()) >= 10 then raise exception 'You can be in up to 10 circles.'; end if;
  c := public.gen_invite_code();
  while exists (select 1 from public.circles where code = c) loop c := public.gen_invite_code(); end loop;
  insert into public.circles (name, owner, code) values (trim(n), auth.uid(), c) returning id into cid;
  insert into public.circle_members (circle_id, user_id, role) values (cid, auth.uid(), 'owner');
  return json_build_object('id', cid, 'code', c);
end $$;

-- join with a circle code
create or replace function public.join_circle(c text) returns json
language plpgsql security definer set search_path = public as $$
declare ci record;
begin
  if auth.uid() is null then raise exception 'not signed in'; end if;
  select * into ci from public.circles where code = upper(trim(c));
  if not found then return json_build_object('ok', false, 'error', 'That circle code doesn''t exist.'); end if;
  if exists (select 1 from public.circle_members where circle_id = ci.id and user_id = auth.uid()) then
    return json_build_object('ok', true, 'id', ci.id, 'name', ci.name, 'already', true);
  end if;
  if (select count(*) from public.circle_members where circle_id = ci.id) >= 20 then
    return json_build_object('ok', false, 'error', 'That circle is full (20 people max).');
  end if;
  insert into public.circle_members (circle_id, user_id) values (ci.id, auth.uid());
  return json_build_object('ok', true, 'id', ci.id, 'name', ci.name);
end $$;

-- start a pact (owner only; ends any running one)
create or replace function public.start_pact(cid uuid, t text, r jsonb, days int) returns json
language plpgsql security definer set search_path = public as $$
declare pid uuid; d0 date := (now() at time zone 'America/Los_Angeles')::date;
begin
  if not exists (select 1 from public.circles where id = cid and owner = auth.uid()) then raise exception 'Only the circle owner can start a pact.'; end if;
  update public.pacts set ended = true where circle_id = cid and not ended;
  insert into public.pacts (circle_id, title, rules, starts, ends, created_by)
  values (cid, trim(t), coalesce(r, '[]'::jsonb), d0, d0 + greatest(1, least(days, 365)) - 1, auth.uid()) returning id into pid;
  insert into public.pact_signs (pact_id, user_id) values (pid, auth.uid());
  return json_build_object('id', pid);
end $$;

-- how a member's day looks: done habits out of total (a day "counts" at 80%)
create or replace function public.day_done(uid uuid, d date) returns int
language sql security definer stable set search_path = public as $$
  select count(*)::int from public.profiles p, jsonb_array_elements(coalesce(p.plan->'habits','[]'::jsonb)) h
  join public.days dd on dd.user_id = uid and dd.day = d
  where p.id = uid and (dd.data->>(h->>'id')) = 'true';
$$;

-- everything one circle shows, filtered by each member's own share settings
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
             case when (m.share->>'journal')::boolean then nullif(dd.data->>'note', '') end as journal,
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

-- my circles, with a quick summary for the list
create or replace function public.my_circles(d date) returns json
language sql security definer stable set search_path = public as $$
  select coalesce(json_agg(json_build_object(
    'id', c.id, 'name', c.name, 'code', c.code, 'mine', c.owner = auth.uid(),
    'count', (select count(*) from public.circle_members x where x.circle_id = c.id),
    'locked', (select count(*) from public.circle_members x
                 left join public.profiles pr on pr.id = x.user_id
                where x.circle_id = c.id
                  and public.day_done(x.user_id, d) >= greatest(1, ceil(jsonb_array_length(coalesce(pr.plan->'habits','[]'::jsonb)) * 0.8))),
    'faces', (select json_agg(json_build_object('name', coalesce(sp.display_name, sp.username, 'M'), 'username', sp.username, 'avatar', sp.avatar_path))
                from (select * from public.circle_members x where x.circle_id = c.id order by x.joined_at limit 5) x
                left join public.social_profiles sp on sp.id = x.user_id),
    'pact', (select json_build_object('title', p.title, 'starts', p.starts, 'ends', p.ends) from public.pacts p
               where p.circle_id = c.id and not p.ended order by p.created_at desc limit 1)
  ) order by cm.joined_at), '[]'::json)
  from public.circle_members cm join public.circles c on c.id = cm.circle_id
  where cm.user_id = auth.uid();
$$;

grant execute on function public.create_circle(text), public.join_circle(text), public.start_pact(uuid, text, jsonb, int),
  public.circle_board(uuid, date), public.my_circles(date) to authenticated;
revoke execute on function public.day_done(uuid, date) from public, anon, authenticated;

select 'circles ok' as status;
