-- v8.4 admin powers from the founder's Google Sheet: suspend for a set time, lift it, delete for good.
-- 1) a full suspension is mod_status 'banned', now with an optional end date
create or replace function public.mod_now(u uuid) returns text language sql stable security definer set search_path = public as $$
  select coalesce((select case when status <> 'ok' and until is not null and until <= now() then 'ok' else status end from public.mod_status where user_id = u), 'ok') $$;
create or replace function public.mod_out(u uuid) returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.mod_status where user_id = u and status = 'banned' and (until is null or until > now())) $$;
revoke execute on function public.mod_out(uuid) from public, anon;
grant execute on function public.mod_out(uuid) to authenticated, service_role;
-- 2) enforced on the server: every table and function call is checked first, so an edited app can't get around it. mod_me stays open so the lock screen can say until when
create or replace function public.api_gate() returns void language plpgsql stable security definer set search_path = public as $$
declare u uuid := auth.uid(); begin
  if u is null or coalesce(current_setting('request.path', true), '') like '%/mod_me' then return; end if;
  if public.mod_out(u) then raise exception 'MOD:banned' using errcode = 'PT403'; end if; end $$;
revoke execute on function public.api_gate() from public;
grant execute on function public.api_gate() to anon, authenticated, service_role;
drop policy if exists files_out on storage.objects;
create policy files_out on storage.objects as restrictive for all to authenticated using (not (select public.mod_out(auth.uid()))) with check (not (select public.mod_out(auth.uid())));
-- 3) what was done to who. No names or emails, so a deleted person stays deleted
create table if not exists public.admin_log (id bigint generated always as identity primary key, at timestamptz not null default now(), act text not null, member_no int not null, hours numeric);
alter table public.admin_log enable row level security;
revoke all on public.admin_log from anon, authenticated;
grant select, insert on public.admin_log to service_role;
create or replace function public.admin_act(act text, no int, mail text, hours numeric default null, why text default null) returns json language plpgsql security definer set search_path = public as $$
declare u uuid; begin
  select m.id into u from members m join auth.users a on a.id = m.id where m.member_no = no and lower(a.email) = lower(trim(mail));
  if u is null then return json_build_object('error', 'Couldn''t find that person. Wait for the sheet to refresh and try again.'); end if;
  if no = 1 or u = 'b07b07b0-0000-4000-8000-000000000001' then return json_build_object('error', 'You can''t do that to this account.'); end if;
  why := nullif(left(trim(coalesce(why, '')), 200), '');
  if act = 'suspend' then
    if hours is not null and (hours <= 0 or hours > 87600) then return json_build_object('error', 'Pick a time between 1 hour and 10 years.'); end if;
    perform mod_set(u, 'banned', hours, why); insert into mod_events (user_id, type, note, by_user, seen) values (u, 'ban', why, (select id from members where member_no = 1), true);
  elsif act = 'lift' then
    perform mod_set(u, 'ok', null, null); insert into mod_events (user_id, type, by_user, seen) values (u, 'clear', (select id from members where member_no = 1), true);
  elsif act = 'delete' then
    -- a stolen sheet can't empty the app in one go
    if (select count(*) from admin_log l where l.act = 'delete' and l.at > now() - interval '24 hours') >= 20 then return json_build_object('error', '20 deletes a day is the limit. Try again tomorrow.'); end if;
  else return json_build_object('error', 'Unknown action.'); end if;
  insert into admin_log (act, member_no, hours) values (act, no, hours);
  return json_build_object('ok', true, 'id', u); end $$;
revoke execute on function public.admin_act(text, int, text, numeric, text) from public, anon, authenticated;
grant execute on function public.admin_act(text, int, text, numeric, text) to service_role;
grant delete on public.waitlist to service_role; -- a deleted member leaves the waitlist too
-- 4) the members list shows who's suspended
create or replace function public.mb_rows() returns json language sql stable security definer set search_path = public as $$
  select coalesce(json_agg(json_build_object('no', m.member_no, 'name', coalesce(nullif(s.display_name, ''), nullif(p.answers->>'name', '')), 'username', s.username, 'email', u.email, 'at', m.joined_at,
    'by', case when m.invited_by is null then null else coalesce(i.display_name, i.username, 'Member ' || (select x.member_no from members x where x.id = m.invited_by)) end,
    'seen', d.seen, 'days', d.days, 'week', d.week, 'streak', case when s.streak_on >= uday(m.id) - 1 then s.streak else 0 end, 'setup', p.id is not null,
    'mod', mod_now(m.id), 'until', (select z.until from mod_status z where z.user_id = m.id)) order by m.member_no), '[]'::json)
  from members m join auth.users u on u.id = m.id left join social_profiles s on s.id = m.id left join profiles p on p.id = m.id left join social_profiles i on i.id = m.invited_by
  left join lateral (select max(day) seen, count(*) filter (where did) days, count(*) filter (where did and day > uday(m.id) - 7) week from member_days where user_id = m.id) d on true
  where m.id <> 'b07b07b0-0000-4000-8000-000000000001' $$;
revoke execute on function public.mb_rows() from public, anon, authenticated;
grant execute on function public.mb_rows() to service_role;
-- 5) last on purpose: if anything above fails, the check isn't switched on
alter role authenticator set pgrst.db_pre_request = 'public.api_gate';
notify pgrst, 'reload config';
notify pgrst, 'reload schema';
