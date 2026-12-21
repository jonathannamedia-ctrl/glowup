-- Glow Up: database setup. Run once in Supabase → SQL Editor.
-- Every table is locked to its owner with row level security (RLS).

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  name text,
  answers jsonb,
  plan jsonb,
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);

create table if not exists public.days (
  user_id uuid not null references auth.users(id) on delete cascade,
  day date not null,
  data jsonb not null default '{}'::jsonb,
  updated_at timestamptz default now(),
  primary key (user_id, day)
);

create table if not exists public.weights (
  user_id uuid not null references auth.users(id) on delete cascade,
  day date not null,
  lb numeric not null,
  primary key (user_id, day)
);

create table if not exists public.products (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  data jsonb not null,
  status text not null default 'Want',
  created_at timestamptz default now()
);

create table if not exists public.checkins (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  day date not null default current_date,
  lb numeric,
  photo_path text,
  feedback text,
  created_at timestamptz default now()
);

create table if not exists public.chat (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null check (role in ('user','assistant')),
  content text not null,
  created_at timestamptz default now()
);

create table if not exists public.ai_usage (
  user_id uuid not null references auth.users(id) on delete cascade,
  day date not null,
  kind text not null,
  count int not null default 0,
  primary key (user_id, day, kind)
);

alter table public.profiles enable row level security;
alter table public.days     enable row level security;
alter table public.weights  enable row level security;
alter table public.products enable row level security;
alter table public.checkins enable row level security;
alter table public.chat     enable row level security;
alter table public.ai_usage enable row level security;

-- owners can do everything with their own rows
do $$ declare t text; begin
  foreach t in array array['days','weights','products','checkins','chat'] loop
    execute format('drop policy if exists own_rows on public.%I', t);
    execute format('create policy own_rows on public.%I for all using (auth.uid() = user_id) with check (auth.uid() = user_id)', t);
  end loop;
end $$;
drop policy if exists own_profile on public.profiles;
create policy own_profile on public.profiles for all using (auth.uid() = id) with check (auth.uid() = id);
-- usage is written only by the AI function (service role); users can read their own
drop policy if exists read_own_usage on public.ai_usage;
create policy read_own_usage on public.ai_usage for select using (auth.uid() = user_id);

-- private photo storage: each user reads/writes only their own folder  <user id>/...
insert into storage.buckets (id, name, public) values ('photos', 'photos', false)
  on conflict (id) do nothing;
drop policy if exists photos_own on storage.objects;
create policy photos_own on storage.objects for all
  using (bucket_id = 'photos' and (storage.foldername(name))[1] = auth.uid()::text)
  with check (bucket_id = 'photos' and (storage.foldername(name))[1] = auth.uid()::text);

-- make sure the app (signed-in users) can reach the tables; RLS above still limits them to their own rows
grant usage on schema public to anon, authenticated;
grant select, insert, update, delete on public.profiles, public.days, public.weights, public.products, public.checkins, public.chat to authenticated;
grant select on public.ai_usage to authenticated;
grant usage, select on all sequences in schema public to authenticated;

-- v2.2: side hustle / business plans
create table if not exists public.ventures (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  data jsonb not null,
  done jsonb not null default '[]'::jsonb,
  created_at timestamptz default now()
);
alter table public.ventures enable row level security;
drop policy if exists own_rows on public.ventures;
create policy own_rows on public.ventures for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
grant select, insert, update, delete on public.ventures to authenticated;
