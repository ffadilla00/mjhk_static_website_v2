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
SELECT e.state_code,e.content_id,c.status,
       (sa.enabled AND sa.content_id=e.content_id) AS asset_link_ok,
       EXISTS (SELECT 1 FROM storage.objects o
               WHERE o.bucket_id=c.storage_bucket
                 AND o.name=c.storage_path
                 AND o.metadata->>'mimetype'='image/png') AS storage_png_ok
FROM expected e
LEFT JOIN public.tv_state_assets sa ON sa.state_code=e.state_code
LEFT JOIN public.tv_content c ON c.id=e.content_id
ORDER BY e.state_code;

-- Separate safety indicators: no target revisions should be changed by activation.
SELECT 'global_active_present' AS check_name,
       EXISTS (SELECT 1 FROM public.tv_publication_state WHERE active_revision_id IS NOT NULL) AS result
UNION ALL
SELECT 'pilot_desired_present',
       EXISTS (SELECT 1 FROM public.tv_devices
               WHERE device_code='MJHK-6A1CCCFD7F842D6F' AND desired_revision_id IS NOT NULL)
UNION ALL
SELECT 'tv_masjid_desired_present',
       EXISTS (SELECT 1 FROM public.tv_devices
               WHERE name='TV MASJID' AND desired_revision_id IS NOT NULL);
