-- v8.1 waitlist: see who signed up, give them a one-time code, and let the push function email it. Founder only
alter table public.waitlist add column if not exists code text, add column if not exists sent_at timestamptz, add column if not exists how text;
revoke all on public.waitlist from anon, authenticated;
grant select, update on public.waitlist to service_role;

create or replace function public.wl_in(w public.waitlist) returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from founder_codes f where f.code = w.code and f.used_by is not null) or exists (select 1 from auth.users u where lower(u.email) = w.email) $$;

create or replace function public.wl_list() returns json language plpgsql stable security definer set search_path = public as $$
begin if not public.is_founder(auth.uid()) then raise exception 'Founder only'; end if;
  return (select coalesce(json_agg(json_build_object('id', w.id, 'email', w.email, 'friends', w.friends, 'at', w.created_at, 'code', w.code, 'sent', w.sent_at, 'how', w.how, 'in', public.wl_in(w)) order by w.created_at, w.id), '[]'::json) from public.waitlist w); end $$;

-- a code each, used once. Asking again gives the same code back
create or replace function public.wl_code(ids bigint[]) returns json language plpgsql security definer set search_path = public as $$
declare r public.waitlist%rowtype; c text; begin if not public.is_founder(auth.uid()) then raise exception 'Founder only'; end if;
  if coalesce(array_length(ids, 1), 0) not between 1 and 50 then raise exception 'Pick 1 to 50 people.'; end if;
  for r in select * from public.waitlist where id = any(ids) and code is null for update loop if not public.wl_in(r) then
    c := public.gen_invite_code(); insert into public.founder_codes (code) values (c); update public.waitlist set code = c where id = r.id; end if; end loop;
  return (select coalesce(json_agg(json_build_object('id', id, 'email', email, 'code', code)), '[]'::json) from public.waitlist w where id = any(ids) and code is not null and not public.wl_in(w)); end $$;

create or replace function public.wl_mark(i bigint) returns void language plpgsql security definer set search_path = public as $$
begin if not public.is_founder(auth.uid()) then raise exception 'Founder only'; end if;
  update public.waitlist set invited = true, sent_at = now(), how = 'copy' where id = i and code is not null; end $$;

create or replace function public.wl_drop(i bigint) returns void language plpgsql security definer set search_path = public as $$
declare c text; begin if not public.is_founder(auth.uid()) then raise exception 'Founder only'; end if;
  delete from public.waitlist where id = i returning code into c; if c is not null then delete from public.founder_codes where code = c and used_by is null; end if; end $$;

revoke execute on function public.wl_in(public.waitlist), public.wl_list(), public.wl_code(bigint[]), public.wl_mark(bigint), public.wl_drop(bigint) from public, anon, authenticated;
grant execute on function public.wl_list(), public.wl_code(bigint[]), public.wl_mark(bigint), public.wl_drop(bigint) to authenticated;
grant execute on function public.wl_in(public.waitlist) to service_role;
