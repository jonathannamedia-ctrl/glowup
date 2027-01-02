-- v7.8: the AI self-check only answers with a key that lives in this table. Read it from the SQL editor, never put it in the app or the repo
create table if not exists public.diag_key (k uuid primary key default gen_random_uuid());
alter table public.diag_key enable row level security;
revoke all on public.diag_key from public, anon, authenticated;
grant select on public.diag_key to service_role;
insert into public.diag_key (k) select gen_random_uuid() where not exists (select 1 from public.diag_key);
