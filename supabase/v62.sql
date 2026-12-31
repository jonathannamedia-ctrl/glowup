-- v6.2: a to-do list, separate from the routine. Only the owner ever sees it. It never counts toward the streak.
create table if not exists public.todos (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  t text not null check (char_length(t) between 1 and 120),
  note text check (char_length(note) <= 300),
  day date,
  auto jsonb check (auto is null or pg_column_size(auto) < 400),
  base date,
  done_at timestamptz,
  by_app boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists todos_user on public.todos (user_id, created_at desc);
alter table public.todos enable row level security;
drop policy if exists td_own on public.todos;
create policy td_own on public.todos for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
revoke all on public.todos from anon;
grant select, insert, update, delete on public.todos to authenticated;
grant all on public.todos to service_role;
