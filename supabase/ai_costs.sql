-- What every AI call really cost. Only the founder can see totals.
create table if not exists public.ai_costs (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  user_id uuid references auth.users(id) on delete set null,
  kind text not null, model text not null,
  tin int not null default 0, tout int not null default 0,
  usd numeric(12,6) not null default 0, ms int not null default 0
);
create index if not exists ai_costs_at on public.ai_costs (at);
alter table public.ai_costs enable row level security;
revoke all on public.ai_costs from anon, authenticated;
grant select, insert on public.ai_costs to service_role;

create or replace function public.ai_today() returns numeric language sql stable security definer set search_path = public as $$
  select coalesce(sum(usd), 0) from public.ai_costs where at >= date_trunc('day', now()) $$;
revoke execute on function public.ai_today() from public, anon, authenticated;
grant execute on function public.ai_today() to service_role;

create or replace function public.ai_spend() returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_founder(auth.uid()) then raise exception 'Founder only'; end if;
  return jsonb_build_object(
    'today', (select coalesce(sum(usd), 0) from ai_costs where at >= date_trunc('day', now())),
    'month', (select coalesce(sum(usd), 0) from ai_costs where at >= date_trunc('month', now())),
    'total', (select coalesce(sum(usd), 0) from ai_costs),
    'users', (select count(distinct user_id) from ai_costs where at >= date_trunc('month', now())),
    'kinds', (select coalesce(jsonb_agg(k order by k.usd desc), '[]') from (
      select kind, count(*) as calls, sum(usd) as usd, avg(usd) as each, round(avg(ms)) as ms from ai_costs where at >= date_trunc('month', now()) group by kind) k));
end $$;
revoke execute on function public.ai_spend() from public, anon;
grant execute on function public.ai_spend() to authenticated;
