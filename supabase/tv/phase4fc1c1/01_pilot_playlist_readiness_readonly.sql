-- MJHK TV Phase 4F-C1C.1
-- READ ONLY. Does not activate playlist, publish revision, or enqueue a command.
-- Run in Supabase SQL Editor. Output is one JSON object.
WITH pilot AS (
  SELECT id, name, desired_revision_id, applied_revision_id
  FROM public.tv_devices
  WHERE device_code = 'MJHK-6A1CCCFD7F842D6F'
), masjid AS (
  SELECT name, desired_revision_id, applied_revision_id
  FROM public.tv_devices
  WHERE device_code = 'MJHK-634C6740AFF203D0'
), bridge AS (
  SELECT c.id, c.source_type, c.source_id, c.status, c.storage_bucket,
         c.storage_path, c.metadata,
         p.id AS playlist_id, p.active, p.device_scope, p.sort_order, p.duration_seconds,
         (SELECT COUNT(*) FROM public.tv_playlist_item_devices x WHERE x.playlist_item_id = p.id) AS link_count,
         (SELECT COUNT(*) FROM public.tv_playlist_item_devices x WHERE x.playlist_item_id = p.id AND x.device_id=(SELECT id FROM pilot)) AS pilot_link_count
  FROM public.tv_content c
  JOIN public.tv_playlist_items p ON p.content_id = c.id
  WHERE c.source_type IN ('agenda','finance')
    AND c.metadata->'website_bridge'->>'schema' = '1'
), publisher AS (
  SELECT pg_catalog.pg_get_functiondef('public.tv_admin_publish_pilot_config(text,text,boolean,jsonb)'::regprocedure) AS def
), latest_revision AS (
  SELECT snapshot FROM public.tv_config_revisions
  WHERE id = (SELECT desired_revision_id FROM pilot)
), check_data AS (
  SELECT
    (SELECT COUNT(*) FROM bridge) AS bridge_count,
    (SELECT COUNT(*) FROM bridge WHERE metadata->'website_bridge'->>'decision' = 'approved') AS approved_count,
    (SELECT COUNT(*) FROM bridge WHERE active) AS active_count,
    (SELECT COUNT(*) FROM bridge WHERE status <> 'draft') AS non_draft_count,
    (SELECT COUNT(*) FROM bridge WHERE device_scope <> 'selected' OR link_count <> 1 OR pilot_link_count <> 1) AS unsafe_scope_count,
    (SELECT COUNT(*) FROM bridge WHERE storage_bucket <> 'tv-content' OR storage_path IS NULL) AS missing_private_storage_count,
    (SELECT COUNT(*) FROM bridge WHERE NOT EXISTS(SELECT 1 FROM storage.objects o WHERE o.bucket_id='tv-content' AND o.name=bridge.storage_path)) AS missing_media_object_count
)
SELECT pg_catalog.jsonb_pretty(pg_catalog.jsonb_build_object(
  'phase','4F-C1C.1','mode','READ_ONLY_CONTRACT_PREFLIGHT',
  'pilot', (SELECT to_jsonb(pilot) FROM pilot),
  'tv_masjid', (SELECT to_jsonb(masjid) FROM masjid),
  'global_active_revision_id', (SELECT active_revision_id FROM public.tv_publication_state LIMIT 1),
  'bridge_count',(SELECT bridge_count FROM check_data),
  'bridge_approved_count',(SELECT approved_count FROM check_data),
  'bridge_active_count',(SELECT active_count FROM check_data),
  'bridge_non_draft_count',(SELECT non_draft_count FROM check_data),
  'unsafe_scope_count',(SELECT unsafe_scope_count FROM check_data),
  'missing_private_storage_count',(SELECT missing_private_storage_count FROM check_data),
  'missing_media_object_count',(SELECT missing_media_object_count FROM check_data),
  'bridge_items', COALESCE((SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'source_type',b.source_type,'source_id',b.source_id,
    'decision',b.metadata->'website_bridge'->>'decision',
    'content_status',b.status,'playlist_active',b.active,
    'device_scope',b.device_scope,'pilot_links',b.pilot_link_count,
    'all_links',b.link_count,'sort_order',b.sort_order,
    'duration_seconds',b.duration_seconds
   ) ORDER BY b.sort_order,b.source_id) FROM bridge b),'[]'::jsonb),
  'publisher_raw_playlist_projection', (SELECT def LIKE '%to_jsonb(pi)%' FROM publisher),
  'publisher_has_playlist_scope_filter', (SELECT def LIKE '%device_scope%' FROM publisher),
  'current_revision_playlist_items', COALESCE((SELECT pg_catalog.jsonb_array_length(snapshot->'playlist_items') FROM latest_revision),0),
  'storage_tv_content_private', (SELECT NOT b.public FROM storage.buckets b WHERE b.id='tv-content'),
  'release_gate','DO_NOT_ACTIVATE: requires verified Gateway media URL and authenticated Player identity'
)) AS phase4fc1c1_readiness_readonly;
