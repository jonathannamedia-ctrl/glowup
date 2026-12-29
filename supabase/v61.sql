-- v6.1: a day counts at 60% of the checklist (was 80%). Same number as PASS in app.js and pass() in functions/push.
create or replace function public.day_ok(uid uuid, d date) returns boolean language sql security definer stable set search_path = public as $$
  select public.day_done(uid, d) >= greatest(1, ceil(public.day_total(uid, d) * 0.6)) $$;
revoke execute on function public.day_ok(uuid, date) from public, anon, authenticated;
