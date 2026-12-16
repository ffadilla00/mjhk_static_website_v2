-- MJHK TV C1C.4 operational status verifier (read only).
-- SQL Editor cannot call admin-authenticated RPC directly (auth.uid() is NULL).
-- Use this to verify function install and unchanged device pointers.
SELECT pg_catalog.jsonb_pretty(pg_catalog.jsonb_build_object(
  'phase','4F-C1C.4-OPERATIONAL',
  'read_only',true,
  'rpc_installed',pg_catalog.to_regprocedure('public.tv_admin_bridge_pilot_publication_status()') IS NOT NULL,
  'rpc_security_definer',(SELECT p.prosecdef FROM pg_catalog.pg_proc p
     WHERE p.oid=pg_catalog.to_regprocedure('public.tv_admin_bridge_pilot_publication_status()')),
  'authenticated_can_execute', pg_catalog.has_function_privilege(
     'authenticated','public.tv_admin_bridge_pilot_publication_status()','EXECUTE'),
  'anon_cannot_execute', NOT pg_catalog.has_function_privilege(
     'anon','public.tv_admin_bridge_pilot_publication_status()','EXECUTE'),
  'pilot',(SELECT pg_catalog.jsonb_build_object(
     'name',d.name,
     'desired_revision_id',d.desired_revision_id,
     'applied_revision_id',d.applied_revision_id,
     'pointers_synced',d.desired_revision_id IS NOT NULL
       AND d.desired_revision_id=d.applied_revision_id,
     'revision_number',(SELECT r.revision_number FROM public.tv_config_revisions r
                          WHERE r.id=d.desired_revision_id),
     'snapshot_playlist_count',(SELECT pg_catalog.jsonb_array_length(
       CASE WHEN pg_catalog.jsonb_typeof(r.snapshot->'playlist_items')='array'
         THEN r.snapshot->'playlist_items' ELSE '[]'::jsonb END)
       FROM public.tv_config_revisions r WHERE r.id=d.desired_revision_id))
     FROM public.tv_devices d WHERE d.device_code='MJHK-6A1CCCFD7F842D6F'),
  'tv_masjid',(SELECT pg_catalog.jsonb_build_object(
    'name',d.name,'desired',d.desired_revision_id,'applied',d.applied_revision_id)
     FROM public.tv_devices d WHERE d.device_code='MJHK-634C6740AFF203D0'),
  'global_active_revision_id',(SELECT active_revision_id FROM public.tv_publication_state LIMIT 1)
)) AS phase4fc1c4_operational_install_readonly;
