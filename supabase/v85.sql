-- v8.5 pick your username at signup, with a live check. Two people could never share one (unique in the table), now they see it while typing
create or replace function public.name_state(n text, me uuid default null) returns text language plpgsql stable security definer set search_path = public as $$
begin
  n := lower(trim(coalesce(n, '')));
  if n !~ '^[a-z0-9_.]{3,20}$' or n !~ '[a-z0-9]' then return 'bad'; end if;
  if exists (select 1 from social_profiles where username = n and id is distinct from me) then return 'taken'; end if;
  -- names that look like the company. A name somebody has already can stay
  if regexp_replace(n, '[^a-z0-9]', '', 'g') ~ '^(wakora|admin|support$|official|founder$|moderator|mods?$|staff$|helpdesk|help$|system$|security$|deleted$|everyone$)' and not coalesce(is_founder(me), false)
    and not exists (select 1 from social_profiles where username = n and id = me) then return 'kept'; end if;
  if (mod_scan(n)).level = 'block' then return 'kept'; end if;
  return 'free'; end $$;
revoke execute on function public.name_state(text, uuid) from public, anon, authenticated;
grant execute on function public.name_state(text, uuid) to service_role;
create or replace function public.user_free(n text) returns json language plpgsql stable security definer set search_path = public as $$
declare s text := name_state(n, auth.uid()); b text; t text; i int; begin
  if s = 'taken' then b := left(regexp_replace(lower(trim(n)), '[^a-z0-9_.]', '', 'g'), 17);
    for i in 1..30 loop t := b || case when i < 9 then (i + 1)::text else (10 + floor(random() * 980))::int::text end; exit when name_state(t) = 'free'; t := null; end loop; end if;
  return json_build_object('s', s, 'try', t); end $$;
revoke execute on function public.user_free(text) from public;
grant execute on function public.user_free(text) to anon, authenticated;
-- the table says no too, whatever the app sends
create or replace function public.name_guard() returns trigger language plpgsql security definer set search_path = public as $$
begin if tg_op = 'UPDATE' and new.username = old.username then return new; end if;
  if name_state(new.username, new.id) = 'kept' then raise exception 'You can''t use that username. Try another.'; end if; return new; end $$;
revoke execute on function public.name_guard() from public, anon, authenticated;
drop trigger if exists name_guard on public.social_profiles; create trigger name_guard before insert or update of username on public.social_profiles for each row execute function public.name_guard();

create or replace function public.make_profile(u uuid, nm text, age int) returns void language plpgsql security definer set search_path = public as $$
declare b text; h text; i int := 0; kid boolean; want text; begin
  if u = 'b07b07b0-0000-4000-8000-000000000001' or exists (select 1 from social_profiles where id = u) then return; end if;
  nm := nullif(left(trim(regexp_replace(coalesce(nm, ''), '[[:cntrl:]<>]', ' ', 'g')), 30), ''); if nm is null then return; end if;
  kid := coalesce(age < 18, false) or is_minor(u);
  select lower(trim(raw_user_meta_data->>'username')) into want from auth.users where id = u;
  if name_state(want) = 'free' then insert into social_profiles (id, username, display_name, public, minor) values (u, want, nm, not kid, kid) on conflict do nothing; if found then return; end if; end if;
  b := left(regexp_replace(lower(nm), '[^a-z0-9]', '', 'g'), 14); if name_state(b) not in ('free', 'taken') then b := 'member' || coalesce((select member_no::text from members where id = u), ''); end if; h := b;
  loop
    exit when name_state(h) = 'free' or i > 40; i := i + 1;
    h := b || case when i = 1 then coalesce((select member_no::text from members where id = u), '1') else (100 + floor(random() * 9000))::int::text end;
  end loop;
  insert into social_profiles (id, username, display_name, public, minor) values (u, h, nm, not kid, kid) on conflict do nothing;
exception when others then raise warning 'make_profile %', sqlerrm; -- never let this stop someone from joining
end $$;
revoke execute on function public.make_profile(uuid, text, int) from public, anon, authenticated;

create or replace function public.require_invite() returns trigger language plpgsql security definer set search_path = public as $$
declare c text := upper(trim(coalesce(new.raw_user_meta_data->>'invite', ''))); a text := new.raw_user_meta_data->>'age'; w text := new.raw_user_meta_data->>'username'; begin
  if a is not null and (a !~ '^\d{1,3}$' or a::int < 13 or a::int > 110) then raise exception 'AGE_13'; end if;
  if c = '' then raise exception 'INVITE_REQUIRED'; end if;
  if not exists (select 1 from public.members where invite_code = c) and not exists (select 1 from public.founder_codes where code = c and used_by is null) then raise exception 'INVITE_INVALID'; end if;
  if w is not null and name_state(w) <> 'free' then raise exception 'USERNAME_TAKEN'; end if; -- somebody grabbed it a second earlier
  return new; end $$;
notify pgrst, 'reload schema';
