-- wakoralab.com waitlist: the website can only add to it. Nobody reads it through the API, only in the Supabase dashboard.
create table if not exists public.waitlist (
  id bigint generated always as identity primary key,
  email text not null unique check (char_length(email) between 6 and 160),
  friends text not null default 'me' check (friends in ('me','2-3','4-5','6+')),
  invited boolean not null default false,
  created_at timestamptz not null default now()
);
alter table public.waitlist enable row level security;
revoke all on public.waitlist from anon, authenticated;

create or replace function public.join_waitlist(p_email text, p_friends text default 'me', p_site text default '')
returns jsonb language plpgsql security definer set search_path = public as $$
declare e text := lower(trim(coalesce(p_email, '')));
begin
  if coalesce(p_site, '') <> '' then return jsonb_build_object('ok', true); end if; -- a bot filled the hidden box
  if char_length(e) > 160 or e !~ '^[^@[:space:]]+@[^@[:space:]]+[.][a-z]{2,}$' then return jsonb_build_object('ok', false, 'error', 'email'); end if;
  if (select count(*) from waitlist where created_at > now() - interval '1 hour') >= 300 then return jsonb_build_object('ok', false, 'error', 'busy'); end if;
  insert into waitlist (email, friends) values (e, case when p_friends in ('me','2-3','4-5','6+') then p_friends else 'me' end) on conflict (email) do nothing;
  return jsonb_build_object('ok', true);
end $$;
revoke execute on function public.join_waitlist(text, text, text) from public;
grant execute on function public.join_waitlist(text, text, text) to anon, authenticated;
