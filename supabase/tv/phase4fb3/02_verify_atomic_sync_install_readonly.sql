-- Phase 4F-B3 | READ-ONLY INSTALL VERIFIER.
-- Run after 01_install_atomic_pilot_sync_rpc.sql.
SELECT pg_catalog.jsonb_pretty(pg_catalog.jsonb_build_object(
  'phase','4F-B3',
  'read_only',TRUE,
  'rpc_installed',to_regprocedure('public.tv_admin_queue_pilot_sync_now(text,uuid)') IS NOT NULL,
  'guard_function_installed',to_regprocedure('public.tv_guard_active_sync_now_insert()') IS NOT NULL,
  'trigger_enabled',EXISTS (
    SELECT 1 FROM pg_catalog.pg_trigger tg
    JOIN pg_catalog.pg_class t ON t.oid = tg.tgrelid
    JOIN pg_catalog.pg_namespace n ON n.oid=t.relnamespace
    WHERE n.nspname='public' AND t.relname='tv_device_commands'
      AND tg.tgname='trg_tv_guard_active_sync_now_insert'
      AND tg.tgenabled='O' AND NOT tg.tgisinternal
  ),
  'admin_guard_present',COALESCE(
    pg_catalog.strpos(pg_catalog.pg_get_functiondef(to_regprocedure('public.tv_admin_queue_pilot_sync_now(text,uuid)')), 'is_mjhk_admin') > 0, FALSE),
  'target_lock_present',COALESCE(
    pg_catalog.strpos(pg_catalog.pg_get_functiondef(to_regprocedure('public.tv_admin_queue_pilot_sync_now(text,uuid)')), 'FOR UPDATE') > 0, FALSE),
  'queue_rpc_update_free',COALESCE(
    pg_catalog.strpos(pg_catalog.pg_get_functiondef(to_regprocedure('public.tv_admin_queue_pilot_sync_now(text,uuid)')), 'UPDATE public.tv_devices') = 0, FALSE),
  'only_authenticated_can_execute',
    has_function_privilege('authenticated','public.tv_admin_queue_pilot_sync_now(text,uuid)','EXECUTE')
    AND NOT has_function_privilege('anon','public.tv_admin_queue_pilot_sync_now(text,uuid)','EXECUTE'),
  'pilot',(
    SELECT pg_catalog.jsonb_build_object('name',d.name,'device_code',d.device_code,
      'enabled',d.enabled,'paired',d.paired_at IS NOT NULL,
      'desired_set',d.desired_revision_id IS NOT NULL,
      'in_sync',d.desired_revision_id = d.applied_revision_id)
    FROM public.tv_devices d
    WHERE d.device_code = 'MJHK-6A1CCCFD7F842D6F'
  ),
  'active_sync_now_count',(
    SELECT COUNT(*)
    FROM public.tv_device_commands c
    JOIN public.tv_devices d ON d.id=c.device_id
    WHERE d.device_code='MJHK-6A1CCCFD7F842D6F'
      AND c.command_type='sync_now'
      AND c.status IN ('pending','delivered')
      AND c.expires_at>pg_catalog.now()
  )
)) AS phase4fb3_install_report;
