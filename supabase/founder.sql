-- Founder badge: member No. 001 gets founder = true on their social profile. Nobody can set it themselves.
alter table public.social_profiles add column if not exists founder boolean not null default false;
create or replace function public.sp_set_founder() returns trigger language plpgsql security definer set search_path = public as $$
begin new.founder := exists (select 1 from public.members m where m.id = new.id and m.member_no = 1); return new; end $$;
drop trigger if exists sp_founder on public.social_profiles;
create trigger sp_founder before insert or update on public.social_profiles for each row execute function public.sp_set_founder();
update public.social_profiles set founder = founder;
select username, founder from public.social_profiles where founder;
