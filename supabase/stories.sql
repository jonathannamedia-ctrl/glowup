-- v4.0: public or private profiles (enforced here, not in the app), global leaderboard, 24 hour stories.
-- ---------- who can see a full profile: you, everyone if it's public, otherwise accepted friends ----------
create or replace function public.is_public(u uuid) returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.social_profiles where id = u and public and not minor) $$;
drop policy if exists sp_read on public.social_profiles;
create policy sp_read on public.social_profiles for select to authenticated using (id = auth.uid() or (public and not minor) or public.are_friends(auth.uid(), id));

-- cards: full details if you may see them, otherwise just name and photo with locked = true
create or replace function public.people(ids uuid[]) returns json language sql stable security definer set search_path = public as $$
  select coalesce(json_agg(case when p.id = auth.uid() or (p.public and not p.minor) or public.are_friends(auth.uid(), p.id)
    then json_build_object('id', p.id, 'username', p.username, 'display_name', p.display_name, 'bio', p.bio, 'avatar_path', p.avatar_path, 'streak', p.streak, 'best_streak', p.best_streak, 'streak_on', p.streak_on, 'public', p.public, 'founder', p.founder)
    else json_build_object('id', p.id, 'username', p.username, 'display_name', p.display_name, 'avatar_path', p.avatar_path, 'public', false, 'founder', p.founder, 'locked', true) end), '[]'::json)
  from public.social_profiles p where auth.uid() is not null and p.id = any(ids[1:200]) $$;
create or replace function public.find_people(q text) returns json language sql stable security definer set search_path = public as $$
  select public.people(array(select id from public.social_profiles where id <> auth.uid() and not public.mod_hidden(id)
    and char_length(q) >= 2 and username like regexp_replace(lower(q), '([\\%_])', '\\\1', 'g') || '%' order by username limit 12)) $$;
-- everyone with a public profile, live streaks only, plus where you'd land
create or replace function public.global_board(d date) returns json language sql stable security definer set search_path = public as $$
  with b as (select p.id, p.username, p.display_name, p.avatar_path, p.founder, p.best_streak, p.streak_on, p.public, case when p.streak_on >= least(d, current_date + 1) - 1 then p.streak else 0 end as streak
      from public.social_profiles p where p.public and not p.minor and not public.mod_hidden(p.id)),
    r as (select b.*, row_number() over (order by streak desc, best_streak desc, username) as rank from b)
  select case when auth.uid() is null then null else json_build_object('total', (select count(*) from r), 'mine', (select rank from r where id = auth.uid()),
    'rows', (select coalesce(json_agg(x order by x.rank), '[]'::json) from (select * from r where rank <= 100 or id = auth.uid()) x)) end $$;

-- a public post only stays public while the profile is
drop policy if exists po_read on public.posts;
create policy po_read on public.posts for select to authenticated using (user_id = auth.uid() or (visibility = 'public' and public.is_public(user_id)) or public.are_friends(auth.uid(), user_id));

-- ---------- stories ----------
create table if not exists public.stories (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  media_path text not null check (char_length(media_path) <= 200),
  media_type text not null check (media_type in ('image','video')),
  overlay_path text check (char_length(overlay_path) <= 200),
  music text check (music ~ '^[a-z0-9-]{2,30}$'),
  body text check (char_length(body) <= 600),
  audience text not null default 'friends' check (audience in ('friends','public')),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '24 hours'
);
create index if not exists stories_user on public.stories (user_id, expires_at);
create index if not exists stories_media on public.stories (media_path);
create index if not exists stories_over on public.stories (overlay_path);
create index if not exists posts_media on public.posts (media_path);
alter table public.stories enable row level security;
alter table public.reports add column if not exists story_id uuid references public.stories(id) on delete set null;
create or replace function public.story_room(u uuid) returns boolean language sql stable security definer set search_path = public as $$
  select count(*) < 20 from public.stories where user_id = u and created_at > now() - interval '24 hours' $$;
create or replace function public.story_mod(s uuid) returns boolean language sql stable security definer set search_path = public as $$
  select public.is_founder(auth.uid()) and exists (select 1 from public.reports where story_id = s and open) $$;
drop policy if exists st_read on public.stories;
create policy st_read on public.stories for select to authenticated using (user_id = auth.uid()
  or (expires_at > now() and not public.mod_hidden(user_id) and not public.mod_hidden(auth.uid()) and (public.are_friends(auth.uid(), user_id) or (audience = 'public' and public.is_public(user_id))))
  or public.story_mod(id));
drop policy if exists st_add on public.stories;
create policy st_add on public.stories for insert to authenticated with check (user_id = auth.uid() and split_part(media_path, '/', 1) = auth.uid()::text
  and (overlay_path is null or split_part(overlay_path, '/', 1) = auth.uid()::text) and (audience = 'friends' or public.is_public(auth.uid())) and public.story_room(auth.uid()));
drop policy if exists st_del on public.stories;
create policy st_del on public.stories for delete to authenticated using (user_id = auth.uid());
drop trigger if exists mod_text_t on public.stories;
create trigger mod_text_t before insert on public.stories for each row execute function public.mod_text();

create table if not exists public.story_views (
  story_id uuid not null references public.stories(id) on delete cascade,
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  react text check (react in ('🔥','💪','👏','❤️','😂')),
  created_at timestamptz not null default now(),
  primary key (story_id, user_id)
);
alter table public.story_views enable row level security;
create or replace function public.story_mine(s uuid) returns boolean language sql stable security definer set search_path = public as $$ select exists (select 1 from public.stories where id = s and user_id = auth.uid()) $$;
drop policy if exists sv_read on public.story_views;
create policy sv_read on public.story_views for select to authenticated using (user_id = auth.uid() or public.story_mine(story_id));
drop policy if exists sv_add on public.story_views;
create policy sv_add on public.story_views for insert to authenticated with check (user_id = auth.uid() and exists (select 1 from public.stories s where s.id = story_id));
drop policy if exists sv_upd on public.story_views;
create policy sv_upd on public.story_views for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());

-- the social bucket was readable by any member who guessed a path. Now a file opens only if you can see the post or story it belongs to
drop policy if exists social_read on storage.objects;
create policy social_read on storage.objects for select to authenticated using (bucket_id = 'social' and (
  (storage.foldername(name))[1] = auth.uid()::text or storage.filename(name) like 'avatar-%'
  or exists (select 1 from public.posts p where p.media_path = objects.name)
  or exists (select 1 from public.stories s where s.media_path = objects.name or s.overlay_path = objects.name)));

-- founder panel: story reports
create or replace function public.mod_del_story(s uuid) returns json language plpgsql security definer set search_path = public as $$
begin if not public.is_founder(auth.uid()) then raise exception 'Founder only'; end if; delete from public.stories where id = s; update public.mod_events set seen = true where ref = s; return json_build_object('ok', true); end $$;
create or replace function public.mod_list() returns json language plpgsql stable security definer set search_path = public as $$
begin if not public.is_founder(auth.uid()) then raise exception 'Founder only'; end if;
  return json_build_object(
    'events', (select coalesce(json_agg(x), '[]'::json) from (select e.id, e.user_id, e.type, e.kind, e.source, e.snippet, e.ref, e.note, e.active, e.seen, e.created_at, sp.username, coalesce(sp.display_name, pr.name) as name from public.mod_events e left join public.social_profiles sp on sp.id = e.user_id left join public.profiles pr on pr.id = e.user_id order by e.id desc limit 80) x),
    'reports', (select coalesce(json_agg(x), '[]'::json) from (select r.id, r.reason, r.created_at, r.post_id, r.comment_id, r.story_id, coalesce(r.user_id, p.user_id, s.user_id) as user_id, coalesce(p.caption, c.body, s.body) as body, coalesce(p.media_type, case when s.id is not null then 'story' end) as media_type, sp.username, rp.username as by from public.reports r left join public.posts p on p.id = r.post_id left join public.post_comments c on c.id = r.comment_id left join public.stories s on s.id = r.story_id left join public.social_profiles sp on sp.id = coalesce(r.user_id, p.user_id, c.user_id, s.user_id) left join public.social_profiles rp on rp.id = r.reporter where r.open order by r.id desc limit 60) x),
    'people', (select coalesce(json_agg(x), '[]'::json) from (select s.user_id, public.mod_now(s.user_id) as status, s.until, s.reason, public.mod_strikes(s.user_id) as strikes, sp.username, coalesce(sp.display_name, pr.name) as name from public.mod_status s left join public.social_profiles sp on sp.id = s.user_id left join public.profiles pr on pr.id = s.user_id where public.mod_now(s.user_id) <> 'ok' order by s.updated_at desc) x)); end $$;

-- grants (this project never grants by itself)
revoke all on public.stories, public.story_views from anon, authenticated;
grant select, delete on public.stories to authenticated;
grant insert (user_id, media_path, media_type, overlay_path, music, body, audience) on public.stories to authenticated;
grant select, insert, update on public.story_views to authenticated;
grant all on public.stories, public.story_views to service_role;
revoke execute on function public.is_public(uuid), public.people(uuid[]), public.find_people(text), public.global_board(date), public.story_room(uuid), public.story_mod(uuid), public.story_mine(uuid), public.mod_del_story(uuid) from public, anon;
grant execute on function public.is_public(uuid), public.people(uuid[]), public.find_people(text), public.global_board(date), public.story_room(uuid), public.story_mod(uuid), public.story_mine(uuid), public.mod_del_story(uuid) to authenticated;
select 'stories ok' as result;
