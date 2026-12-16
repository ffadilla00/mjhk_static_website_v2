-- READ ONLY. Compare playlist row IDs with the valid tv_content content IDs.
-- The heartbeat current_content_id must reference tv_content.id, not tv_playlist_items.id.
SELECT conname, pg_get_constraintdef(oid) AS foreign_key_contract
FROM pg_constraint
WHERE conname='tv_devices_current_content_id_fkey';

WITH pilot AS (
  SELECT d.name, r.revision_number, r.snapshot
  FROM public.tv_devices d
  JOIN public.tv_config_revisions r ON r.id=d.desired_revision_id
  WHERE d.device_code='MJHK-6A1CCCFD7F842D6F'
)
SELECT
  p.name AS device_name, p.revision_number,
  item.value->>'id' AS playlist_item_id,
  item.value->>'content_id' AS snapshot_content_id,
  item.value->'payload'->>'media_content_id' AS payload_media_content_id,
  EXISTS (SELECT 1 FROM public.tv_content c WHERE c.id::text=item.value->>'id') AS playlist_id_is_content_fk,
  EXISTS (SELECT 1 FROM public.tv_content c WHERE c.id::text=item.value->>'content_id') AS content_id_is_content_fk
FROM pilot p
CROSS JOIN LATERAL jsonb_array_elements(COALESCE(p.snapshot->'playlist_items','[]'::jsonb)) item(value)
ORDER BY item.value->>'id';
