-- v8.3 security pass + members list for the founder's Google Sheet.
-- 1) AI limits that can't be raced. Every AI call takes a ticket first, one at a time, and the ticket counts as money spent until the real cost is in.
create table if not exists public.ai_holds (id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users(id) on delete cascade, usd numeric(12,6) not null, at timestamptz not null default now());
alter table public.ai_holds enable row level security;
revoke all on public.ai_holds from anon, authenticated;
grant select, insert, delete on public.ai_holds to service_role;
create or replace function public.ai_take(u uuid, k text, lim int, cap numeric, est numeric) returns json language plpgsql security definer set search_path = public as $$
declare t uuid; d date := (now() at time zone 'utc')::date; begin
  perform pg_advisory_xact_lock(820082);
  delete from ai_holds where at < now() - interval '4 minutes';
  if (select count(*) from ai_holds where user_id = u) >= 4 then return json_build_object('no', 'busy'); end if;
  if ai_today() + (select coalesce(sum(usd), 0) from ai_holds) >= cap then return json_build_object('no', 'rest'); end if;
  insert into ai_usage as a (user_id, day, kind, count) values (u, d, k, 1) on conflict (user_id, day, kind) do update set count = a.count + 1 where a.count < lim;
  if not found then return json_build_object('no', 'limit'); end if;
  insert into ai_holds (user_id, usd) values (u, greatest(est, 0)) returning id into t;
  return json_build_object('ok', t); end $$;
create or replace function public.ai_back(u uuid, k text) returns void language sql security definer set search_path = public as $$
  update ai_usage set count = greatest(0, count - 1) where user_id = u and day = (now() at time zone 'utc')::date and kind = k $$;
revoke execute on function public.ai_take(uuid, text, int, numeric, numeric), public.ai_back(uuid, text) from public, anon, authenticated;
grant execute on function public.ai_take(uuid, text, int, numeric, numeric), public.ai_back(uuid, text) to service_role;

-- 2) private photos: pictures only, 10 MB at most
update storage.buckets set file_size_limit = 10485760, allowed_mime_types = array['image/jpeg','image/png','image/webp','image/heic'] where id = 'photos';

-- 3) a streak or XP on the board can't be more than the days that account was really here (5 spare for days filled in late). Same for the under 18 flag: it follows their age
create or replace function public.sp_honest() returns trigger language plpgsql security definer set search_path = public as $$
declare n int; begin
  select count(*) + 5 into n from member_days where user_id = new.id;
  -- member_days started on Jan 1 2027, so older accounts get their earlier days on trust
  n := n + coalesce((select greatest(0, date '2027-01-01' - joined_at::date) from members where id = new.id), 0) + case when tg_op = 'UPDATE' and old.created_at < timestamptz '2027-01-03' then least(coalesce(old.best_streak, 0), 60) else 0 end;
  new.streak := least(greatest(coalesce(new.streak, 0), 0), n);
  new.best_streak := least(greatest(coalesce(new.best_streak, 0), new.streak), greatest(n, case when tg_op = 'UPDATE' then coalesce(old.best_streak, 0) else 0 end));
  new.xp := least(greatest(coalesce(new.xp, 0), 0), greatest(n * 600, case when tg_op = 'UPDATE' then coalesce(old.xp, 0) else 0 end));
  if is_minor(new.id) then new.minor := true; end if; if new.minor then new.public := false; end if;
  return new; end $$;
revoke execute on function public.sp_honest() from public, anon, authenticated;
drop trigger if exists sp_honest on public.social_profiles;
create trigger sp_honest before insert or update on public.social_profiles for each row execute function public.sp_honest();

-- 4) everybody who signed up, for the founder's sheet only. Never add journal, weight, money, food or age here
create or replace function public.mb_rows() returns json language sql stable security definer set search_path = public as $$
  select coalesce(json_agg(json_build_object('no', m.member_no, 'name', coalesce(nullif(s.display_name, ''), nullif(p.answers->>'name', '')), 'username', s.username, 'email', u.email, 'at', m.joined_at,
    'by', case when m.invited_by is null then null else coalesce(i.display_name, i.username, 'Member ' || (select x.member_no from members x where x.id = m.invited_by)) end,
    'seen', d.seen, 'days', d.days, 'week', d.week, 'streak', case when s.streak_on >= uday(m.id) - 1 then s.streak else 0 end, 'setup', p.id is not null) order by m.member_no), '[]'::json)
  from members m join auth.users u on u.id = m.id left join social_profiles s on s.id = m.id left join profiles p on p.id = m.id left join social_profiles i on i.id = m.invited_by
  left join lateral (select max(day) seen, count(*) filter (where did) days, count(*) filter (where did and day > uday(m.id) - 7) week from member_days where user_id = m.id) d on true
  where m.id <> 'b07b07b0-0000-4000-8000-000000000001' $$;
revoke execute on function public.mb_rows() from public, anon, authenticated;
grant execute on function public.mb_rows() to service_role;

-- 5) 13 and up. The age given at signup decides until they turn 18: changing the age in the app later can't unlock the adult parts
alter table public.members add column if not exists adult_on date; -- null = 18 or older when they joined
create or replace function public.is_minor(u uuid) returns boolean language sql security definer stable set search_path = public as $$
  select coalesce((select m.adult_on > current_date from public.members m where m.id = u), false)
      or coalesce((select sp.minor from public.social_profiles sp where sp.id = u), false)
      or coalesce((select case when p.answers->>'age' ~ '^\d{1,3}$' then (p.answers->>'age')::int < 18 else false end from public.profiles p where p.id = u), false) $$;
revoke execute on function public.is_minor(uuid) from public, anon, authenticated;
grant execute on function public.is_minor(uuid) to service_role;
-- Places stay 16 and up (the name is old, it checks under 16)
create or replace function public.is_under13(u uuid) returns boolean language sql security definer stable set search_path = public as $$
  select coalesce((select m.adult_on - interval '2 years' > current_date from public.members m where m.id = u), false)
      or coalesce((select case when p.answers->>'age' ~ '^\d{1,3}$' then (p.answers->>'age')::int < 16 else false end from public.profiles p where p.id = u), false) $$;
revoke execute on function public.is_under13(uuid) from public, anon, authenticated;
grant execute on function public.is_under13(uuid) to service_role;

-- 6) everybody has a profile from the second they join. Name and age come with the signup
create or replace function public.make_profile(u uuid, nm text, age int) returns void language plpgsql security definer set search_path = public as $$
declare b text; h text; i int := 0; kid boolean; begin
  if u = 'b07b07b0-0000-4000-8000-000000000001' or exists (select 1 from social_profiles where id = u) then return; end if;
  nm := nullif(left(trim(regexp_replace(coalesce(nm, ''), '[[:cntrl:]<>]', ' ', 'g')), 30), ''); if nm is null then return; end if;
  kid := coalesce(age < 18, false) or is_minor(u);
  b := left(regexp_replace(lower(nm), '[^a-z0-9]', '', 'g'), 14); if char_length(b) < 3 then b := 'member' || coalesce((select member_no::text from members where id = u), ''); end if; h := b;
  loop
    exit when not exists (select 1 from social_profiles where username = h) or i > 40; i := i + 1;
    h := b || case when i = 1 then coalesce((select member_no::text from members where id = u), '1') else (100 + floor(random() * 9000))::int::text end;
  end loop;
  insert into social_profiles (id, username, display_name, public, minor) values (u, h, nm, not kid, kid) on conflict do nothing;
exception when others then raise warning 'make_profile %', sqlerrm; -- never let this stop someone from joining
end $$;
revoke execute on function public.make_profile(uuid, text, int) from public, anon, authenticated;

create or replace function public.on_member_join() returns trigger language plpgsql security definer set search_path = public as $$
declare c text := upper(trim(coalesce(new.raw_user_meta_data->>'invite', ''))); inviter uuid; age int; begin
  select id into inviter from public.members where invite_code = c;
  if inviter is null then update public.founder_codes set used_by = new.id where code = c and used_by is null; end if;
  age := case when new.raw_user_meta_data->>'age' ~ '^\d{1,3}$' then (new.raw_user_meta_data->>'age')::int end;
  insert into public.members (id, member_no, invite_code, invited_by, adult_on)
  values (new.id, nextval('public.member_no_seq'), public.gen_invite_code(), inviter, case when age < 18 then (current_date + make_interval(years => 18 - age))::date end)
  on conflict (id) do nothing;
  perform public.make_profile(new.id, new.raw_user_meta_data->>'name', age);
  begin -- tells the founder's phone. The server looks the person up itself, this only carries the id
    perform net.http_post(url := 'https://zwjfgzvulmthyqhzwsaq.supabase.co/functions/v1/push', headers := '{"Content-Type":"application/json"}'::jsonb, body := jsonb_build_object('action', 'newmem', 'id', new.id), timeout_milliseconds := 15000);
  exception when others then null; end;
  return new; end $$;

create or replace function public.require_invite() returns trigger language plpgsql security definer set search_path = public as $$
declare c text := upper(trim(coalesce(new.raw_user_meta_data->>'invite', ''))); a text := new.raw_user_meta_data->>'age'; begin
  if a is not null and (a !~ '^\d{1,3}$' or a::int < 13 or a::int > 110) then raise exception 'AGE_13'; end if;
  if c = '' then raise exception 'INVITE_REQUIRED'; end if;
  if exists (select 1 from public.members where invite_code = c) or exists (select 1 from public.founder_codes where code = c and used_by is null) then return new; end if;
  raise exception 'INVITE_INVALID'; end $$;

-- phones still on an older copy of the app send name and age a step later
create or replace function public.profile_first() returns trigger language plpgsql security definer set search_path = public as $$
declare a int := case when new.answers->>'age' ~ '^\d{1,3}$' then (new.answers->>'age')::int end; begin
  if a < 13 then raise exception 'Wakora Lab is for ages 13 and up.'; end if;
  if a < 18 then update members set adult_on = (current_date + make_interval(years => 18 - a))::date where id = new.id and adult_on is null and joined_at > now() - interval '2 days'; end if;
  perform make_profile(new.id, coalesce(nullif(new.answers->>'name', ''), new.name), a); return new; end $$;
revoke execute on function public.profile_first() from public, anon, authenticated;
drop trigger if exists profile_first on public.profiles;
create trigger profile_first after insert or update of answers on public.profiles for each row execute function public.profile_first();

-- an adult can't browse for kids: under 18s only come up in search by their exact username, or to people who share a circle or an invite with them
create or replace function public.find_people(q text) returns json language sql stable security definer set search_path = public as $$
  select public.people(array(select s.id from public.social_profiles s where s.id <> auth.uid() and s.id <> 'b07b07b0-0000-4000-8000-000000000001' and not public.mod_hidden(s.id)
    and char_length(q) >= 2 and s.username like regexp_replace(lower(q), '([\\%_])', '\\\1', 'g') || '%'
    and (not s.minor or s.username = lower(trim(q)) or exists (select 1 from circle_members a join circle_members b on a.circle_id = b.circle_id where a.user_id = auth.uid() and b.user_id = s.id)
      or exists (select 1 from members m where (m.id = s.id and m.invited_by = auth.uid()) or (m.id = auth.uid() and m.invited_by = s.id)))
    order by s.username limit 12)) $$;
revoke execute on function public.find_people(text) from public, anon; grant execute on function public.find_people(text) to authenticated, service_role;

-- progress photos are for adults, whatever the phone says
create or replace function public.body_adult() returns trigger language plpgsql security definer set search_path = public as $$ begin if is_minor(new.user_id) then raise exception 'Progress photos are for people 18 and up.'; end if; return new; end $$;
revoke execute on function public.body_adult() from public, anon, authenticated;
drop trigger if exists body_adult on public.body_shots; create trigger body_adult before insert on public.body_shots for each row execute function public.body_adult();

-- 7) people who joined before this and never made one. They didn't pick, so it starts private
do $$ declare r record; begin for r in select p.id, coalesce(nullif(p.answers->>'name', ''), p.name) n, case when p.answers->>'age' ~ '^\d{1,3}$' then (p.answers->>'age')::int end a from profiles p join members m on m.id = p.id where not exists (select 1 from social_profiles s where s.id = p.id)
  loop perform make_profile(r.id, r.n, r.a); update social_profiles set public = false where id = r.id; end loop; end $$;
