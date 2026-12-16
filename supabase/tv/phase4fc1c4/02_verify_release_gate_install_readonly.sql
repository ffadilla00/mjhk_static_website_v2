-- C1C.4 INSTALL VERIFICATION: read-only SQL. Works from SQL Editor without an admin JWT.
SELECT pg_catalog.jsonb_pretty(pg_catalog.jsonb_build_object(
 'phase','4F-C1C.4','read_only',true,
 'gate_rpc_installed',pg_catalog.to_regprocedure('public.tv_admin_bridge_pilot_release_gate()') IS NOT NULL,
 'activate_rpc_installed',pg_catalog.to_regprocedure('public.tv_admin_bridge_pilot_activate_finance(uuid,text)') IS NOT NULL,
 'cancel_rpc_installed',pg_catalog.to_regprocedure('public.tv_admin_bridge_pilot_cancel_activation(uuid,text)') IS NOT NULL,
 'activate_security_definer',COALESCE((SELECT prosecdef FROM pg_catalog.pg_proc WHERE oid=pg_catalog.to_regprocedure('public.tv_admin_bridge_pilot_activate_finance(uuid,text)')),false),
 'gate_admin_guard',COALESCE(pg_catalog.pg_get_functiondef(pg_catalog.to_regprocedure('public.tv_admin_bridge_pilot_release_gate()')) LIKE '%is_mjhk_admin%',false),
 'activate_admin_guard',COALESCE(pg_catalog.pg_get_functiondef(pg_catalog.to_regprocedure('public.tv_admin_bridge_pilot_activate_finance(uuid,text)')) LIKE '%is_mjhk_admin%',false),
 'authenticated_execute',has_function_privilege('authenticated','public.tv_admin_bridge_pilot_activate_finance(uuid,text)','EXECUTE'),
 'anon_execute',has_function_privilege('anon','public.tv_admin_bridge_pilot_activate_finance(uuid,text)','EXECUTE'),
 'publisher_typed',COALESCE(pg_catalog.pg_get_functiondef(pg_catalog.to_regprocedure('public.tv_admin_publish_pilot_config(text,text,boolean,jsonb)')) LIKE '%pilot_playlist_contract%',false),
 'activated_finance_items',(SELECT count(*) FROM public.tv_playlist_items pi JOIN public.tv_content c ON c.id=pi.content_id WHERE c.source_type='finance' AND pi.active),
 'pilot',(SELECT pg_catalog.jsonb_build_object('desired',d.desired_revision_id,'applied',d.applied_revision_id) FROM public.tv_devices d WHERE d.device_code='MJHK-6A1CCCFD7F842D6F'),
 'tv_masjid',(SELECT pg_catalog.jsonb_build_object('desired',d.desired_revision_id,'applied',d.applied_revision_id) FROM public.tv_devices d WHERE d.device_code='MJHK-634C6740AFF203D0'),
 'global_active_revision_id',(SELECT active_revision_id FROM public.tv_publication_state LIMIT 1)
)) AS phase4fc1c4_install_readonly;
