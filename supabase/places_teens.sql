-- v3.1: Places is for 16+ (is_under13 keeps its old name but checks under 16). For under 18s the server enforces two things no toggle can change:
--   their exact pin is never shown, and only accepted friends in the circle see or get pinged about their places.
create or replace function public.is_under13(u uuid) returns boolean language sql security definer stable set search_path = public as $$
  select coalesce((select case when p.answers->>'age' ~ '^\d{1,3}$' then (p.answers->>'age')::int < 16 else false end from public.profiles p where p.id = u), false);
$$;
create or replace function public.places_guard() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if public.is_under13(new.user_id) then raise exception 'Places are for members 16 and up.'; end if;
  if public.is_minor(new.user_id) then new.show_pin := false; end if;
  if tg_op = 'INSERT' and (select count(*) from public.places where user_id = new.user_id) >= 10 then raise exception 'You can have up to 10 places.'; end if;
  return new;
end $$;
create or replace function public.place_ping(tok text, ev text, late boolean) returns json
language plpgsql security definer set search_path = public as $$
declare p record; l record; quiet boolean := coalesce(late, false); teen boolean;
begin
  if ev not in ('arrive','leave') then return null; end if;
  select * into p from public.places where token = tok for update;
  if not found then return null; end if;
  if public.is_under13(p.user_id) or exists (select 1 from public.loc_prefs where user_id = p.user_id and paused) then return json_build_object('name', p.name, 'quiet', true); end if;
  teen := public.is_minor(p.user_id);
  delete from public.place_events where user_id = p.user_id and at < now() - interval '7 days';
  if (select count(*) from public.place_events where user_id = p.user_id and at > now() - interval '1 day') >= 40 then return null; end if;
  select * into l from public.place_events where place_id = p.id order by at desc limit 1;
  if found then
    if l.kind = ev and l.at > now() - interval '18 hours' then return json_build_object('name', p.name, 'quiet', true); end if;
    if l.at > now() - interval '2 minutes' then quiet := true; end if;
  end if;
  insert into public.place_events (place_id, user_id, kind) values (p.id, p.user_id, ev);
  return json_build_object('uid', p.user_id, 'pid', p.id, 'name', p.name, 'quiet', quiet, 'to',
    (select coalesce(json_agg(distinct o.user_id), '[]'::json) from public.circle_members me join public.circle_members o on o.circle_id = me.circle_id
      where me.user_id = p.user_id and me.circle_id = any(p.circles) and o.user_id <> p.user_id and (not teen or public.are_friends(p.user_id, o.user_id))));
end $$;
create or replace function public.circle_extra(cid uuid) returns json
language plpgsql security definer stable set search_path = public as $$
begin
  if not public.in_circle(cid) then raise exception 'Not in this circle'; end if;
  return json_build_object(
    'signs', (select coalesce(json_agg(json_build_object('id', s.user_id, 'sig', s.sig, 'at', s.signed_at)), '[]'::json) from public.pact_signs s
       where s.pact_id = (select p.id from public.pacts p where p.circle_id = cid and not p.ended order by p.created_at desc limit 1)),
    'places', (select coalesce(json_agg(json_build_object('id', q.id, 'uid', q.user_id, 'name', q.name, 'kind', q.kind, 'at', q.at,
         'lat', case when q.pin then q.lat end, 'lng', case when q.pin then q.lng end, 'r', case when q.pin then q.radius end) order by q.at desc nulls last), '[]'::json)
       from (select p.*, e.kind, e.at, (p.user_id = auth.uid() or (p.show_pin and not public.is_minor(p.user_id))) as pin
         from public.places p join public.circle_members m on m.circle_id = cid and m.user_id = p.user_id
         left join lateral (select kind, at from public.place_events x where x.place_id = p.id and x.at > now() - interval '18 hours' order by x.at desc limit 1) e on true
         where cid = any(p.circles) and not public.is_under13(p.user_id)
           and (p.user_id = auth.uid() or not public.is_minor(p.user_id) or public.are_friends(auth.uid(), p.user_id))
           and not exists (select 1 from public.loc_prefs lp where lp.user_id = p.user_id and lp.paused)) q));
end $$;
revoke execute on function public.is_under13(uuid) from public, anon, authenticated;
grant execute on function public.is_under13(uuid) to service_role;
select 'teens ok' as status;
