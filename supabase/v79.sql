-- v7.9: people see "contract", the code keeps saying pact
do $v$ declare f record; n int := 0; begin
  for f in select pg_get_functiondef(p.oid) d from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prokind = 'f' and (p.prosrc like '%can start a pact.%' or p.prosrc like '%can change the pact.%') loop
    execute replace(replace(f.d, 'can start a pact.', 'can start a contract.'), 'can change the pact.', 'can change the contract.'); n := n + 1; end loop;
  raise notice '% changed', n; end $v$;
