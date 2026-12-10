begin;
create extension if not exists pgtap with schema extensions;
select * from no_plan();

select is(
  (select count(*) from pg_class c
     join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind in ('r', 'p') and not c.relrowsecurity),
  0::bigint,
  'every table in public has row level security enabled'
);

select is(
  (select count(*) from information_schema.tables t
    where t.table_schema = 'public' and t.table_type = 'BASE TABLE'
      -- tenants itself, the operator's server-wide tables (0043), per-person names (0044) and the module catalogue (0047)
      and t.table_name not in ('tenants', 'ops_heartbeats', 'ops_alerts', 'member_profiles', 'modules')
      and not exists (
        select 1 from information_schema.columns c
         where c.table_schema = 'public' and c.table_name = t.table_name and c.column_name = 'tenant_id')),
  0::bigint,
  'every business table has a tenant_id column'
);

select is(
  (select count(*) from pg_policies where schemaname = 'public' and tablename = 'connection_secrets'),
  0::bigint,
  'connection_secrets has no policies'
);

select is(
  (select count(*) from information_schema.role_table_grants
    where table_schema = 'public' and grantee in ('anon', 'authenticated') and table_name = 'connection_secrets'),
  0::bigint,
  'connection_secrets has no grants for anon or authenticated'
);

select is(
  (select count(*) from information_schema.role_table_grants
    where table_schema = 'public' and grantee = 'anon'),
  0::bigint,
  'anon holds no table grants in public'
);

select * from finish();
rollback;
