-- Glow Up v2.4 social: profiles, friends, posts (photo/video), likes, comments, reports. No direct messages.
create table if not exists public.social_profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  username text unique not null check (username ~ '^[a-z0-9_.]{3,20}$'),
  display_name text check (char_length(display_name) <= 30),
  bio text check (char_length(bio) <= 80),
  avatar_path text,
  streak int not null default 0,
  best_streak int not null default 0,
  streak_on date,
  public boolean not null default true,
  minor boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.social_profiles enable row level security;
drop policy if exists sp_read on public.social_profiles;
create policy sp_read on public.social_profiles for select to authenticated using (true);
drop policy if exists sp_write on public.social_profiles;
create policy sp_write on public.social_profiles for all to authenticated using (auth.uid() = id) with check (auth.uid() = id and (not minor or not public));

create table if not exists public.friendships (
  id bigint generated always as identity primary key,
  requester uuid not null references auth.users(id) on delete cascade,
  addressee uuid not null references auth.users(id) on delete cascade,
  status text not null default 'pending' check (status in ('pending','accepted')),
  created_at timestamptz not null default now(),
  unique (requester, addressee),
  check (requester <> addressee)
);
alter table public.friendships enable row level security;
drop policy if exists fr_read on public.friendships;
create policy fr_read on public.friendships for select to authenticated using (auth.uid() in (requester, addressee));
drop policy if exists fr_ask on public.friendships;
create policy fr_ask on public.friendships for insert to authenticated with check (auth.uid() = requester and status = 'pending'
  and not exists (select 1 from public.friendships f where f.requester = friendships.addressee and f.addressee = friendships.requester));
drop policy if exists fr_accept on public.friendships;
create policy fr_accept on public.friendships for update to authenticated using (auth.uid() = addressee) with check (auth.uid() = addressee and status = 'accepted');
drop policy if exists fr_remove on public.friendships;
create policy fr_remove on public.friendships for delete to authenticated using (auth.uid() in (requester, addressee));

create or replace function public.are_friends(a uuid, b uuid) returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.friendships where status = 'accepted' and ((requester = a and addressee = b) or (requester = b and addressee = a)))
$$;

create table if not exists public.posts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  caption text check (char_length(caption) <= 500),
  media_path text,
  media_type text check (media_type in ('image','video')),
  visibility text not null default 'friends' check (visibility in ('friends','public')),
  created_at timestamptz not null default now()
);
alter table public.posts enable row level security;
drop policy if exists po_read on public.posts;
create policy po_read on public.posts for select to authenticated using (user_id = auth.uid() or visibility = 'public' or public.are_friends(auth.uid(), user_id));
drop policy if exists po_add on public.posts;
create policy po_add on public.posts for insert to authenticated with check (user_id = auth.uid()
  and (visibility = 'friends' or not coalesce((select minor from public.social_profiles where id = auth.uid()), false)));
drop policy if exists po_del on public.posts;
create policy po_del on public.posts for delete to authenticated using (user_id = auth.uid());

create table if not exists public.post_likes (
  post_id uuid not null references public.posts(id) on delete cascade,
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (post_id, user_id)
);
alter table public.post_likes enable row level security;
drop policy if exists lk_read on public.post_likes;
create policy lk_read on public.post_likes for select to authenticated using (exists (select 1 from public.posts p where p.id = post_id));
drop policy if exists lk_add on public.post_likes;
create policy lk_add on public.post_likes for insert to authenticated with check (user_id = auth.uid() and exists (select 1 from public.posts p where p.id = post_id));
drop policy if exists lk_del on public.post_likes;
create policy lk_del on public.post_likes for delete to authenticated using (user_id = auth.uid());

create table if not exists public.post_comments (
  id uuid primary key default gen_random_uuid(),
  post_id uuid not null references public.posts(id) on delete cascade,
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  body text not null check (char_length(body) between 1 and 300),
  created_at timestamptz not null default now()
);
alter table public.post_comments enable row level security;
drop policy if exists cm_read on public.post_comments;
create policy cm_read on public.post_comments for select to authenticated using (exists (select 1 from public.posts p where p.id = post_id));
drop policy if exists cm_add on public.post_comments;
create policy cm_add on public.post_comments for insert to authenticated with check (user_id = auth.uid() and exists (select 1 from public.posts p where p.id = post_id));
drop policy if exists cm_del on public.post_comments;
create policy cm_del on public.post_comments for delete to authenticated using (user_id = auth.uid() or exists (select 1 from public.posts p where p.id = post_id and p.user_id = auth.uid()));

create table if not exists public.reports (
  id bigint generated always as identity primary key,
  reporter uuid not null default auth.uid() references auth.users(id) on delete cascade,
  post_id uuid references public.posts(id) on delete set null,
  reason text check (char_length(reason) <= 300),
  created_at timestamptz not null default now()
);
alter table public.reports enable row level security;
drop policy if exists rp_add on public.reports;
create policy rp_add on public.reports for insert to authenticated with check (reporter = auth.uid());

-- media: private bucket, signed URLs; anyone signed in can read, each user writes only their own folder
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('social', 'social', false, 52428800, array['image/jpeg','image/png','image/webp','image/heic','video/mp4','video/quicktime','video/webm'])
on conflict (id) do update set file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;
drop policy if exists social_read on storage.objects;
create policy social_read on storage.objects for select to authenticated using (bucket_id = 'social');
drop policy if exists social_write on storage.objects;
create policy social_write on storage.objects for insert to authenticated with check (bucket_id = 'social' and (storage.foldername(name))[1] = auth.uid()::text);
drop policy if exists social_update on storage.objects;
create policy social_update on storage.objects for update to authenticated using (bucket_id = 'social' and (storage.foldername(name))[1] = auth.uid()::text);
drop policy if exists social_delete on storage.objects;
create policy social_delete on storage.objects for delete to authenticated using (bucket_id = 'social' and (storage.foldername(name))[1] = auth.uid()::text);

select 'social ok' as result;
-- This project does not auto-grant table access. The AI function (service_role) and signed-in users need explicit grants.
grant usage on schema public to service_role;
grant all on all tables in schema public to service_role;
grant all on all sequences in schema public to service_role;
alter default privileges in schema public grant all on tables to service_role;
alter default privileges in schema public grant all on sequences to service_role;
grant select, insert, update, delete on public.social_profiles, public.friendships, public.posts, public.post_likes, public.post_comments to authenticated;
grant insert on public.reports to authenticated;
grant usage, select on all sequences in schema public to authenticated;
grant execute on function public.are_friends(uuid, uuid) to authenticated;
select 'grants ok' as result;
