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
