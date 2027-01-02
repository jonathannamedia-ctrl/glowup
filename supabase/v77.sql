-- v7.7: who stuck around. Day 7 for the founder, and ambassadors: 5 people you invited who are still logging a week in. Safe to run twice.

-- one row per person per day they used the app. did = they logged something, stamped by the server so the date can't be faked
create table if not exists public.member_days (user_id uuid not null references auth.users(id) on delete cascade, day date not null, did boolean not null default false, primary key (user_id, day));
create table if not exists public.ambassadors (user_id uuid primary key references auth.users(id) on delete cascade, at timestamptz not null default now());
create index if not exists members_inv on public.members (invited_by);
alter table public.member_days enable row level security;
alter table public.ambassadors enable row level security;
revoke all on public.member_days, public.ambassadors from anon, authenticated;
grant all on public.member_days, public.ambassadors to service_role;
alter table public.social_profiles add column if not exists amb boolean not null default false;

-- nobody can give themselves the badge
create or replace function public.sp_set_amb() returns trigger language plpgsql security definer set search_path = public as $$
begin new.amb := exists (select 1 from public.ambassadors a where a.user_id = new.id); return new; end $$;
drop trigger if exists sp_amb on public.social_profiles;
create trigger sp_amb before insert or update on public.social_profiles for each row execute function public.sp_set_amb();

-- the day they joined, on their own clock
create or replace function public.jday(u uuid) returns date language sql stable security definer set search_path = public as $$
  select ((joined_at at time zone public.utz(u)) - interval '4 hours')::date from public.members where id = u $$;
-- someone counts: logged on 3 different days, and one of them was a week or more after they joined
create or replace function public.stuck(u uuid) returns boolean language sql stable security definer set search_path = public as $$
  select count(*) >= 3 and coalesce(max(day) >= public.jday(u) + 7, false) from public.member_days where user_id = u and did $$;

create or replace function public.amb_check(u uuid) returns void language plpgsql security definer set search_path = public as $$
declare w uuid; begin
  select invited_by into w from public.members where id = u;
  if w is null or public.is_founder(w) or exists (select 1 from public.ambassadors where user_id = w) or not public.stuck(u) then return; end if;
  if (select count(*) from public.members m where m.invited_by = w and public.stuck(m.id)) < 5 then return; end if;
  insert into public.ambassadors (user_id) values (w) on conflict do nothing; if not found then return; end if;
  update public.social_profiles set amb = true where id = w;
  insert into public.notes (user_id, kind, title, body, url) values (w, 'friends', 'You''re an ambassador', '5 people you brought in are still locking in. The badge is on your profile.', '#people');
end $$;

-- opening the app
create or replace function public.seen() returns void language plpgsql security definer set search_path = public as $$
begin if auth.uid() is null then return; end if;
  insert into public.member_days (user_id, day) values (auth.uid(), public.uday(auth.uid())) on conflict do nothing; end $$;

-- logging something. Must never stop a day from saving
create or replace function public.days_did() returns trigger language plpgsql security definer set search_path = public as $$
declare d date; begin
  if new.data = '{}'::jsonb or (tg_op = 'UPDATE' and new.data = old.data) then return null; end if;
  begin d := public.uday(new.user_id);
    if new.day <> d then return null; end if;
    insert into public.member_days as m (user_id, day, did) values (new.user_id, d, true) on conflict (user_id, day) do update set did = true where not m.did;
    if found then perform public.amb_check(new.user_id); end if;
  exception when others then null; end; return null; end $$;
drop trigger if exists days_did on public.days;
create trigger days_did after insert or update on public.days for each row execute function public.days_did();

-- days people already logged before this existed
insert into public.member_days (user_id, day, did) select d.user_id, d.day, true from public.days d join public.members m on m.id = d.user_id
  where d.data <> '{}'::jsonb and d.day between public.jday(d.user_id) and public.uday(d.user_id) on conflict (user_id, day) do nothing;

create or replace function public.my_membership() returns json language plpgsql security definer set search_path = public as $$
declare m record; by_name text; ppl json; n int;
begin
  select * into m from public.members where id = auth.uid();
  if not found then return null; end if;
  select coalesce(display_name, username) into by_name from public.social_profiles where id = m.invited_by;
  select coalesce(json_agg(json_build_object('no', x.member_no, 'at', x.joined_at, 'name', coalesce(sp.display_name, sp.username), 'username', sp.username, 'avatar', sp.avatar_path,
           'ok', x.ok, 'day', case when public.blk(m.id, x.id) then null else greatest(0, public.uday(x.id) - public.jday(x.id)) end) order by x.joined_at desc), '[]'::json), count(*) filter (where x.ok)
    into ppl, n
    from (select y.*, public.stuck(y.id) ok from public.members y where y.invited_by = m.id) x left join public.social_profiles sp on sp.id = x.id;
  return json_build_object('no', m.member_no, 'code', m.invite_code, 'joined', m.joined_at, 'by', by_name, 'people', ppl, 'stuck', n,
    'amb', exists (select 1 from public.ambassadors where user_id = m.id));
end $$;

-- founder panel. Day 7 = opened the app on day 6, 7 or 8. Only people whose day 8 is over are in it, never the founder or the practice friend
create or replace function public.stay_list() returns json language plpgsql stable security definer set search_path = public as $$
begin if not public.is_founder(auth.uid()) then raise exception 'Founder only'; end if;
  return (with m as (select x.id, x.invited_by, public.jday(x.id) j, public.uday(x.id) t from public.members x where x.member_no <> 1 and x.id <> 'b07b07b0-0000-4000-8000-000000000001'),
    a as (select m.*, exists (select 1 from public.member_days d where d.user_id = m.id and d.day between j + 1 and j + 2) d1, exists (select 1 from public.member_days d where d.user_id = m.id and d.day between j + 6 and j + 8) d7,
      exists (select 1 from public.member_days d where d.user_id = m.id and d.day > t - 7) wk from m),
    i as (select invited_by w, count(*) n, count(*) filter (where public.stuck(id)) ok from public.members where invited_by is not null group by invited_by)
  select json_build_object('all', (select count(*) from a), 'week', (select count(*) from a where wk),
    'd1_of', (select count(*) from a where t > j + 2), 'd1', (select count(*) from a where t > j + 2 and d1),
    'd7_of', (select count(*) from a where t > j + 8), 'd7', (select count(*) from a where t > j + 8 and d7), 'soon', (select count(*) from a where t <= j + 8),
    'top', (select coalesce(json_agg(y order by y.ok desc, y.n desc), '[]'::json) from (select public.pname(i.w) name, s.username, i.n, i.ok, exists (select 1 from public.ambassadors b where b.user_id = i.w) amb
      from i left join public.social_profiles s on s.id = i.w order by i.ok desc, i.n desc limit 30) y))); end $$;

CREATE OR REPLACE FUNCTION public.people(ids uuid[])
 RETURNS json
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select coalesce(json_agg(case when p.id = auth.uid() or (p.public and not p.minor) or public.are_friends(auth.uid(), p.id)
    then json_build_object('id', p.id, 'username', p.username, 'display_name', p.display_name, 'bio', p.bio, 'avatar_path', p.avatar_path, 'streak', p.streak, 'best_streak', p.best_streak, 'streak_on', p.streak_on, 'public', p.public, 'founder', p.founder, 'amb', p.amb,
      'banner_path', p.banner_path, 'gender', p.gender, 'goals', p.goals, 'xp', p.xp, 'pins', p.pins,
      'invited', (select count(*) from public.members m where m.invited_by = p.id and exists (select 1 from public.profiles x where x.id = m.id)))
    else json_build_object('id', p.id, 'username', p.username, 'display_name', p.display_name, 'avatar_path', p.avatar_path, 'public', false, 'founder', p.founder, 'amb', p.amb, 'locked', true) end), '[]'::json)
  from public.social_profiles p where auth.uid() is not null and p.id = any(ids[1:200]) and not public.blk(auth.uid(), p.id) $function$;

revoke execute on function public.sp_set_amb(), public.jday(uuid), public.stuck(uuid), public.amb_check(uuid), public.days_did(), public.seen(), public.stay_list(), public.my_membership() from public, anon, authenticated;
grant execute on function public.seen(), public.stay_list(), public.my_membership() to authenticated;
