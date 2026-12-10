-- MJHK TV Phase 4F-A2 / Content Activation V1
-- Dedicated Screen 9-image activation, separate from targeted pilot publish.
-- Based on preflight CSV, 9 draft image content IDs are linked to 9 active states.
-- Script intentionally does NOT call tv_admin_publish_pilot_config or change device revisions.
-- Important: published content becomes eligible for Gateway media access globally.
-- Re-verify image content approval before proceeding.
WITH expected(state_code, content_id) AS (
  VALUES
    ('ADHAN_PAUSE', '5f650647-3b15-48b6-af4d-a913498fa0e5'::uuid),
    ('FORBIDDEN_PRAYER', 'a0e44add-6c52-446a-8705-6d17f6deccff'::uuid),
    ('IMSAK', '91519cd1-27cb-4463-9f67-62e73cf5e373'::uuid),
    ('IQAMAH_PAUSE', 'fe7979c0-abd4-4b7c-9971-d410c6d323a8'::uuid),
    ('ISYRAQ', '4cb1e6ed-d074-4132-a0c5-3563b9fc789a'::uuid),
    ('JUMAT_ADHAN_KHUTBAH', '0cadabd5-f4cf-4be6-b88d-b4054111d45e'::uuid),
    ('SALAT', 'd09c726d-7cf8-4b82-a55f-477d1a145559'::uuid),
    ('SALAT_JUMAT', 'b0d8f147-7d96-4a41-b21f-d3e77316e84f'::uuid),
    ('SYURUQ_WAIT', '34d401ab-796c-446a-b97f-147799d2276e'::uuid)
)
SELECT
  e.state_code,
  e.content_id,
  sa.enabled AS state_asset_enabled,
  (sa.content_id = e.content_id) AS content_id_matches,
  c.status AS content_status,
  COALESCE(to_jsonb(c)->>'content_type',to_jsonb(c)->>'type') AS content_type,
  coalesce(o.id IS NOT NULL, false) AS storage_exists,
  o.metadata->>'mimetype' AS storage_mime,
  CASE
    WHEN sa.content_id IS DISTINCT FROM e.content_id THEN 'BLOCKER_ASSET_REFERENCE_CHANGED'
    WHEN sa.enabled IS DISTINCT FROM true THEN 'BLOCKER_ASSET_NOT_ENABLED'
    WHEN c.id IS NULL THEN 'BLOCKER_CONTENT_MISSING'
    WHEN c.status <> 'draft' THEN 'BLOCKER_NOT_DRAFT'
    WHEN COALESCE(to_jsonb(c)->>'content_type',to_jsonb(c)->>'type') <> 'image'
      THEN 'BLOCKER_NOT_IMAGE'
    WHEN o.id IS NULL THEN 'BLOCKER_STORAGE_MISSING'
    WHEN o.metadata->>'mimetype' <> 'image/png' THEN 'BLOCKER_MIME_NOT_PNG'
    ELSE 'READY_TO_ACTIVATE'
  END AS readiness
FROM expected e
LEFT JOIN public.tv_state_assets sa ON sa.state_code = e.state_code
LEFT JOIN public.tv_content c ON c.id = e.content_id
LEFT JOIN storage.objects o ON o.bucket_id = c.storage_bucket AND o.name = c.storage_path
ORDER BY e.state_code;
