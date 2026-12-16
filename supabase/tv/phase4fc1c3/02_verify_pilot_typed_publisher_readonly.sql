-- Phase 4F-C1C3: read-only state/contract gate. This does not publish.
SELECT pg_catalog.jsonb_pretty(pg_catalog.jsonb_build_object(
 'phase','4F-C1C3','read_only',true,
 'pilot_publisher_installed',pg_catalog.pg_get_functiondef('public.tv_admin_publish_pilot_config(text,text,boolean,jsonb)'::regprocedure) LIKE '%pilot_playlist_contract%',
 'pilot_publisher_private_descriptor',pg_catalog.pg_get_functiondef('public.tv_admin_publish_pilot_config(text,text,boolean,jsonb)'::regprocedure) LIKE '%media_content_id%',
 'active_bridge_playlist_count',(SELECT count(*) FROM public.tv_playlist_items p JOIN public.tv_content c ON c.id=p.content_id WHERE c.source_type IN ('agenda','finance') AND p.active),
 'staged_approved_count',(SELECT count(*) FROM public.tv_content c WHERE c.source_type IN ('agenda','finance') AND c.metadata #>> '{website_bridge,decision}'='approved'),
 'pilot',(SELECT jsonb_build_object('name',d.name,'desired',d.desired_revision_id,'applied',d.applied_revision_id) FROM public.tv_devices d WHERE d.device_code='MJHK-6A1CCCFD7F842D6F'),
 'tv_masjid',(SELECT jsonb_build_object('name',d.name,'desired',d.desired_revision_id,'applied',d.applied_revision_id) FROM public.tv_devices d WHERE d.name='TV MASJID'),
 'global_active_revision_id',(SELECT active_revision_id FROM public.tv_publication_state LIMIT 1)
)) AS phase4fc1c3_readonly;
