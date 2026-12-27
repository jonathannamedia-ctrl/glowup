-- v5.5: the DM and sticker functions never got their grant on the live database, so nobody could open a thread or send. Same grant as v5.sql.
grant execute on function public.sticker_del(uuid), public.can_dm(uuid), public.dm_inbox(), public.dm_thread(uuid, timestamptz), public.dm_seen(uuid) to authenticated;
notify pgrst, 'reload schema';

-- habits can be set to certain weekdays: {"days":[1,2,3,4,5]}, 0 is Sunday. No days means every day.
create or replace function public.hab_on(h jsonb, d date) returns boolean language sql immutable set search_path = public as $$
  select case when jsonb_typeof(h->'days') = 'array' and jsonb_array_length(h->'days') > 0 then (h->'days') @> to_jsonb(extract(dow from d)::int) else true end $$;
create or replace function public.day_total(uid uuid, d date) returns int language sql security definer stable set search_path = public as $$
  select count(*)::int from public.profiles p, jsonb_array_elements(coalesce(p.plan->'habits','[]'::jsonb)) h where p.id = uid and public.hab_on(h, d) $$;
create or replace function public.day_done(uid uuid, d date) returns int language sql security definer stable set search_path = public as $$
  select count(*)::int from public.profiles p, jsonb_array_elements(coalesce(p.plan->'habits','[]'::jsonb)) h
  join public.days dd on dd.user_id = uid and dd.day = d
  where p.id = uid and public.hab_on(h, d) and (dd.data->>(h->>'id')) = 'true' $$;
create or replace function public.day_ok(uid uuid, d date) returns boolean language sql security definer stable set search_path = public as $$
  select public.day_done(uid, d) >= greatest(1, ceil(public.day_total(uid, d) * 0.8)) $$;
revoke execute on function public.day_total(uuid, date), public.day_ok(uuid, date), public.day_done(uuid, date) from public, anon, authenticated;
grant execute on function public.day_total(uuid, date), public.day_done(uuid, date) to service_role;
create or replace function public.circle_board(cid uuid, d date) returns json
language plpgsql security definer set search_path = public as $$
declare out json;
begin
  if not public.in_circle(cid) then raise exception 'Not in this circle'; end if;
  select json_build_object(
    'circle', (select json_build_object('id', c.id, 'name', c.name, 'code', c.code, 'owner', c.owner, 'mine', c.owner = auth.uid()) from public.circles c where c.id = cid),
    'pact', (select json_build_object('id', p.id, 'title', p.title, 'rules', p.rules, 'starts', p.starts, 'ends', p.ends,
                     'signed', (select coalesce(json_agg(s.user_id), '[]'::json) from public.pact_signs s where s.pact_id = p.id))
             from public.pacts p where p.circle_id = cid and not p.ended order by p.created_at desc limit 1),
    'members', (select coalesce(json_agg(row_to_json(x) order by x.me desc, x.joined), '[]'::json) from (
      select m.user_id as id, m.user_id = auth.uid() as me, m.role, m.joined_at as joined, m.share,
             coalesce(sp.display_name, sp.username, pr.name, 'Member') as name, sp.username, sp.avatar_path as avatar, mb.member_no as no,
             case when (m.share->>'streak')::boolean is not false then
               case when sp.streak_on >= d - 1 then coalesce(sp.streak, 0) else 0 end end as streak,
             public.day_total(m.user_id, d) as total,
             public.day_done(m.user_id, d) as done,
             case when (m.share->>'checklist')::boolean then
               (select json_agg(json_build_object('t', h->>'text', 'g', h->>'group', 'ok', (dd.data->>(h->>'id')) = 'true'))
                  from jsonb_array_elements(coalesce(pr.plan->'habits','[]'::jsonb)) h where public.hab_on(h, d)) end as checklist,
             case when (m.share->>'journal')::boolean then public.shared_note(m.user_id, d) end as journal,
             case when (m.share->>'gym')::boolean then coalesce((dd.data->>'gym')::boolean, false) end as gym,
             case when (m.share->>'water')::boolean then coalesce((dd.data->>'water')::int, 0) end as water,
             case when (m.share->>'food')::boolean then
               (select coalesce(sum((e->>'cal')::numeric), 0)::int from jsonb_array_elements(coalesce(dd.data->'log','[]'::jsonb)) e) end as cal,
             case when (m.share->>'week')::boolean then
               (select json_agg(public.day_done(m.user_id, g::date) order by g) from generate_series(d - 6, d, interval '1 day') g) end as week,
             (select count(*)::int from public.pacts p, generate_series(p.starts, least(p.ends, d), interval '1 day') g
                where p.circle_id = cid and not p.ended
                  and public.day_ok(m.user_id, g::date)) as kept
      from public.circle_members m
      left join public.social_profiles sp on sp.id = m.user_id
      left join public.profiles pr on pr.id = m.user_id
      left join public.members mb on mb.id = m.user_id
      left join public.days dd on dd.user_id = m.user_id and dd.day = d
      where m.circle_id = cid) x)
  ) into out;
  return out;
end $$;
create or replace function public.my_circles(d date) returns json
language sql security definer stable set search_path = public as $$
  select coalesce(json_agg(json_build_object(
    'id', c.id, 'name', c.name, 'code', c.code, 'mine', c.owner = auth.uid(),
    'count', (select count(*) from public.circle_members x where x.circle_id = c.id),
    'locked', (select count(*) from public.circle_members x
                 left join public.profiles pr on pr.id = x.user_id
                where x.circle_id = c.id
                  and public.day_ok(x.user_id, d)),
    'faces', (select json_agg(json_build_object('name', coalesce(sp.display_name, sp.username, 'M'), 'username', sp.username, 'avatar', sp.avatar_path))
                from (select * from public.circle_members x where x.circle_id = c.id order by x.joined_at limit 5) x
                left join public.social_profiles sp on sp.id = x.user_id),
    'pact', (select json_build_object('title', p.title, 'starts', p.starts, 'ends', p.ends) from public.pacts p
               where p.circle_id = c.id and not p.ended order by p.created_at desc limit 1)
  ) order by cm.joined_at), '[]'::json)
  from public.circle_members cm join public.circles c on c.id = cm.circle_id
  where cm.user_id = auth.uid();
$$;
select 'v5.5 ok' as status;
