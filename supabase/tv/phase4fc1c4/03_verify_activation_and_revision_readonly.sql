-- C1C.4 live activation/post-publish state. READ ONLY: safe to repeat.
WITH pilot AS (
 SELECT * FROM public.tv_devices WHERE device_code='MJHK-6A1CCCFD7F842D6F'
), masjid AS (
 SELECT * FROM public.tv_devices WHERE device_code='MJHK-634C6740AFF203D0'
), bridge AS (
 SELECT c.id,c.source_id,c.status,c.storage_bucket,c.storage_path,c.metadata,
        pi.id AS playlist_id,pi.active,pi.device_scope,pi.sort_order,pi.duration_seconds,
        (SELECT count(*) FROM public.tv_playlist_item_devices rel WHERE rel.playlist_item_id=pi.id) AS all_links,
        (SELECT count(*) FROM public.tv_playlist_item_devices rel WHERE rel.playlist_item_id=pi.id AND rel.device_id=(SELECT id FROM pilot)) AS pilot_links
 FROM public.tv_content c JOIN public.tv_playlist_items pi ON pi.content_id=c.id
 WHERE c.source_type='finance' AND c.metadata #>> '{website_bridge,schema}'='1'
), rev AS (
 SELECT id,revision_number,status,snapshot FROM public.tv_config_revisions WHERE id=(SELECT desired_revision_id FROM pilot)
)
SELECT pg_catalog.jsonb_pretty(pg_catalog.jsonb_build_object(
 'phase','4F-C1C.4','read_only',true,
 'pilot',(SELECT pg_catalog.jsonb_build_object('name',name,'desired',desired_revision_id,'applied',applied_revision_id,
         'network_status',network_status) FROM pilot),
 'pilot_desired_revision_number',(SELECT revision_number FROM rev),
 'pilot_snapshot_contract',(SELECT snapshot->>'pilot_playlist_contract' FROM rev),
 'pilot_snapshot_playlist_count',(SELECT CASE WHEN jsonb_typeof(snapshot->'playlist_items')='array'
              THEN jsonb_array_length(snapshot->'playlist_items') ELSE 0 END FROM rev),
 'tv_masjid',(SELECT pg_catalog.jsonb_build_object('desired',desired_revision_id,'applied',applied_revision_id) FROM masjid),
 'global_active_revision_id',(SELECT active_revision_id FROM public.tv_publication_state LIMIT 1),
 'finance_bridge_items',(SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'source_id',source_id,'content_status',status,'approved',(metadata #>> '{website_bridge,decision}')='approved',
    'active',active,'device_scope',device_scope,'pilot_links',pilot_links,'all_links',all_links,
    'duration_seconds',duration_seconds,'sort_order',sort_order,
    'private_object_exists',EXISTS(SELECT 1 FROM storage.objects o WHERE o.bucket_id=bridge.storage_bucket AND o.name=bridge.storage_path)
  ) ORDER BY sort_order),'[]'::jsonb) FROM bridge),
 'other_device_finance_links',(SELECT count(*) FROM bridge b JOIN public.tv_playlist_item_devices rel ON rel.playlist_item_id=b.playlist_id
       WHERE rel.device_id IS DISTINCT FROM (SELECT id FROM pilot)),
 'last_pilot_sync_commands',(SELECT COALESCE(jsonb_agg(jsonb_build_object('id',id,'status',status,'created_at',created_at)
     ORDER BY created_at DESC),'[]'::jsonb) FROM (
         SELECT id,status,created_at FROM public.tv_device_commands WHERE device_id=(SELECT id FROM pilot)
           AND command_type='sync_now' ORDER BY created_at DESC LIMIT 3
     ) x)
)) AS phase4fc1c4_operational_readonly;
