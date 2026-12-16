-- MJHK TV Phase 4F-C1C3 Pilot Typed Playlist Publisher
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
  -- Pilot fail-closed: a mis-scoped active bridge item must not be silently signed.
  IF EXISTS (
    SELECT 1 FROM public.tv_playlist_items pi
    JOIN public.tv_content c ON c.id=pi.content_id
    WHERE pi.active=true AND c.source_type IN ('finance','agenda')
      AND (pi.device_scope <> 'selected' OR
        (SELECT count(*) FROM public.tv_playlist_item_devices pid
         WHERE pid.playlist_item_id=pi.id)<>1 OR
        NOT EXISTS (SELECT 1 FROM public.tv_playlist_item_devices pid
                    WHERE pid.playlist_item_id=pi.id AND pid.device_id=v_target.id))
  ) THEN RAISE EXCEPTION 'PILOT_BRIDGE_SCOPE_INVALID'; END IF;
  IF EXISTS (
    SELECT 1 FROM public.tv_playlist_items pi
    JOIN public.tv_content c ON c.id=pi.content_id
    WHERE pi.active=true AND c.source_type IN ('finance','agenda')
      AND (pi.duration_seconds IS NULL OR pi.duration_seconds < 3 OR pi.duration_seconds > 300
        OR c.status IS DISTINCT FROM 'published'
        OR c.content_type IS DISTINCT FROM 'image'
        OR c.storage_bucket IS DISTINCT FROM 'tv-content'
        OR c.metadata #>> '{website_bridge,decision}' IS DISTINCT FROM 'approved'
        OR c.metadata #>> '{website_bridge,pilot_code}' IS DISTINCT FROM v_target.device_code)
  ) THEN RAISE EXCEPTION 'PILOT_BRIDGE_NOT_APPROVED_OR_PUBLISHED'; END IF;

  -- Builder mirrors the deployed Phase 2B snapshot contract. It includes ONLY
  -- published content because the existing Gateway media route rejects drafts.
v_snapshot := jsonb_build_object(
    'schema_version',
      (select schema_version from public.tv_schema_meta where id = 1),

    'generated_at',
      now(),
    'pilot_playlist_contract', '4F-C1C3',
    'target_device_code', v_target.device_code,
    'target_device_id', v_target.id,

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

    -- C1C3: only selected, approved, published bridge images for pilot.
    -- Private URL is NEVER embedded in revisions: only content ID descriptor.
    'playlist_items',
      coalesce((
        SELECT jsonb_agg(jsonb_build_object(
          'id', pi.id::text, 'type', 'image', 'title', c.title,
          'duration_seconds', pi.duration_seconds,
          'fullscreen', true, 'always_show', false,
          'starts_at', pi.starts_at,
          'ends_at', CASE WHEN c.source_type = 'agenda' THEN
            LEAST(COALESCE(pi.ends_at, 'infinity'::timestamptz),
              ((c.metadata #>> '{website_bridge,source_date}')::date + 1)::timestamp
                AT TIME ZONE 'Asia/Jakarta')
            ELSE pi.ends_at END,
          'payload', jsonb_build_object(
            'media_content_id', c.id::text,
            'alt_text', c.title
          ),
          -- Keep raw metadata needed by C1C2 Gateway entitlement gate.
          'content_id', c.id::text,
          'active', true,
          'device_scope', 'selected'
        ) ORDER BY pi.priority DESC, pi.sort_order, pi.id)
        FROM public.tv_playlist_items pi
        JOIN public.tv_content c ON c.id = pi.content_id
        WHERE pi.active = true AND pi.device_scope = 'selected'
          AND c.status = 'published' AND c.content_type = 'image'
          AND c.source_type IN ('finance','agenda')
          AND c.storage_bucket = 'tv-content' AND c.storage_path IS NOT NULL
          AND c.metadata #>> '{website_bridge,schema}' = '1'
          AND c.metadata #>> '{website_bridge,decision}' = 'approved'
          AND c.metadata #>> '{website_bridge,pilot_code}' = v_target.device_code
          AND (SELECT count(*) FROM public.tv_playlist_item_devices pid
               WHERE pid.playlist_item_id = pi.id) = 1
          AND EXISTS (SELECT 1 FROM public.tv_playlist_item_devices pid
                      WHERE pid.playlist_item_id = pi.id AND pid.device_id = v_target.id)
          AND (SELECT count(*) FROM public.tv_playlist_items p2
               WHERE p2.active = true AND p2.content_id = c.id) = 1
          AND (c.source_type <> 'agenda' OR EXISTS (
            SELECT 1 FROM public.kajian k WHERE k.id::text = c.source_id
              AND k.status='publish'
              AND k.tanggal >= (timezone('Asia/Jakarta',now()))::date
              AND k.poster_url = c.metadata #>> '{website_bridge,source_url}'
          ))
          AND (c.source_type <> 'finance' OR EXISTS (
            SELECT 1 FROM public.keuangan k WHERE k.id::text = split_part(c.source_id,':',1)
              AND k.id = (SELECT latest.id FROM public.keuangan latest
                          WHERE latest.status='publish' AND latest.periode_awal IS NOT NULL
                            AND latest.periode_akhir IS NOT NULL
                            AND latest.periode_akhir-latest.periode_awal = 6
                            AND latest.periode_akhir <= (timezone('Asia/Jakarta',now()))::date
                          ORDER BY latest.periode_akhir DESC,latest.tanggal_publish DESC NULLS LAST,latest.id DESC LIMIT 1)
              AND (CASE WHEN c.source_id LIKE '%:p1' THEN k.image_url
                        WHEN c.source_id LIKE '%:p2' THEN k.image_url_page_2
                        ELSE null END) = c.metadata #>> '{website_bridge,source_url}'
          ))
      ), '[]'::jsonb),

    'playlist_item_devices',
      coalesce((SELECT jsonb_agg(to_jsonb(pid) ORDER BY pid.playlist_item_id,pid.device_id)
        FROM public.tv_playlist_item_devices pid
        JOIN public.tv_playlist_items pi ON pi.id=pid.playlist_item_id
        JOIN public.tv_content c ON c.id=pi.content_id
        WHERE pi.active = true AND pi.device_scope = 'selected'
          AND pid.device_id = v_target.id
          AND c.status = 'published' AND c.metadata #>> '{website_bridge,decision}' = 'approved'
      ),'[]'::jsonb),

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


-- This migration installs ONLY the guarded pilot publisher function.
-- No revision, device, playlist, or command writes on installation.
REVOKE ALL ON FUNCTION public.tv_admin_publish_pilot_config(text,text,boolean,jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.tv_admin_publish_pilot_config(text,text,boolean,jsonb) TO authenticated;
COMMIT;
