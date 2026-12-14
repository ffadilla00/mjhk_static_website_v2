-- MJHK TV Phase 4F-B3 | READ-ONLY POST-PUBLISH E2E CHECK
-- Run after a single controlled pilot publish from CMS.
SELECT pg_catalog.jsonb_pretty(pg_catalog.jsonb_build_object(
  'phase','4F-B3',
  'read_only',TRUE,
  'devices',(
    SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'name',d.name,
      'network_status',d.network_status,
      'desired_revision',desired.revision_number,
      'applied_revision',applied.revision_number,
      'synced',d.desired_revision_id IS NOT NULL AND d.desired_revision_id=d.applied_revision_id
    ) ORDER BY d.name)
    FROM public.tv_devices d
    LEFT JOIN public.tv_config_revisions desired ON desired.id=d.desired_revision_id
    LEFT JOIN public.tv_config_revisions applied ON applied.id=d.applied_revision_id
    WHERE d.device_code IN ('MJHK-6A1CCCFD7F842D6F','MJHK-634C6740AFF203D0')
  ),
  'global_active_revision',(
    SELECT ps.active_revision_id FROM public.tv_publication_state ps WHERE ps.id=1
  ),
  'recent_pilot_sync_now',(
    SELECT COALESCE(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'status',sub.status,'created_at',sub.created_at,'expires_at',sub.expires_at,
      'delivered_at',sub.delivered_at,'completed_at',sub.completed_at
    ) ORDER BY sub.created_at DESC),'[]'::jsonb)
    FROM (
      SELECT c.status,c.created_at,c.expires_at,c.delivered_at,c.completed_at
      FROM public.tv_device_commands c
      JOIN public.tv_devices d ON d.id=c.device_id
      WHERE d.device_code='MJHK-6A1CCCFD7F842D6F' AND c.command_type='sync_now'
      ORDER BY c.created_at DESC LIMIT 5
    ) sub
  )
)) AS phase4fb3_e2e_report;
