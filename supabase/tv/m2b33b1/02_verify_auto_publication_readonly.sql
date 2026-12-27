-- Read-only installation verification; select the entire query.
WITH funcs(signature,expected_admin,expected_service) AS (VALUES
 ('public.tv_admin_auto_publication_status()',true,false),
 ('public.tv_admin_auto_publication_request(text)',true,false),
 ('public.tv_m2b33b_auto_prepare()',false,true),
 ('public.tv_m2b33b_auto_commit(bigint,uuid,text)',false,true),
 ('public.tv_m2b33b_auto_reject(bigint,uuid,text)',false,true),
 ('public.tv_m2b33b_preflight_internal(text,boolean)',false,false),
 ('public.tv_m2b33b_build_snapshot_internal()',false,false),
 ('public.tv_m2b33b_queue_sync_internal(text,uuid,uuid)',false,false),
 ('public.tv_m2b33b_fingerprint(jsonb)',false,false)
), checks AS (
 SELECT signature,to_regprocedure(signature) IS NOT NULL AS installed,
   NOT coalesce(has_function_privilege('anon',to_regprocedure(signature),'EXECUTE'),false) AS anon_denied,
   coalesce(has_function_privilege('authenticated',to_regprocedure(signature),'EXECUTE'),false)=expected_admin AS admin_grant_ok,
   coalesce(has_function_privilege('service_role',to_regprocedure(signature),'EXECUTE'),false)=expected_service AS service_grant_ok
 FROM funcs
)
SELECT jsonb_pretty(jsonb_build_object(
 'mode','READ_ONLY',
 'phase','M2-B3.3B.1',
 'queue',(SELECT to_jsonb(q)-'requested_by' FROM public.tv_auto_publication_pilot q WHERE id),
 'functions',(SELECT jsonb_agg(to_jsonb(c) ORDER BY signature) FROM checks c),
 'pending_guard_unchanged',md5(pg_get_functiondef('public.tv_admin_pilot_preflight(text,boolean)'::regprocedure))='8587070a4cd915a73b7875fd9b15fade',
 'publisher_unchanged',md5(pg_get_functiondef('public.tv_admin_publish_pilot_config(text,text,boolean,jsonb)'::regprocedure))='df4b854e0983a7162a49460717a8e4f9',
 'sync_guard_unchanged',md5(pg_get_functiondef('public.tv_guard_active_sync_now_insert()'::regprocedure))='72e8ad31bc5051cda1887fe7e73f9eff',
 'rls',(SELECT relrowsecurity FROM pg_class WHERE oid='public.tv_auto_publication_pilot'::regclass),
 'private_bucket',EXISTS(SELECT 1 FROM storage.buckets WHERE id='tv-content' AND public=false),
 'global_active_revision_count',(SELECT count(*) FROM public.tv_publication_state WHERE active_revision_id IS NOT NULL),
 'devices',(SELECT jsonb_agg(jsonb_build_object('name',d.name,'desired',d.desired_revision_id,
    'applied',d.applied_revision_id,'revision_number',r.revision_number,'synced',d.desired_revision_id IS NOT DISTINCT FROM d.applied_revision_id,
    'active_commands',(SELECT count(*) FROM public.tv_device_commands c WHERE c.device_id=d.id AND c.command_type='sync_now'
       AND c.status IN ('pending','delivered') AND c.expires_at>now())) ORDER BY d.name)
    FROM public.tv_devices d LEFT JOIN public.tv_config_revisions r ON r.id=d.desired_revision_id
    WHERE d.device_code IN ('MJHK-6A1CCCFD7F842D6F','MJHK-634C6740AFF203D0'))
)) AS mjhk_m2b33b1_verification;
