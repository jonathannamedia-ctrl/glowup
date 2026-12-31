-- v7.2: music on posts (one of ours, your own sound, or a tagged song), and moving banners.
alter table public.posts add column if not exists music text;
alter table public.posts add column if not exists sound_path text;
alter table public.posts add column if not exists song jsonb;
alter table public.posts drop constraint if exists po_sound_ok;
-- a sound must be your own file: otherwise pointing at someone's private file would open it. A song may only point at Apple.
alter table public.posts add constraint po_sound_ok check (
  num_nonnulls(music, sound_path, song) <= 1
  and (music is null or music ~ '^[a-z-]{2,30}$')
  and (sound_path is null or (char_length(sound_path) <= 200 and split_part(sound_path, '/', 1) = user_id::text))
  and (song is null or (jsonb_typeof(song) = 'object' and pg_column_size(song) < 2000
    and coalesce(song->>'prev', '') ~ '^https://audio-ssl\.itunes\.apple\.com/' and coalesce(song->>'url', '') ~ '^https://(music|itunes)\.apple\.com/'
    and coalesce(song->>'art', '') ~ '^https://[a-z0-9-]+\.mzstatic\.com/' and char_length(coalesce(song->>'name', '')) between 1 and 120 and char_length(coalesce(song->>'artist', '')) between 1 and 120)));
create index if not exists posts_sound on public.posts (sound_path) where sound_path is not null;
grant update (caption, visibility, music, sound_path, song) on public.posts to authenticated;

update storage.buckets set allowed_mime_types = array['image/jpeg','image/png','image/webp','image/gif','image/heic','video/mp4','video/quicktime','video/webm','audio/mpeg','audio/mp4','audio/x-m4a','audio/aac','audio/wav','audio/ogg','audio/webm'] where id = 'social';
drop policy if exists social_read on storage.objects;
create policy social_read on storage.objects for select to authenticated using (bucket_id = 'social' and (
  (storage.foldername(name))[1] = auth.uid()::text or storage.filename(name) like 'avatar-%'
  or exists (select 1 from public.posts p where p.media_path = objects.name or p.sound_path = objects.name)
  or exists (select 1 from public.stories s where s.media_path = objects.name or s.overlay_path = objects.name)
  or exists (select 1 from public.social_profiles b where b.banner_path = objects.name)
  or exists (select 1 from public.stickers k where k.path = objects.name)));

-- how many people someone brought in who really made it into the app (signed up and set it up). Same privacy as the rest of the profile
create index if not exists members_by on public.members (invited_by) where invited_by is not null;
CREATE OR REPLACE FUNCTION public.people(ids uuid[])
 RETURNS json
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select coalesce(json_agg(case when p.id = auth.uid() or (p.public and not p.minor) or public.are_friends(auth.uid(), p.id)
    then json_build_object('id', p.id, 'username', p.username, 'display_name', p.display_name, 'bio', p.bio, 'avatar_path', p.avatar_path, 'streak', p.streak, 'best_streak', p.best_streak, 'streak_on', p.streak_on, 'public', p.public, 'founder', p.founder,
      'banner_path', p.banner_path, 'gender', p.gender, 'goals', p.goals, 'xp', p.xp,
      'invited', (select count(*) from public.members m where m.invited_by = p.id and exists (select 1 from public.profiles x where x.id = m.id)))
    else json_build_object('id', p.id, 'username', p.username, 'display_name', p.display_name, 'avatar_path', p.avatar_path, 'public', false, 'founder', p.founder, 'locked', true) end), '[]'::json)
  from public.social_profiles p where auth.uid() is not null and p.id = any(ids[1:200]) and not public.blk(auth.uid(), p.id) $function$;
