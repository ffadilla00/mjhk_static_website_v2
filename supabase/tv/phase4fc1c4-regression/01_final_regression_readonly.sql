-- MJHK TV Phase 4F-C1C.4 FINAL REGRESSION. READ ONLY.
-- Fixed pilot: MJHK E2E TV A; fixed two finance slides 24:p1 and 24:p2.
-- Execute in Supabase SQL Editor. No UPDATE, INSERT, DELETE, GRANT or RPC calls.
WITH
pilot AS (
  SELECT id, name, device_code, network_status, desired_revision_id, applied_revision_id,
         current_content_id
  FROM public.tv_devices WHERE device_code = 'MJHK-6A1CCCFD7F842D6F'
),
masjid AS (
  SELECT name, desired_revision_id, applied_revision_id
  FROM public.tv_devices WHERE device_code = 'MJHK-634C6740AFF203D0'
),
revision AS (
  SELECT id, revision_number, status, snapshot,
         CASE WHEN jsonb_typeof(snapshot->'playlist_items') = 'array'
              THEN snapshot->'playlist_items' ELSE '[]'::jsonb END AS playlist
  FROM public.tv_config_revisions
  WHERE id = (SELECT desired_revision_id FROM pilot)
),
bridge AS (
  SELECT c.id AS content_id, c.source_id, c.status AS content_status, c.metadata,
         c.storage_bucket, c.storage_path,
         pi.id AS playlist_id, pi.active, pi.device_scope, pi.sort_order, pi.duration_seconds,
         (SELECT count(*) FROM public.tv_playlist_item_devices rel
          WHERE rel.playlist_item_id = pi.id) AS all_links,
         (SELECT count(*) FROM public.tv_playlist_item_devices rel
          WHERE rel.playlist_item_id = pi.id AND rel.device_id = (SELECT id FROM pilot)) AS pilot_links,
         EXISTS (
           SELECT 1 FROM storage.objects o
           WHERE o.bucket_id = c.storage_bucket AND o.name = c.storage_path
         ) AS private_object_exists
  FROM public.tv_content c
  JOIN public.tv_playlist_items pi ON pi.content_id = c.id
  WHERE c.source_type = 'finance' AND c.source_id IN ('24:p1', '24:p2')
),
snapshot_items AS (
  SELECT it.item
  FROM revision r CROSS JOIN LATERAL jsonb_array_elements(r.playlist) AS it(item)
),
checks AS (
  SELECT
    (SELECT count(*) = 1 FROM pilot) AS pilot_exists,
    COALESCE((SELECT desired_revision_id IS NOT NULL AND desired_revision_id = applied_revision_id FROM pilot), false) AS pilot_synced,
    COALESCE((SELECT revision_number = 11 FROM revision), false) AS revision_11,
    COALESCE((SELECT snapshot->>'pilot_playlist_contract' = '4F-C1C3' FROM revision), false) AS typed_contract,
    COALESCE((SELECT jsonb_array_length(playlist) = 2 FROM revision), false) AS snapshot_two_items,
    (SELECT count(*) = 2 FROM snapshot_items) AS snapshot_items_two,
    (SELECT count(*) = 2 FROM bridge) AS two_bridge_items,
    (SELECT count(*) = 2 FROM bridge WHERE content_status = 'published'
       AND metadata #>> '{website_bridge,decision}' = 'approved' AND active = true) AS two_approved_active,
    (SELECT count(*) = 2 FROM bridge WHERE device_scope = 'selected'
       AND all_links = 1 AND pilot_links = 1) AS exclusive_pilot_links,
    (SELECT count(*) = 2 FROM bridge WHERE storage_bucket = 'tv-content'
       AND private_object_exists) AS private_images_exist,
    (SELECT count(*) = 2 FROM bridge WHERE
        (source_id = '24:p1' AND sort_order = 600 AND duration_seconds = 20)
        OR (source_id = '24:p2' AND sort_order = 602 AND duration_seconds = 15)) AS order_and_duration,
    (SELECT count(*) = 2 FROM bridge b WHERE EXISTS (
       SELECT 1 FROM snapshot_items s WHERE s.item->>'content_id' = b.content_id::text
       AND s.item->'payload'->>'media_content_id' = b.content_id::text
    )) AS snapshot_contains_correct_content_ids,
    (SELECT count(*) = 1 FROM masjid WHERE desired_revision_id IS NULL
       AND applied_revision_id IS NULL) AS tv_masjid_unchanged,
    (SELECT active_revision_id IS NULL FROM public.tv_publication_state LIMIT 1) AS global_active_null,
    (SELECT count(*) = 0 FROM bridge b
       JOIN public.tv_playlist_item_devices rel ON rel.playlist_item_id = b.playlist_id
       WHERE rel.device_id IS DISTINCT FROM (SELECT id FROM pilot)) AS other_device_links_zero
)
SELECT jsonb_pretty(jsonb_build_object(
  'phase', '4F-C1C.4 FINAL REGRESSION',
  'read_only', true,
  'pilot', (SELECT jsonb_build_object('name', name, 'network_status', network_status,
            'desired', desired_revision_id, 'applied', applied_revision_id,
            'current_content_id', current_content_id) FROM pilot),
  'revision', (SELECT jsonb_build_object('number', revision_number,
               'status', status, 'contract', snapshot->>'pilot_playlist_contract',
               'playlist_count', jsonb_array_length(playlist)) FROM revision),
  'finance_items', (SELECT COALESCE(jsonb_agg(jsonb_build_object(
          'source_id', source_id, 'content_id', content_id, 'playlist_id', playlist_id,
          'content_status', content_status, 'approved', metadata #>> '{website_bridge,decision}',
          'active', active, 'device_scope', device_scope, 'pilot_links', pilot_links,
          'all_links', all_links, 'order', sort_order, 'duration', duration_seconds,
          'media_exists', private_object_exists
        ) ORDER BY sort_order), '[]'::jsonb) FROM bridge),
  'checks', (SELECT to_jsonb(c) FROM checks c),
  'all_database_checks_pass', (SELECT bool_and(value = 'true'::jsonb)
         FROM checks c CROSS JOIN LATERAL jsonb_each(to_jsonb(c)) kv(key, value))
)) AS phase4fc1c4_final_regression_readonly;
