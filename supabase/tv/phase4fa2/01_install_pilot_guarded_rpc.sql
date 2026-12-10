-- MJHK Phase 4F-A2 candidate migration. Review and run ONCE in Supabase SQL Editor.
-- INSTALL ONLY. Does NOT call the publisher or modify any revision/device row.
-- Historical production RPC is NOT modified.

BEGIN;

-- MJHK TV Phase 4F-A2: preview/readiness RPC (no data changes)
-- Hard-locked to the known MJHK E2E TV A simulator device.
CREATE OR REPLACE FUNCTION public.tv_admin_pilot_preflight(
  p_device_code text,
  p_allow_empty_playlist boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'extensions'
AS $pilot_preflight$
DECLARE
  v_target public.tv_devices%ROWTYPE;
  v_errors text[] := ARRAY[]::text[];
  v_warnings text[] := ARRAY[]::text[];
  v_prayer_count integer;
  v_prayer_enabled integer;
  v_default_profiles integer;
  v_missing_asset_content integer;
  v_unpublished_asset_content integer;
  v_unusable_asset_content integer;
  v_unpublished_playlist_content integer;
  v_unusable_playlist_content integer;
  v_active_playlist integer;
  v_maintenance_without_content integer;
  v_published_content integer;
BEGIN
  IF NOT public.is_mjhk_admin() THEN
    RAISE EXCEPTION 'ADMIN_REQUIRED';
  END IF;

  -- Intentional, narrow target lock. This RPC does not accept arbitrary TV devices.
  IF p_device_code IS DISTINCT FROM 'MJHK-6A1CCCFD7F842D6F' THEN
    RAISE EXCEPTION 'PILOT_TARGET_NOT_ALLOWED';
  END IF;

  SELECT * INTO v_target
  FROM public.tv_devices
  WHERE device_code = p_device_code;

  IF NOT FOUND THEN
    v_errors := array_append(v_errors, 'PILOT_DEVICE_NOT_FOUND');
  ELSIF NOT (v_target.enabled = true
          AND v_target.paired_at IS NOT NULL
          AND v_target.device_token_hash IS NOT NULL
          AND v_target.name = 'MJHK E2E TV A') THEN
    v_errors := array_append(v_errors, 'PILOT_DEVICE_NOT_ELIGIBLE');
  END IF;

  IF FOUND
     AND v_target.desired_revision_id IS DISTINCT FROM v_target.applied_revision_id
     AND v_target.desired_revision_id IS NOT NULL THEN
    v_errors := array_append(v_errors, 'PILOT_REVISION_STILL_PENDING');
  END IF;

  SELECT count(*), count(*) FILTER (WHERE enabled = true)
    INTO v_prayer_count, v_prayer_enabled
  FROM public.tv_prayer_rules;
  IF v_prayer_count <> 6 OR v_prayer_enabled <> 6 THEN
    v_errors := array_append(v_errors, 'PRAYER_RULES_MUST_BE_SIX_ENABLED');
  END IF;

  IF (SELECT count(*) FROM public.tv_system_settings WHERE id = 1) <> 1 THEN
    v_errors := array_append(v_errors, 'SYSTEM_SETTINGS_MISSING');
  END IF;
  IF (SELECT count(*) FROM public.tv_schema_meta
      WHERE id = 1 AND schema_version IS NOT NULL) <> 1 THEN
    v_errors := array_append(v_errors, 'SCHEMA_VERSION_MISSING');
  END IF;
  SELECT count(*) INTO v_default_profiles
  FROM public.tv_display_profiles WHERE is_default = true;
  IF v_default_profiles <> 1 THEN
    v_errors := array_append(v_errors, 'EXACTLY_ONE_DEFAULT_PROFILE_REQUIRED');
  END IF;

  SELECT
    count(*) FILTER (
      WHERE a.enabled = true AND
      (a.content_id IS NULL AND a.state_code <> 'MAINTENANCE'
       OR a.content_id IS NOT NULL AND c.id IS NULL)
    ),
    count(*) FILTER (
      WHERE a.enabled = true AND a.content_id IS NOT NULL
        AND c.id IS NOT NULL AND c.status IS DISTINCT FROM 'published'
    ),
    count(*) FILTER (
      WHERE a.enabled = true AND c.status = 'published'
        AND nullif(btrim(coalesce(c.storage_path,'')), '') IS NULL
        AND nullif(btrim(coalesce(c.body_text,'')), '') IS NULL
    ),
    count(*) FILTER (
      WHERE a.enabled = true AND a.state_code = 'MAINTENANCE'
        AND a.content_id IS NULL
    )
  INTO v_missing_asset_content,
       v_unpublished_asset_content,
       v_unusable_asset_content,
       v_maintenance_without_content
  FROM public.tv_state_assets a
  LEFT JOIN public.tv_content c ON c.id = a.content_id;

  IF v_missing_asset_content > 0 THEN
    v_errors := array_append(v_errors, 'STATE_ASSET_CONTENT_MISSING');
  END IF;
  IF v_unpublished_asset_content > 0 THEN
    v_errors := array_append(v_errors, 'STATE_ASSET_REFERENCES_UNPUBLISHED_CONTENT');
  END IF;
  IF v_unusable_asset_content > 0 THEN
    v_errors := array_append(v_errors, 'STATE_ASSET_CONTENT_HAS_NO_MEDIA_OR_TEXT');
  END IF;
  IF v_maintenance_without_content > 0 THEN
    v_warnings := array_append(v_warnings, 'MAINTENANCE_WITHOUT_CONTENT_ALLOWED_FOR_PILOT');
  END IF;

  SELECT
    count(*) FILTER (WHERE pi.active = true),
    count(*) FILTER (
      WHERE pi.active = true AND
        (c.id IS NULL OR c.status IS DISTINCT FROM 'published')
    ),
    count(*) FILTER (
      WHERE pi.active = true AND c.status = 'published'
        AND nullif(btrim(coalesce(c.storage_path,'')), '') IS NULL
        AND nullif(btrim(coalesce(c.body_text,'')), '') IS NULL
    )
  INTO v_active_playlist, v_unpublished_playlist_content, v_unusable_playlist_content
  FROM public.tv_playlist_items pi
  LEFT JOIN public.tv_content c ON c.id = pi.content_id;

  IF v_active_playlist = 0 THEN
    IF NOT coalesce(p_allow_empty_playlist,false) THEN
      v_errors := array_append(v_errors, 'PLAYLIST_EMPTY_CONFIRM_REQUIRED');
    ELSE
      v_warnings := array_append(v_warnings, 'PLAYLIST_EMPTY_PILOT_DISPLAYS_PLACEHOLDER');
    END IF;
  END IF;
  IF v_unpublished_playlist_content > 0 THEN
    v_errors := array_append(v_errors, 'ACTIVE_PLAYLIST_REFERENCES_UNPUBLISHED_CONTENT');
  END IF;
  IF v_unusable_playlist_content > 0 THEN
    v_errors := array_append(v_errors, 'ACTIVE_PLAYLIST_CONTENT_HAS_NO_MEDIA_OR_TEXT');
  END IF;

  SELECT count(*) INTO v_published_content
  FROM public.tv_content WHERE status = 'published';
  IF v_published_content = 0 THEN
    v_errors := array_append(v_errors, 'NO_PUBLISHED_CONTENT');
  END IF;

  -- Storage object existence and player compatibility are separately verified by E2E.
  v_warnings := array_append(v_warnings, 'MEDIA_EXISTENCE_AND_PLAYER_RENDER_NOT_VERIFIED');

  RETURN jsonb_build_object(
    'phase', '4F-A2',
    'mode', 'PILOT_PREFLIGHT_READ_ONLY',
    'ready', array_length(v_errors, 1) IS NULL,
    'target', p_device_code,
    'errors', to_jsonb(v_errors),
    'warnings', to_jsonb(v_warnings),
    'counts', jsonb_build_object(
      'prayer_rules', v_prayer_count,
      'enabled_prayer_rules', v_prayer_enabled,
      'default_profiles', v_default_profiles,
      'missing_state_asset_content', v_missing_asset_content,
      'unpublished_state_asset_content', v_unpublished_asset_content,
      'unusable_state_asset_content', v_unusable_asset_content,
      'maintenance_without_content', v_maintenance_without_content,
      'active_playlist', v_active_playlist,
      'unpublished_playlist_content', v_unpublished_playlist_content,
      'unusable_playlist_content', v_unusable_playlist_content,
      'published_content', v_published_content
    ),
    'global_publication_state_will_change', false,
    'other_devices_will_change', false
  );
END;
$pilot_preflight$;

-- MJHK TV Phase 4F-A2: targeted publisher (installed but NOT invoked by this migration).
-- Security: admin-only; target hard-locked; requires explicit confirmation.
-- Pilot revision is DRAFT. This avoids the unique published-revision constraint.
-- Existing device getter permits a device's own desired_revision_id, including a draft test revision.
-- Gateway media serves only PUBLISHED content; this pilot NEVER includes draft media.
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
        (select jsonb_agg(to_jsonb(rt) - 'created_at' - 'updated_at'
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

-- Explicit EXECUTE grants: authenticated role calls the RPC through the
-- existing CMS Supabase client. is_mjhk_admin() is still checked inside.
REVOKE ALL ON FUNCTION public.tv_admin_pilot_preflight(text, boolean)
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.tv_admin_publish_pilot_config(text, text, boolean, jsonb)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.tv_admin_pilot_preflight(text, boolean) TO authenticated;
GRANT EXECUTE ON FUNCTION public.tv_admin_publish_pilot_config(text, text, boolean, jsonb) TO authenticated;

COMMIT;
