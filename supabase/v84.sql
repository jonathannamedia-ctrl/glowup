-- v8.4b: a deleted person sees why. Only their random id, a one-way code and the reason are kept, for 90 days. No name, no email
create table if not exists public.gone (id uuid primary key, k text not null unique, why text, at timestamptz not null default now());
alter table public.gone enable row level security;
revoke all on public.gone from anon, authenticated;
create or replace function public.gone_add(u uuid, mail text, why text default null) returns void language plpgsql security definer set search_path = public as $$
begin
  delete from gone where at < now() - interval '90 days';
  if exists (select 1 from auth.users where id = u) then raise exception 'still here'; end if;
  insert into gone (id, k, why) values (u, encode(sha256(convert_to(u::text || ':' || lower(trim(mail)), 'UTF8')), 'hex'), nullif(left(trim(coalesce(why, '')), 200), '')) on conflict (id) do nothing; end $$;
revoke execute on function public.gone_add(uuid, text, text) from public, anon, authenticated;
grant execute on function public.gone_add(uuid, text, text) to service_role;
-- the phone they used still knows the code, nobody else can guess it
create or replace function public.why_gone(code text) returns json language sql stable security definer set search_path = public as $$
  select coalesce((select json_build_object('gone', true, 'why', g.why) from gone g where g.k = code and g.at > now() - interval '90 days'), json_build_object('gone', false)) $$;
revoke execute on function public.why_gone(text) from public;
grant execute on function public.why_gone(text) to anon, authenticated;
create or replace function public.api_gate() returns void language plpgsql stable security definer set search_path = public as $$
declare u uuid := auth.uid(); p text := coalesce(current_setting('request.path', true), ''); begin
  if u is null or p like '%/mod_me' or p like '%/why_gone' then return; end if;
  if public.mod_out(u) then raise exception 'MOD:banned' using errcode = 'PT403'; end if;
  if exists (select 1 from public.gone where id = u) then raise exception 'MOD:gone' using errcode = 'PT403'; end if; end $$;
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
  elsif act = 'why' then -- a new reason for someone who's suspended already
    if not mod_out(u) then return json_build_object('error', 'They aren''t suspended.'); end if;
    update mod_status set reason = why, updated_at = now() where user_id = u; return json_build_object('ok', true, 'id', u);
  elsif act = 'delete' then
    -- a stolen sheet can't empty the app in one go
    if (select count(*) from admin_log l where l.act = 'delete' and l.at > now() - interval '24 hours') >= 20 then return json_build_object('error', '20 deletes a day is the limit. Try again tomorrow.'); end if;
  else return json_build_object('error', 'Unknown action.'); end if;
  insert into admin_log (act, member_no, hours) values (act, no, hours);
  return json_build_object('ok', true, 'id', u); end $$;
create or replace function public.mb_rows() returns json language sql stable security definer set search_path = public as $$
  select coalesce(json_agg(json_build_object('no', m.member_no, 'name', coalesce(nullif(s.display_name, ''), nullif(p.answers->>'name', '')), 'username', s.username, 'email', u.email, 'at', m.joined_at,
    'by', case when m.invited_by is null then null else coalesce(i.display_name, i.username, 'Member ' || (select x.member_no from members x where x.id = m.invited_by)) end,
    'seen', d.seen, 'days', d.days, 'week', d.week, 'streak', case when s.streak_on >= uday(m.id) - 1 then s.streak else 0 end, 'setup', p.id is not null,
    'mod', mod_now(m.id), 'until', (select z.until from mod_status z where z.user_id = m.id), 'why', (select z.reason from mod_status z where z.user_id = m.id)) order by m.member_no), '[]'::json)
  from members m join auth.users u on u.id = m.id left join social_profiles s on s.id = m.id left join profiles p on p.id = m.id left join social_profiles i on i.id = m.invited_by
  left join lateral (select max(day) seen, count(*) filter (where did) days, count(*) filter (where did and day > uday(m.id) - 7) week from member_days where user_id = m.id) d on true
  where m.id <> 'b07b07b0-0000-4000-8000-000000000001' $$;
notify pgrst, 'reload schema';
