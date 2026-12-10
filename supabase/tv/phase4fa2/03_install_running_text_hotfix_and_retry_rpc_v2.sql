-- MJHK TV Phase 4F-A2 Hotfix V2
-- Fix snapshot running_text text_content->text and active->enabled.
-- Install-only migration: creates/replaces functions, no revision/device writes.
-- Keep revision 6 intact. One-time recovery is invoked separately from CMS.
-- Based on 01_install_pilot_guarded_rpc.sql V1, unchanged except the two
-- explicit field mappings and non-empty text validation in the pilot publisher.

BEGIN;

CREATE OR REPLACE FUNCTION public.tv_admin_publish_pilot_config(
  p_device_code text,
  p_confirmation text,
  p_allow_empty_playlist boolean DEFAULT false,
  p_change_summary jsonb DEFAULT '{}'::jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'extensions'
AS $pilot_publish$
DECLARE
  v_target public.tv_devices%ROWTYPE;
  v_preflight jsonb;
  v_snapshot jsonb;
  v_revision_id uuid;
  v_revision_number bigint;
  v_updated integer;
BEGIN
  IF NOT public.is_mjhk_admin() THEN
    RAISE EXCEPTION 'ADMIN_REQUIRED';
  END IF;
  IF p_device_code IS DISTINCT FROM 'MJHK-6A1CCCFD7F842D6F' THEN
    RAISE EXCEPTION 'PILOT_TARGET_NOT_ALLOWED';
  END IF;
  IF p_confirmation IS DISTINCT FROM 'PILOT MJHK E2E TV A' THEN
    RAISE EXCEPTION 'PILOT_CONFIRMATION_REQUIRED';
  END IF;
  IF jsonb_typeof(coalesce(p_change_summary, '{}'::jsonb)) <> 'object' THEN
    RAISE EXCEPTION 'CHANGE_SUMMARY_MUST_BE_OBJECT';
  END IF;

  -- One pilot publisher at a time. All writes below share a transaction.
  PERFORM pg_advisory_xact_lock(41462, 1);

  SELECT * INTO STRICT v_target
  FROM public.tv_devices
  WHERE device_code = p_device_code
  FOR UPDATE;

  v_preflight := public.tv_admin_pilot_preflight(p_device_code, p_allow_empty_playlist);
  IF NOT coalesce((v_preflight->>'ready')::boolean,false) THEN
    RAISE EXCEPTION 'PILOT_PREFLIGHT_BLOCKED: %', v_preflight->'errors';
  END IF;

  -- The locked presentation adapter expects nonempty string `text`, mapped
  -- from CMS `text_content`. Do not silently coerce invalid source records.
  IF EXISTS (
    SELECT 1 FROM public.tv_running_text rt
    WHERE rt.active = true
      AND (rt.text_content IS NULL OR btrim(rt.text_content) = '')
  ) THEN
    RAISE EXCEPTION 'PILOT_RUNNING_TEXT_EMPTY';
  END IF;

  -- Builder mirrors the deployed Phase 2B snapshot contract. It includes ONLY
  -- published content because the existing Gateway media route rejects drafts.
v_snapshot := jsonb_build_object(
    'schema_version',
      (select schema_version from public.tv_schema_meta where id = 1),

    'generated_at',
      now(),

    'system_settings',
      coalesce(
        (select to_jsonb(s) - 'created_at' - 'updated_at'
         from public.tv_system_settings s
         where s.id = 1),
        '{}'::jsonb
      ),

    'display_profiles',
      coalesce(
        (select jsonb_agg(to_jsonb(d) - 'created_at' - 'updated_at' order by d.name)
         from public.tv_display_profiles d),
        '[]'::jsonb
      ),

    'prayer_rules',
      coalesce(
        (select jsonb_agg(to_jsonb(p) - 'created_at' - 'updated_at'
                          order by case p.prayer_code
                            when 'subuh' then 1
                            when 'dzuhur' then 2
                            when 'ashar' then 3
                            when 'maghrib' then 4
                            when 'isya' then 5
                            when 'jumat' then 6
                            else 99 end)
         from public.tv_prayer_rules p
         where p.enabled = true),
        '[]'::jsonb
      ),

    'audio_rules',
      coalesce(
        (select jsonb_agg(to_jsonb(a) - 'updated_at' order by a.prayer_code)
         from public.tv_audio_rules a),
        '[]'::jsonb
      ),

    'state_definitions',
      coalesce(
        (select jsonb_agg(to_jsonb(st) - 'created_at' - 'updated_at'
                          order by st.priority_rank, st.state_code)
         from public.tv_state_definitions st
         where st.enabled = true),
        '[]'::jsonb
      ),

    'state_assets',
      coalesce(
        (select jsonb_agg(to_jsonb(sa) - 'updated_at' order by sa.state_code)
         from public.tv_state_assets sa
         where sa.enabled = true),
        '[]'::jsonb
      ),

    'content',
      coalesce(
        (select jsonb_agg(to_jsonb(c) - 'created_by' - 'created_at' - 'updated_at'
                          order by c.title)
         from public.tv_content c
         where c.status = 'published'),
        '[]'::jsonb
      ),

    'playlist_items',
      coalesce(
        (select jsonb_agg(to_jsonb(pi) - 'created_at' - 'updated_at'
                          order by pi.priority desc, pi.sort_order, pi.id)
         from public.tv_playlist_items pi
         where pi.active = true),
        '[]'::jsonb
      ),

    'playlist_item_devices',
      coalesce(
        (select jsonb_agg(to_jsonb(pid)
                          order by pid.playlist_item_id, pid.device_id)
         from public.tv_playlist_item_devices pid),
        '[]'::jsonb
      ),

    'running_text',
      coalesce(
        (select jsonb_agg(
                  (
                    to_jsonb(rt)
                      - 'created_at' - 'updated_at'
                      - 'text_content' - 'active'
                  ) || jsonb_build_object(
                    'text', rt.text_content,
                    'enabled', rt.active
                  )
                  order by rt.priority desc, rt.sort_order, rt.id)
         from public.tv_running_text rt
         where rt.active = true),
        '[]'::jsonb
      ),

    'running_text_devices',
      coalesce(
        (select jsonb_agg(to_jsonb(rtd)
                          order by rtd.running_text_id, rtd.device_id)
         from public.tv_running_text_devices rtd),
        '[]'::jsonb
      )
  );

  -- Snapshot always stays a DRAFT for this isolated pilot.
  -- Never supersede the published revision, and never update active_revision_id.
  INSERT INTO public.tv_config_revisions(
    status, snapshot, change_summary, created_by
  ) VALUES (
    'draft',
    v_snapshot,
    coalesce(p_change_summary, '{}'::jsonb) || jsonb_build_object(
      'mode', 'pilot',
      'phase', '4F-A2',
      'device_code', v_target.device_code,
      'is_global_publication', false
    ),
    auth.uid()
  )
  RETURNING id, revision_number INTO v_revision_id, v_revision_number;

  UPDATE public.tv_devices
  SET desired_revision_id = v_revision_id
  WHERE id = v_target.id
    AND device_code = 'MJHK-6A1CCCFD7F842D6F'
    AND enabled = true
    AND device_token_hash IS NOT NULL
    AND paired_at IS NOT NULL;
  GET DIAGNOSTICS v_updated = ROW_COUNT;
  IF v_updated <> 1 THEN
    RAISE EXCEPTION 'PILOT_ASSIGNMENT_FAILED';
  END IF;

  RETURN jsonb_build_object(
    'phase', '4F-A2',
    'pilot', true,
    'revision_id', v_revision_id,
    'revision_number', v_revision_number,
    'revision_status', 'draft',
    'target_device_code', v_target.device_code,
    'devices_targeted', v_updated,
    'global_active_revision_unchanged', true
  );
END;
$pilot_publish$;

-- One-time atomic replacement of the FAILED, pending revision 6.
-- Installs only. Invocation must originate from authenticated MJHK CMS admin.
-- It never changes the global active revision or any other device.
CREATE OR REPLACE FUNCTION public.tv_admin_retry_failed_pilot_revision6(
  p_device_code text,
  p_expected_revision_id uuid,
  p_confirmation text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'extensions'
AS $retry_pilot_6$
DECLARE
  v_target public.tv_devices%ROWTYPE;
  v_old public.tv_config_revisions%ROWTYPE;
  v_result jsonb;
  v_updated integer;
BEGIN
  IF NOT public.is_mjhk_admin() THEN
    RAISE EXCEPTION 'ADMIN_REQUIRED';
  END IF;
  IF p_device_code IS DISTINCT FROM 'MJHK-6A1CCCFD7F842D6F' THEN
    RAISE EXCEPTION 'PILOT_TARGET_NOT_ALLOWED';
  END IF;
  IF p_expected_revision_id IS DISTINCT FROM '3009bb30-31c9-442e-9793-9e97ac091759'::uuid THEN
    RAISE EXCEPTION 'EXPECTED_REVISION_MISMATCH';
  END IF;
  IF p_confirmation IS DISTINCT FROM 'REPLACE FAILED PILOT REVISION 6' THEN
    RAISE EXCEPTION 'EXPLICIT_CONFIRMATION_REQUIRED';
  END IF;

  PERFORM pg_advisory_xact_lock(41462, 1);

  SELECT * INTO STRICT v_target
  FROM public.tv_devices
  WHERE device_code = 'MJHK-6A1CCCFD7F842D6F'
  FOR UPDATE;

  IF v_target.name IS DISTINCT FROM 'MJHK E2E TV A'
     OR v_target.enabled IS DISTINCT FROM true
     OR v_target.paired_at IS NULL
     OR v_target.device_token_hash IS NULL THEN
    RAISE EXCEPTION 'PILOT_DEVICE_NOT_ELIGIBLE';
  END IF;
  IF v_target.desired_revision_id IS DISTINCT FROM p_expected_revision_id THEN
    RAISE EXCEPTION 'PILOT_DESIRED_REVISION_CHANGED';
  END IF;
  IF v_target.applied_revision_id IS NOT NULL THEN
    RAISE EXCEPTION 'PILOT_ALREADY_HAS_APPLIED_REVISION';
  END IF;

  SELECT * INTO STRICT v_old
  FROM public.tv_config_revisions
  WHERE id = p_expected_revision_id;

  IF v_old.status IS DISTINCT FROM 'draft'
     OR v_old.revision_number <> 6
     OR v_old.change_summary->>'mode' IS DISTINCT FROM 'pilot'
     OR v_old.change_summary->>'device_code' IS DISTINCT FROM p_device_code THEN
    RAISE EXCEPTION 'EXPECTED_FAILED_PILOT_REVISION_NOT_FOUND';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.tv_publication_state
    WHERE active_revision_id IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'GLOBAL_PUBLICATION_ALREADY_ACTIVE';
  END IF;

  -- The null assignment is transaction-local until COMMIT, and this call
  -- creates and assigns the replacement within the SAME transaction.
  -- If any step fails, PostgreSQL rolls back BOTH the null assignment and
  -- the attempted new revision automatically.
  UPDATE public.tv_devices
  SET desired_revision_id = NULL
  WHERE id = v_target.id
    AND device_code = p_device_code
    AND desired_revision_id = p_expected_revision_id
    AND applied_revision_id IS NULL;
  GET DIAGNOSTICS v_updated = ROW_COUNT;
  IF v_updated <> 1 THEN
    RAISE EXCEPTION 'FAILED_REVISION_RELEASE_NOT_APPLIED';
  END IF;

  v_result := public.tv_admin_publish_pilot_config(
    p_device_code,
    'PILOT MJHK E2E TV A',
    true,
    jsonb_build_object(
      'description', 'Phase 4F-A2 retry with canonical running_text fields',
      'replaces_failed_revision_id', p_expected_revision_id::text,
      'reason', 'snapshot_contract_mismatch'
    )
  );

  IF (v_result->>'devices_targeted')::integer IS DISTINCT FROM 1 THEN
    RAISE EXCEPTION 'REPLACEMENT_NOT_SINGLE_TARGET';
  END IF;

  RETURN v_result || jsonb_build_object(
    'replaced_failed_revision_id', p_expected_revision_id,
    'retry_mode', 'ATOMIC_ONE_TIME_REPLACEMENT',
    'other_devices_unchanged', true,
    'global_publication_state_unchanged', true
  );
END;
$retry_pilot_6$;

REVOKE ALL ON FUNCTION public.tv_admin_retry_failed_pilot_revision6(text, uuid, text)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.tv_admin_retry_failed_pilot_revision6(text, uuid, text)
  TO authenticated;

COMMIT;
