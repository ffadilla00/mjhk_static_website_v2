-- MJHK TV Phase 4F-A2 / Content Activation V1
-- Dedicated Screen 9-image activation, separate from targeted pilot publish.
-- Based on preflight CSV, 9 draft image content IDs are linked to 9 active states.
-- Script intentionally does NOT call tv_admin_publish_pilot_config or change device revisions.
-- Important: published content becomes eligible for Gateway media access globally.
-- Re-verify image content approval before proceeding.
-- ROLLBACK ONLY BEFORE targeted pilot publish / revision assignment.
-- If a revision has already been assigned, do not roll back here: media delivery can break.
-- Requires manual arming. Only pinned 9 content IDs are affected.
BEGIN;
DO $rollback$
DECLARE
  v_confirm text := 'NOT_ARMED';
  v_count int;
  v_updated int;
BEGIN
  IF v_confirm <> 'ROLLBACK_9_IMAGES_BEFORE_PILOT' THEN
    RAISE EXCEPTION 'SAFETY_STOP: manual rollback confirmation missing';
  END IF;
  IF EXISTS (SELECT 1 FROM public.tv_publication_state WHERE active_revision_id IS NOT NULL) OR
     EXISTS (SELECT 1 FROM public.tv_config_revisions WHERE status = 'published') THEN
    RAISE EXCEPTION 'SAFETY_STOP: global published revision exists';
  END IF;
  IF EXISTS (SELECT 1 FROM public.tv_devices
             WHERE device_code='MJHK-6A1CCCFD7F842D6F'
               AND desired_revision_id IS NOT NULL) THEN
    RAISE EXCEPTION 'SAFETY_STOP: pilot revision already assigned. No automatic rollback.';
  END IF;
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
  SELECT count(*) INTO v_count FROM expected e
  JOIN public.tv_state_assets a ON a.state_code=e.state_code AND a.enabled=true AND a.content_id=e.content_id
  JOIN public.tv_content c ON c.id=e.content_id AND c.status='published';
  IF v_count <> 9 THEN
    RAISE EXCEPTION 'SAFETY_STOP: expected 9 exact published links, found %',v_count;
  END IF;
  UPDATE public.tv_content c SET status='draft'
  WHERE c.status='published'
    AND c.id IN ('5f650647-3b15-48b6-af4d-a913498fa0e5'::uuid, 'a0e44add-6c52-446a-8705-6d17f6deccff'::uuid, '91519cd1-27cb-4463-9f67-62e73cf5e373'::uuid, 'fe7979c0-abd4-4b7c-9971-d410c6d323a8'::uuid, '4cb1e6ed-d074-4132-a0c5-3563b9fc789a'::uuid, '0cadabd5-f4cf-4be6-b88d-b4054111d45e'::uuid, 'd09c726d-7cf8-4b82-a55f-477d1a145559'::uuid, 'b0d8f147-7d96-4a41-b21f-d3e77316e84f'::uuid, '34d401ab-796c-446a-b97f-147799d2276e'::uuid);
  GET DIAGNOSTICS v_updated=ROW_COUNT;
  IF v_updated <> 9 THEN
    RAISE EXCEPTION 'SAFETY_STOP: rollback changed % rows, expected 9',v_updated;
  END IF;
  RAISE NOTICE 'Rolled back % content rows to draft.',v_updated;
END
$rollback$;
COMMIT;
