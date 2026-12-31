-- v7.1: eating out. Menus the AI looked up, shared by everybody so each restaurant is only looked up once in a while. No personal data in here.
create table if not exists public.eats (
  key text primary key check (char_length(key) <= 140),
  name text not null check (char_length(name) <= 80),
  chain boolean not null default false,
  data jsonb not null check (pg_column_size(data) < 60000),
  at timestamptz not null default now()
);
alter table public.eats enable row level security;
revoke all on public.eats from anon, authenticated;
grant select, insert, update, delete on public.eats to service_role;
