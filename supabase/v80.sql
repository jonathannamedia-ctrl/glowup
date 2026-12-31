-- v8.0 the iPhone app: phones that report in the background, and Apple notifications
-- phone_keys: one secret per phone, only its fingerprint is kept. All it can do is move its owner's own dot on the map.
create table if not exists public.phone_keys (
  h text primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  at timestamptz not null default now()
);
alter table public.phone_keys enable row level security;
revoke all on public.phone_keys from public, anon, authenticated;
grant all on public.phone_keys to service_role;
create index if not exists phone_keys_user on public.phone_keys(user_id);
alter table public.live_loc add column if not exists still boolean not null default false;

create or replace function public.phone_key() returns text language plpgsql security definer set search_path = public, extensions as $$
declare u uuid := auth.uid(); k text; begin
  if u is null then raise exception 'Sign in first.'; end if;
  k := encode(extensions.gen_random_bytes(32), 'hex');
  insert into public.phone_keys (h, user_id) values (encode(sha256(convert_to(k, 'UTF8')), 'hex'), u);
  delete from public.phone_keys where user_id = u and h not in (select h from public.phone_keys where user_id = u order by at desc limit 5);
  return k; end $$;

-- this phone's address at Apple. A phone belongs to whoever signed in on it last
create or replace function public.phone_push(tok text, z text default null) returns void language plpgsql security definer set search_path = public as $$
declare u uuid := auth.uid(); begin
  if u is null then raise exception 'Sign in first.'; end if;
  if tok !~ '^[0-9A-Fa-f]{40,200}$' then raise exception 'That is not a phone.'; end if;
  insert into public.push_subs (endpoint, user_id, p256dh, auth, tz) values ('apns:' || lower(tok), u, '', '', left(z, 60))
  on conflict (endpoint) do update set user_id = excluded.user_id, tz = excluded.tz, open_until = null;
  insert into public.push_prefs (user_id) values (u) on conflict (user_id) do nothing; end $$;

create or replace function public.phone_off(k text, tok text) returns void language sql security definer set search_path = public as $$
  delete from public.phone_keys where user_id = auth.uid() and h = encode(sha256(convert_to(coalesce(k, ''), 'UTF8')), 'hex');
  delete from public.push_subs where user_id = auth.uid() and endpoint = 'apns:' || lower(coalesce(tok, '')) $$;

-- the phone itself calls this with the app closed. The key says who, live_put decides everything else
create or replace function public.live_ping(la double precision, lo double precision, ac int default 0, sp real default null, bt int default null, ch boolean default null, still boolean default false) returns json language plpgsql security definer set search_path = public as $$
declare k text := coalesce(current_setting('request.headers', true), '{}')::json ->> 'x-wk-key'; u uuid; r json; begin
  if k is null or length(k) <> 64 then return json_build_object('on', false); end if;
  select user_id into u from public.phone_keys where h = encode(sha256(convert_to(k, 'UTF8')), 'hex');
  if u is null then return json_build_object('on', false); end if;
  perform set_config('request.jwt.claims', json_build_object('sub', u, 'role', 'authenticated')::text, true), set_config('request.jwt.claim.sub', u::text, true);
  r := public.live_put(la, lo, ac, sp, bt, ch);
  update public.live_loc set still = coalesce(live_ping.still, false) where user_id = u;
  return json_build_object('on', coalesce((r ->> 'on')::boolean, false)); end $$;

-- same as before, plus: a phone that went quiet because it isn't moving still counts as there, for up to 8 hours
create or replace function public.live_now() returns json language sql stable security definer set search_path = public as $$
  select coalesce(json_agg(json_build_object('uid', l.user_id, 'lat', l.lat, 'lng', l.lng, 'acc', l.acc, 'speed', case when l.still then 0 else l.speed end, 'batt', l.batt, 'chg', l.chg, 'place', l.place, 'since', l.since, 'at', l.at, 'still', l.still and l.at > now() - interval '8 hours',
    'sos', public.live_sos(l) and auth.uid() = any(l.sos), 'circles', (select coalesce(json_agg(c), '[]'::json) from unnest(l.circles) c where public.in_circle(c))) order by l.at desc nulls last), '[]'::json)
  from public.live_loc l where auth.uid() is not null and (l.on_ or l.sos_at is not null) and public.live_sees(auth.uid(), l.user_id) and not public.mod_hidden(l.user_id) and (l.at is null or l.at > now() - interval '24 hours') $$;

revoke execute on function public.phone_key(), public.phone_push(text, text), public.phone_off(text, text), public.live_ping(double precision, double precision, int, real, int, boolean, boolean) from public, anon, authenticated;
grant execute on function public.phone_key(), public.phone_push(text, text), public.phone_off(text, text) to authenticated;
grant execute on function public.live_ping(double precision, double precision, int, real, int, boolean, boolean) to anon;
