-- MJHK TV Phase 4F-A2. READ ONLY INSTALL VERIFICATION.
-- Run after installation; no mutations.
WITH
  f AS (
    SELECT p.proname, pg_get_functiondef(p.oid) AS body,
           p.prosecdef as security_definer
    FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
    WHERE n.nspname = 'public' AND p.proname IN
      ('tv_admin_pilot_preflight','tv_admin_publish_pilot_config')
  ),
  targets AS (
    SELECT name, device_code, enabled,
      (paired_at IS NOT NULL AND device_token_hash IS NOT NULL) AS paired,
      desired_revision_id, applied_revision_id
    FROM public.tv_devices
  ),
  current_status AS (
    SELECT status,count(*) AS n
    FROM public.tv_config_revisions GROUP BY status
  )
SELECT jsonb_pretty(jsonb_build_object(
  'phase','4F-A2',
  'mode','READ_ONLY_POST_INSTALL',
  'functions', coalesce((SELECT jsonb_agg(jsonb_build_object(
      'name',proname,
      'security_definer',security_definer,
      'admin_guard',position('is_mjhk_admin' IN body)>0,
      'has_pilot_target_guard',position('MJHK-6A1CCCFD7F842D6F' IN body)>0,
      'touches_global_active_pointer',position('UPDATE public.tv_publication_state' IN body)>0
    ) ORDER BY proname) FROM f),'[]'::jsonb),
  'revision_status',coalesce((SELECT jsonb_agg(jsonb_build_object(
      'status',status,'count',n) ORDER BY status) FROM current_status),'[]'::jsonb),
  'device_revision_pointers',coalesce((SELECT jsonb_agg(jsonb_build_object(
      'name',name,'code',device_code,'enabled',enabled,'paired',paired,
      'desired_set',desired_revision_id IS NOT NULL,
      'applied_set',applied_revision_id IS NOT NULL
    ) ORDER BY name) FROM targets),'[]'::jsonb),
  'active_revision_set',(SELECT active_revision_id IS NOT NULL
     FROM public.tv_publication_state WHERE id=1)
)) AS phase4fa2_install_audit;
