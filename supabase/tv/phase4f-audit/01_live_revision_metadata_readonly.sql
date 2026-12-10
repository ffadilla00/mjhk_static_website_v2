-- Phase 4F-A live metadata V3. READ ONLY. Fix active_revision_id source.
-- Does not print device tokens, pairing codes, device identifiers, or snapshot contents.
-- Run this one query in Supabase SQL Editor. Copy the JSON result.
with
  revision_columns as (
    select coalesce(jsonb_agg(jsonb_build_object('name',column_name,'type',data_type)
           order by ordinal_position),'[]'::jsonb) val
    from information_schema.columns
    where table_schema='public' and table_name='tv_config_revisions'
  ),
  device_columns as (
    select coalesce(jsonb_agg(jsonb_build_object('name',column_name,'type',data_type)
           order by ordinal_position),'[]'::jsonb) val
    from information_schema.columns
    where table_schema='public' and table_name='tv_devices'
      and column_name in ('enabled','desired_revision_id','applied_revision_id','network_status')
  ),
  publish_functions as (
    select coalesce(jsonb_agg(jsonb_build_object(
        'signature',p.oid::regprocedure::text,
        'security_definer',p.prosecdef,
        'owner',pg_get_userbyid(p.proowner),
        'source_md5',md5(pg_get_functiondef(p.oid)),
        'is_mjhk_admin_guard_in_source',position('is_mjhk_admin' in pg_get_functiondef(p.oid))>0
      ) order by p.proname),'[]'::jsonb) val
    from pg_proc p
    join pg_namespace n on n.oid=p.pronamespace
    where n.nspname='public' and p.proname in
      ('tv_admin_publish_config','tv_device_get_revision','tv_device_ack_revision')
  ),
  revision_status as (
    select coalesce(jsonb_agg(jsonb_build_object('status',status,'count',n)),'[]'::jsonb) val
    from (select status,count(*) as n from public.tv_config_revisions group by status) q
  ),
  snapshot_keys as (
    select coalesce(jsonb_agg(jsonb_build_object('key',key,'revisions',n) order by key),'[]'::jsonb) val
    from (
      select s.key, count(*) as n
      from public.tv_config_revisions r
      cross join lateral jsonb_object_keys(
        case when jsonb_typeof(r.snapshot)='object' then r.snapshot else '{}'::jsonb end
      ) as s(key)
      group by s.key
    ) q
  ),
  device_pointers as (
    select jsonb_build_object(
      'devices_total',count(*),
      'enabled_devices',count(*) filter (where enabled is true),
      'desired_set',count(*) filter (where desired_revision_id is not null),
      'applied_set',count(*) filter (where applied_revision_id is not null),
      'desired_differs_from_applied',count(*) filter (
        where desired_revision_id is distinct from applied_revision_id
      )
    ) val
    from public.tv_devices
  ),
  publication_state_summary as (
    select jsonb_build_object(
      'source_table','public.tv_publication_state',
      'publication_state_rows',count(*),
      'active_revision_assigned',count(*) filter (
        where nullif(to_jsonb(ps)->>'active_revision_id','') is not null
      )
    ) val
    from public.tv_publication_state ps
  ),
  publication_state_columns as (
    select coalesce(jsonb_agg(jsonb_build_object('name',column_name,'type',data_type)
           order by ordinal_position),'[]'::jsonb) val
    from information_schema.columns
    where table_schema='public' and table_name='tv_publication_state'
  ),
  rls as (
    select coalesce(jsonb_agg(jsonb_build_object('table',c.relname,'rls',c.relrowsecurity)
      order by c.relname),'[]'::jsonb) val
    from pg_class c join pg_namespace n on n.oid=c.relnamespace
    where n.nspname='public'
      and c.relname in ('tv_config_revisions','tv_devices','tv_system_settings','tv_publication_state')
      and c.relkind in ('r','p')
  )
select jsonb_pretty(jsonb_build_object(
  'phase','4F-A',
  'revision_columns',(select val from revision_columns),
  'device_revision_columns',(select val from device_columns),
  'revision_functions',(select val from publish_functions),
  'revision_statuses',(select val from revision_status),
  'snapshot_top_level_keys',(select val from snapshot_keys),
  'device_pointers',(select val from device_pointers),
  'publication_state',(select val from publication_state_summary),
  'publication_state_columns',(select val from publication_state_columns),
  'table_rls',(select val from rls)
)) as phase4fa_metadata_report;
