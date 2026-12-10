-- MJHK TV 4F-A2 V2: READ ONLY verify deployed functions and pointers
WITH routines AS (
  SELECT p.proname, pg_get_functiondef(p.oid) AS definition
  FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname='public' AND p.proname IN
    ('tv_admin_publish_pilot_config','tv_admin_retry_failed_pilot_revision6')
), checks AS (
  SELECT
    coalesce(bool_or(proname='tv_admin_publish_pilot_config'
      AND definition LIKE '%''text'', rt.text_content%'
      AND definition LIKE '%''enabled'', rt.active%'
      AND definition LIKE '%PILOT_RUNNING_TEXT_EMPTY%'),false) AS publisher_normalizes_running_text,
    coalesce(bool_or(proname='tv_admin_retry_failed_pilot_revision6'
      AND definition LIKE '%PILOT_DESIRED_REVISION_CHANGED%'
      AND definition LIKE '%REPLACE FAILED PILOT REVISION 6%'),false) AS guarded_retry_installed
  FROM routines
)
SELECT jsonb_pretty(jsonb_build_object(
  'publisher_normalizes_running_text', (SELECT publisher_normalizes_running_text FROM checks),
  'guarded_retry_installed', (SELECT guarded_retry_installed FROM checks),
  'global_active_revision_id', (SELECT active_revision_id FROM public.tv_publication_state WHERE id=1),
  'devices', (SELECT coalesce(jsonb_agg(jsonb_build_object(
    'name',d.name,'device_code',d.device_code,
    'desired_revision_id',d.desired_revision_id,
    'applied_revision_id',d.applied_revision_id
  ) ORDER BY d.name),'[]'::jsonb)
  FROM public.tv_devices d WHERE d.name IN ('MJHK E2E TV A','TV MASJID')),
  'v6', (SELECT jsonb_build_object('id',r.id,'revision_number',r.revision_number,
     'status',r.status,'pilot',r.change_summary->>'mode')
     FROM public.tv_config_revisions r
     WHERE r.id='3009bb30-31c9-442e-9793-9e97ac091759'::uuid)
)) AS phase4fa2_v2_install_check;
