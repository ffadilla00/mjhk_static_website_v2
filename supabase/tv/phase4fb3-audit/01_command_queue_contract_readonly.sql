-- MJHK TV Phase 4F-B3 / READ ONLY / no writes, no enqueue, no publish.
-- Run the entire SQL in Supabase SQL Editor. Export the single result column as CSV.
WITH pilot AS (
  SELECT d.id, d.name, d.device_code, d.enabled, d.paired_at,
         d.network_status, d.desired_revision_id, d.applied_revision_id
    FROM public.tv_devices d
   WHERE d.device_code = 'MJHK-6A1CCCFD7F842D6F'
),
masjid AS (
  SELECT d.id, d.name, d.device_code, d.enabled, d.paired_at,
         d.network_status, d.desired_revision_id, d.applied_revision_id
    FROM public.tv_devices d
   WHERE d.name = 'TV MASJID'
),
columns AS (
  SELECT coalesce(jsonb_agg(jsonb_build_object(
         'name', column_name, 'type', data_type,
         'nullable', is_nullable, 'default', column_default
       ) ORDER BY ordinal_position),'[]'::jsonb) AS val
  FROM information_schema.columns
  WHERE table_schema='public' AND table_name='tv_device_commands'
),
indexes AS (
  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'indexname',indexname,'indexdef',indexdef) ORDER BY indexname),'[]'::jsonb) AS val
  FROM pg_indexes
  WHERE schemaname='public' AND tablename='tv_device_commands'
),
policies AS (
  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'policyname', policyname, 'roles', roles, 'cmd', cmd,
    'qual', qual, 'with_check', with_check
  ) ORDER BY policyname),'[]'::jsonb) AS val
  FROM pg_policies
  WHERE schemaname='public' AND tablename='tv_device_commands'
),
table_flags AS (
  SELECT jsonb_build_object(
    'present',c.oid IS NOT NULL,
    'row_security',coalesce(c.relrowsecurity,false),
    'force_row_security',coalesce(c.relforcerowsecurity,false)
  ) AS val
  FROM (SELECT to_regclass('public.tv_device_commands') AS oid) r
  LEFT JOIN pg_class c ON c.oid=r.oid
),
command_counts AS (
  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'target',name,'command_type',command_type,'status',status,
    'count',cnt
  ) ORDER BY name,command_type,status),'[]'::jsonb) AS val
  FROM (
    SELECT d.name,c.command_type,c.status,count(*) AS cnt
    FROM public.tv_device_commands c
    JOIN public.tv_devices d ON d.id=c.device_id
    WHERE d.device_code='MJHK-6A1CCCFD7F842D6F' OR d.name='TV MASJID'
    GROUP BY d.name,c.command_type,c.status
  ) grouped
),
pilot_active AS (
  SELECT count(*) AS active_sync_commands,
         min(c.expires_at) AS earliest_expiry,
         max(c.created_at) AS latest_created_at
  FROM public.tv_device_commands c
  JOIN pilot p ON p.id=c.device_id
  WHERE c.command_type='sync_now'
    AND c.status IN ('pending','delivered')
    AND c.expires_at>now()
),
recent AS (
  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'target',x.name,'type',x.command_type,'status',x.status,
    'created_at',x.created_at,'expires_at',x.expires_at,
    'delivered_at',x.delivered_at,'completed_at',x.completed_at
  ) ORDER BY x.created_at DESC),'[]'::jsonb) AS val
  FROM (
    SELECT d.name,c.command_type,c.status,c.created_at,c.expires_at,
           c.delivered_at,c.completed_at
    FROM public.tv_device_commands c
    JOIN public.tv_devices d ON d.id=c.device_id
    WHERE (d.device_code='MJHK-6A1CCCFD7F842D6F' OR d.name='TV MASJID')
      AND c.command_type IN ('sync_now','reload_player')
    ORDER BY c.created_at DESC
    LIMIT 12
  ) x
),
revs AS (
  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'name',d.name,'desired',dr.revision_number,'applied',ar.revision_number,
    'network',d.network_status,'enabled',d.enabled,'paired',d.paired_at IS NOT NULL
  ) ORDER BY d.name),'[]'::jsonb) AS val
  FROM public.tv_devices d
  LEFT JOIN public.tv_config_revisions dr ON dr.id=d.desired_revision_id
  LEFT JOIN public.tv_config_revisions ar ON ar.id=d.applied_revision_id
  WHERE d.device_code='MJHK-6A1CCCFD7F842D6F' OR d.name='TV MASJID'
)
SELECT jsonb_pretty(jsonb_build_object(
 'phase','4F-B3',
 'mode','READ_ONLY',
 'inspected_at',now(),
 'device_revision_status',(SELECT val FROM revs),
 'queue_columns',(SELECT val FROM columns),
 'queue_indexes',(SELECT val FROM indexes),
 'queue_rls',(SELECT val FROM table_flags),
 'queue_policies',(SELECT val FROM policies),
 'authenticated_has_insert_privilege',has_table_privilege('authenticated','public.tv_device_commands','INSERT'),
 'queue_command_counts',(SELECT val FROM command_counts),
 'pilot_active_sync_now',(SELECT to_jsonb(pilot_active) FROM pilot_active),
 'last_12_command_metadata',(SELECT val FROM recent),
 'notes',jsonb_build_array(
   'Read-only. No commands are created.',
   'Table insert privilege alone does not prove per-user authorization. Check RLS policy.',
   'Check default expiry and whether concurrent duplicate commands are prevented atomically.',
   'The publisher and remote command queue should not affect TV MASJID.',
   'Do not equate command DONE with revision ACK. Desired and applied must match.'
 )
)) AS phase4fb3_live_command_contract;
