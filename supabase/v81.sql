-- v8.2 waitlist moves out of the app and into a Google Sheet. Signups now have a name, a phone and a yes to texts.
-- The sheet talks to the push function with its own key. Only a hash of that key is kept here
alter table public.waitlist add column if not exists name text, add column if not exists phone text, add column if not exists sms_ok_at timestamptz, add column if not exists email_at timestamptz, add column if not exists sms_at timestamptz, add column if not exists note text;
update public.waitlist set email_at = sent_at where how = 'email' and email_at is null;
drop function if exists public.wl_list(); drop function if exists public.wl_code(bigint[]); drop function if exists public.wl_mark(bigint); drop function if exists public.wl_drop(bigint);

create table if not exists public.sheet_keys (h text primary key, kind text not null check (kind in ('setup','key')), until timestamptz, at timestamptz not null default now());
alter table public.sheet_keys enable row level security;
revoke all on public.sheet_keys, public.waitlist from anon, authenticated;
grant select, insert, update, delete on public.sheet_keys to service_role;
grant select, update, delete on public.waitlist to service_role;

-- US numbers become +1XXXXXXXXXX, other countries need their + in front. Anything else is null
create or replace function public.tidy_phone(p text) returns text language sql immutable set search_path = public as $$
  select case when d ~ '^[2-9][0-9]{2}[2-9][0-9]{6}$' then '+1' || d when d ~ '^1[2-9][0-9]{2}[2-9][0-9]{6}$' then '+' || d when trim(p) like '+%' and d !~ '^1' and d ~ '^[2-9][0-9]{7,14}$' then '+' || d end
  from (select regexp_replace(coalesce(p, ''), '[^0-9]', '', 'g') d) x $$;

drop function if exists public.join_waitlist(text, text, text);
create or replace function public.join_waitlist(p_email text, p_friends text default 'me', p_site text default '', p_name text default null, p_phone text default null, p_sms boolean default false)
returns jsonb language plpgsql security definer set search_path = public as $$
declare e text := lower(trim(coalesce(p_email, ''))); n text := nullif(left(trim(regexp_replace(coalesce(p_name, ''), '[[:cntrl:]<>]', ' ', 'g')), 60), ''); ph text := tidy_phone(p_phone);
begin
  if coalesce(p_site, '') <> '' then return jsonb_build_object('ok', true); end if; -- a bot filled the hidden box
  if char_length(e) > 160 or e !~ '^[^@[:space:]]+@[^@[:space:]]+[.][a-z]{2,}$' then return jsonb_build_object('ok', false, 'error', 'email'); end if;
  if ph is null and coalesce(trim(p_phone), '') <> '' then return jsonb_build_object('ok', false, 'error', 'phone'); end if;
  if (select count(*) from waitlist where created_at > now() - interval '1 hour') >= 300 then return jsonb_build_object('ok', false, 'error', 'busy'); end if;
  -- signing up twice only fills in what was missing, it never changes what's there
  insert into waitlist as w (email, friends, name, phone, sms_ok_at) values (e, case when p_friends in ('me','2-3','4-5','6+') then p_friends else 'me' end, n, ph, case when p_sms and ph is not null then now() end)
    on conflict (email) do update set name = coalesce(w.name, excluded.name), phone = coalesce(w.phone, excluded.phone), sms_ok_at = case when w.phone is null or w.phone = excluded.phone then coalesce(w.sms_ok_at, excluded.sms_ok_at) else w.sms_ok_at end;
  return jsonb_build_object('ok', true);
end $$;

-- a one-time code each. Asking again gives the same one back
create or replace function public.wl_give(ids bigint[]) returns void language plpgsql security definer set search_path = public as $$
declare r public.waitlist%rowtype; c text; begin
  for r in select * from public.waitlist where id = any(ids) and code is null for update loop if not public.wl_in(r) then
    c := public.gen_invite_code(); insert into public.founder_codes (code) values (c); update public.waitlist set code = c, invited = true where id = r.id; end if; end loop; end $$;
create or replace function public.wl_rows() returns json language sql stable security definer set search_path = public as $$
  select coalesce(json_agg(json_build_object('id', w.id, 'at', w.created_at, 'name', w.name, 'email', w.email, 'phone', w.phone, 'friends', w.friends, 'sms_ok', w.sms_ok_at is not null, 'code', w.code, 'email_at', w.email_at, 'sms_at', w.sms_at, 'note', w.note, 'in', public.wl_in(w)) order by w.id), '[]'::json) from public.waitlist w $$;
create or replace function public.wl_drop(ids bigint[]) returns void language plpgsql security definer set search_path = public as $$
declare cs text[]; begin select array_agg(code) into cs from public.waitlist where id = any(ids); delete from public.waitlist where id = any(ids); delete from public.founder_codes where code = any(cs) and used_by is null; end $$;
-- the setup code works once, then the sheet's own key takes over. A new setup turns the old sheet off
create or replace function public.sheet_pair(setup text, k text) returns boolean language plpgsql security definer set search_path = public as $$
begin if exists (select 1 from sheet_keys where kind = 'key' and h = k) then return true; end if;
  delete from sheet_keys where kind = 'setup' and h = setup and until > now(); if not found then return false; end if;
  delete from sheet_keys where kind = 'key'; insert into sheet_keys (h, kind) values (k, 'key'); return true; end $$;

revoke execute on function public.tidy_phone(text), public.join_waitlist(text, text, text, text, text, boolean), public.wl_give(bigint[]), public.wl_rows(), public.wl_drop(bigint[]), public.sheet_pair(text, text) from public, anon, authenticated;
grant execute on function public.join_waitlist(text, text, text, text, text, boolean) to anon, authenticated;
grant execute on function public.wl_give(bigint[]), public.wl_rows(), public.wl_drop(bigint[]), public.sheet_pair(text, text) to service_role;
