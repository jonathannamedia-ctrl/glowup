-- Wakora Lab: invite-only signup + member numbers.
-- Every member gets a member number (No. 001, 002...) and their own reusable invite code.
-- Nobody can create an account without a valid code: enforced in the database, not just the app.

create sequence if not exists public.member_no_seq start 1;

create table if not exists public.members (
  id uuid primary key references auth.users(id) on delete cascade,
  member_no int unique not null,
  invite_code text unique not null,
  invited_by uuid references public.members(id) on delete set null,
  joined_at timestamptz not null default now()
);

-- one-time codes for getting the first people in (each works once)
create table if not exists public.founder_codes (
  code text primary key,
  used_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);

alter table public.members enable row level security;
alter table public.founder_codes enable row level security;
-- no policies: people only reach these through the functions below

create or replace function public.gen_invite_code() returns text
language plpgsql as $$
declare
  abc text := 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  c text;
begin
  loop
    c := '';
    for i in 1..6 loop c := c || substr(abc, 1 + floor(random() * length(abc))::int, 1); end loop;
    exit when not exists (select 1 from public.members where invite_code = c)
          and not exists (select 1 from public.founder_codes where code = c);
  end loop;
  return c;
end $$;

-- block signups without a valid invite
create or replace function public.require_invite() returns trigger
language plpgsql security definer set search_path = public as $$
declare c text := upper(trim(coalesce(new.raw_user_meta_data->>'invite', '')));
begin
  if c = '' then raise exception 'INVITE_REQUIRED'; end if;
  if exists (select 1 from public.members where invite_code = c)
     or exists (select 1 from public.founder_codes where code = c and used_by is null) then
    return new;
  end if;
  raise exception 'INVITE_INVALID';
end $$;

-- give every new account its member number and its own invite code
create or replace function public.on_member_join() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  c text := upper(trim(coalesce(new.raw_user_meta_data->>'invite', '')));
  inviter uuid;
begin
  select id into inviter from public.members where invite_code = c;
  if inviter is null then
    update public.founder_codes set used_by = new.id where code = c and used_by is null;
  end if;
  insert into public.members (id, member_no, invite_code, invited_by)
  values (new.id, nextval('public.member_no_seq'), public.gen_invite_code(), inviter)
  on conflict (id) do nothing;
  return new;
end $$;

drop trigger if exists wl_require_invite on auth.users;
create trigger wl_require_invite before insert on auth.users
  for each row execute function public.require_invite();
drop trigger if exists wl_member_join on auth.users;
create trigger wl_member_join after insert on auth.users
  for each row execute function public.on_member_join();

-- people who already have accounts become members, oldest first
insert into public.members (id, member_no, invite_code, joined_at)
select s.id, nextval('public.member_no_seq'), public.gen_invite_code(), s.created_at
from (select u.id, u.created_at from auth.users u
      where not exists (select 1 from public.members m where m.id = u.id)
      order by u.created_at) s;

-- check a code before signing up (works signed out): who invited you
create or replace function public.check_invite(c text) returns json
language plpgsql security definer set search_path = public as $$
declare m record; nm text;
begin
  c := upper(trim(coalesce(c, '')));
  select * into m from public.members where invite_code = c;
  if found then
    select coalesce(display_name, username) into nm from public.social_profiles where id = m.id;
    return json_build_object('ok', true, 'by', nm, 'no', m.member_no);
  end if;
  if exists (select 1 from public.founder_codes where code = c and used_by is null) then
    return json_build_object('ok', true, 'by', 'Wakora Lab', 'no', null);
  end if;
  return json_build_object('ok', false);
end $$;

-- my member card + the people I brought in
create or replace function public.my_membership() returns json
language plpgsql security definer set search_path = public as $$
declare m record; by_name text; ppl json;
begin
  select * into m from public.members where id = auth.uid();
  if not found then return null; end if;
  select coalesce(display_name, username) into by_name from public.social_profiles where id = m.invited_by;
  select coalesce(json_agg(json_build_object(
           'no', x.member_no, 'at', x.joined_at,
           'name', coalesce(sp.display_name, sp.username), 'username', sp.username, 'avatar', sp.avatar_path)
         order by x.joined_at desc), '[]'::json)
    into ppl
    from public.members x left join public.social_profiles sp on sp.id = x.id
   where x.invited_by = m.id;
  return json_build_object('no', m.member_no, 'code', m.invite_code, 'joined', m.joined_at,
                           'by', by_name, 'people', ppl);
end $$;

grant execute on function public.check_invite(text) to anon, authenticated;
grant execute on function public.my_membership() to authenticated;
grant all on public.members, public.founder_codes to service_role;
grant usage, select on sequence public.member_no_seq to service_role;

-- one founder code so the owner can get in first (works once)
-- to let someone in without a member's code: insert into public.founder_codes (code) values ('<6 chars>');

select m.member_no, u.email, m.invite_code from public.members m join auth.users u on u.id = m.id
union all select null, 'founder code (unused)', code from public.founder_codes where used_by is null
order by 1 nulls last;
