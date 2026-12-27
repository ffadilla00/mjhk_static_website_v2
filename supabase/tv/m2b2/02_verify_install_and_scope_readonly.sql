-- Run after SQL installation and again after the pilot publish. No writes.
SELECT jsonb_pretty(jsonb_build_object(
 'mode','READ_ONLY',
 'mixed_publisher_installed',strpos(pg_get_functiondef('public.tv_admin_publish_pilot_config(text,text,boolean,jsonb)'::regprocedure),'M2B2_MIXED_PUBLISHER')>0,
 'manual_rpc_installed',to_regprocedure('public.tv_admin_m2b2_manual_playlist(uuid,timestamptz,boolean,integer,text)') IS NOT NULL,
 'home_rpc_installed',to_regprocedure('public.tv_admin_m2b2_set_home(uuid,uuid,text,text,integer,text)') IS NOT NULL,
 'finance_gate_m2b2',strpos(pg_get_functiondef('public.tv_admin_bridge_pilot_release_gate()'::regprocedure),'M2B2 permits')>0,
 'global_active_revision_id',(SELECT active_revision_id FROM public.tv_publication_state LIMIT 1),
 'devices',(SELECT jsonb_agg(jsonb_build_object('name',d.name,'desired',d.desired_revision_id,'applied',d.applied_revision_id,
    'revision_number',r.revision_number,'mixed_contract',r.snapshot->>'mixed_playlist_contract',
    'playlist',COALESCE((SELECT jsonb_agg(jsonb_build_object('title',i->>'title','type',i->>'type','duration',i->'duration_seconds','ends',i->'ends_at'))
        FROM jsonb_array_elements(COALESCE(r.snapshot->'playlist_items','[]'::jsonb)) i),'[]'::jsonb)))
  FROM public.tv_devices d LEFT JOIN public.tv_config_revisions r ON r.id=d.applied_revision_id
  WHERE d.device_code IN ('MJHK-634C6740AFF203D0','MJHK-6A1CCCFD7F842D6F')),
 'home',(SELECT jsonb_build_object('configured',home_content_id IS NOT NULL,'duration',home_duration_seconds) FROM public.tv_display_profiles WHERE is_default),
 'private_bucket',EXISTS(SELECT 1 FROM storage.buckets WHERE id='tv-content' AND public=false)
)) AS mjhk_m2b2_verification;
