-- MJHK TV Phase 4F-A2 / Content Activation V1
-- Dedicated Screen 9-image activation, separate from targeted pilot publish.
-- Based on preflight CSV, 9 draft image content IDs are linked to 9 active states.
-- Script intentionally does NOT call tv_admin_publish_pilot_config or change device revisions.
-- Important: published content becomes eligible for Gateway media access globally.
-- Re-verify image content approval before proceeding.
-- BEFORE RUNNING: Review all 9 images in CMS to approve them for publication.
-- RUN 00_preview_content_activation_readonly.sql first: all 9 READY_TO_ACTIVATE.
-- This migration changes tv_content.status only for 9 pinned UUIDs.
-- It neither installs RPCs nor publishes revisions.
-- REQUIRED MANUAL ARMING: change v_confirm below to 'ACTIVATE_9_PILOT_IMAGES'.
-- Run entire file as a single SQL statement/transaction in Supabase SQL Editor.
BEGIN;
DO $activate$
DECLARE
  v_confirm text := 'NOT_ARMED';
  v_expected int := 9;
  v_matched int;
  v_ready int;
  v_distinct int;
  v_updated int;
  v_pilot_desired uuid;
BEGIN
  IF v_confirm <> 'ACTIVATE_9_PILOT_IMAGES' THEN
    RAISE EXCEPTION 'SAFETY_STOP: set explicit activation phrase after reviewing image content';
  END IF;

  -- Prevent changes during an active global publication.
  IF EXISTS (SELECT 1 FROM public.tv_publication_state WHERE active_revision_id IS NOT NULL) OR
     EXISTS (SELECT 1 FROM public.tv_config_revisions WHERE status = 'published') THEN
    RAISE EXCEPTION 'SAFETY_STOP: global publication already exists';
  END IF;
  SELECT desired_revision_id INTO v_pilot_desired
  FROM public.tv_devices
  WHERE device_code = 'MJHK-6A1CCCFD7F842D6F';
  IF NOT FOUND OR v_pilot_desired IS NOT NULL THEN
    RAISE EXCEPTION 'SAFETY_STOP: pilot device missing or already has desired revision';
  END IF;

  -- Lock referenced rows before checking and updating status.
  PERFORM 1 FROM public.tv_content
  WHERE id IN ('5f650647-3b15-48b6-af4d-a913498fa0e5'::uuid, 'a0e44add-6c52-446a-8705-6d17f6deccff'::uuid, '91519cd1-27cb-4463-9f67-62e73cf5e373'::uuid, 'fe7979c0-abd4-4b7c-9971-d410c6d323a8'::uuid, '4cb1e6ed-d074-4132-a0c5-3563b9fc789a'::uuid, '0cadabd5-f4cf-4be6-b88d-b4054111d45e'::uuid, 'd09c726d-7cf8-4b82-a55f-477d1a145559'::uuid, 'b0d8f147-7d96-4a41-b21f-d3e77316e84f'::uuid, '34d401ab-796c-446a-b97f-147799d2276e'::uuid)
  FOR UPDATE;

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
  ), valid AS (
    SELECT e.state_code, e.content_id,
      (sa.enabled = true AND sa.content_id = e.content_id
       AND c.status = 'draft'
       AND COALESCE(to_jsonb(c)->>'content_type',to_jsonb(c)->>'type') = 'image'
       AND EXISTS (
         SELECT 1 FROM storage.objects o
         WHERE o.bucket_id = c.storage_bucket
           AND o.name = c.storage_path
           AND o.metadata->>'mimetype' = 'image/png'
       )) AS ready
    FROM expected e
    LEFT JOIN public.tv_state_assets sa ON sa.state_code = e.state_code
    LEFT JOIN public.tv_content c ON c.id = e.content_id
  )
  SELECT count(*), count(*) FILTER (WHERE ready IS TRUE), count(DISTINCT content_id)
  INTO v_matched, v_ready, v_distinct
  FROM valid;

  IF v_matched <> v_expected OR v_ready <> v_expected OR v_distinct <> v_expected THEN
    RAISE EXCEPTION 'SAFETY_STOP: preflight mismatch matched=% ready=% distinct=%',v_matched,v_ready,v_distinct;
  END IF;

  UPDATE public.tv_content c
  SET status = 'published'
  WHERE c.status = 'draft'
    AND c.id IN ('5f650647-3b15-48b6-af4d-a913498fa0e5'::uuid, 'a0e44add-6c52-446a-8705-6d17f6deccff'::uuid, '91519cd1-27cb-4463-9f67-62e73cf5e373'::uuid, 'fe7979c0-abd4-4b7c-9971-d410c6d323a8'::uuid, '4cb1e6ed-d074-4132-a0c5-3563b9fc789a'::uuid, '0cadabd5-f4cf-4be6-b88d-b4054111d45e'::uuid, 'd09c726d-7cf8-4b82-a55f-477d1a145559'::uuid, 'b0d8f147-7d96-4a41-b21f-d3e77316e84f'::uuid, '34d401ab-796c-446a-b97f-147799d2276e'::uuid);
  GET DIAGNOSTICS v_updated = ROW_COUNT;
  IF v_updated <> v_expected THEN
    RAISE EXCEPTION 'SAFETY_STOP: changed % rows, expected %', v_updated,v_expected;
  END IF;
  RAISE NOTICE 'Activated % Dedicated Screen image content rows. No revision assigned.',v_updated;
END
$activate$;
COMMIT;
