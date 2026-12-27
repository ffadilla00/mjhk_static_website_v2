-- M2-B3.3B.1 | Install-only; pilot queue foundation (no source mutations or revision assignment).
-- Exact function hashes from Supabase audit dated 2026-12-21, revision 16.
-- The existing publisher, preflight, queue RPC, device APIs and guards are not altered.
-- Run as one transaction; a changed audited contract aborts the installation.
BEGIN;
DO $audit$
DECLARE x record;
BEGIN
  FOR x IN SELECT * FROM (VALUES
    ('public.is_mjhk_admin()','544913cc663dee56ff90649081aa2624'),
    ('public.tv_admin_pilot_preflight(text,boolean)','8587070a4cd915a73b7875fd9b15fade'),
    ('public.tv_admin_publish_pilot_config(text,text,boolean,jsonb)','df4b854e0983a7162a49460717a8e4f9'),
    ('public.tv_admin_queue_pilot_sync_now(text,uuid)','cccbcb7371ddf877b2a52242073240c6'),
    ('public.tv_guard_active_sync_now_insert()','72e8ad31bc5051cda1887fe7e73f9eff'),
    ('public.tv_device_heartbeat(text,text,jsonb)','b6041fc50700a1841422502cbc12ea8b'),
    ('public.tv_device_ack_revision(text,text,uuid,boolean,text)','23e1e63f74071e5c3efe628ef04c3bc6')
  ) as t(signature, expected_md5) LOOP
    IF md5(pg_get_functiondef(to_regprocedure(x.signature))) IS DISTINCT FROM x.expected_md5 THEN
      RAISE EXCEPTION 'M2B33B_AUDIT_DRIFT: %', x.signature;
    END IF;
  END LOOP;
  IF NOT EXISTS(SELECT 1 FROM public.tv_devices WHERE device_code='MJHK-6A1CCCFD7F842D6F'
      AND name='MJHK E2E TV A' AND enabled AND paired_at IS NOT NULL
      AND device_token_hash IS NOT NULL AND desired_revision_id IS NOT NULL
      AND desired_revision_id=applied_revision_id)
   OR NOT EXISTS(SELECT 1 FROM public.tv_devices WHERE device_code='MJHK-634C6740AFF203D0'
      AND desired_revision_id IS NULL AND applied_revision_id IS NULL)
   OR EXISTS(SELECT 1 FROM public.tv_publication_state WHERE active_revision_id IS NOT NULL)
   OR NOT EXISTS(SELECT 1 FROM storage.buckets WHERE id='tv-content' AND public=false)
   OR NOT EXISTS(SELECT 1 FROM pg_trigger WHERE tgrelid='public.tv_device_commands'::regclass
       AND tgname='trg_tv_guard_active_sync_now_insert' AND tgenabled IN ('O','A'))
  THEN RAISE EXCEPTION 'M2B33B_SCOPE_CHANGED'; END IF;
END; $audit$;

CREATE TABLE public.tv_auto_publication_pilot (
  id boolean PRIMARY KEY DEFAULT true CHECK(id),
  generation bigint NOT NULL DEFAULT 0 CHECK(generation>=0),
  handled_generation bigint NOT NULL DEFAULT 0 CHECK(handled_generation>=0 AND handled_generation<=generation),
  requested_by uuid,
  reason text,
  state text NOT NULL DEFAULT 'idle' CHECK(state IN ('idle','queued','awaiting_ack','synced','no_change','blocked')),
  last_revision_id uuid REFERENCES public.tv_config_revisions(id),
  last_command_id uuid REFERENCES public.tv_device_commands(id) ON DELETE SET NULL,
  attempts integer NOT NULL DEFAULT 0 CHECK(attempts BETWEEN 0 AND 3),
  next_retry_at timestamptz,
  last_error text,
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.tv_auto_publication_pilot ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.tv_auto_publication_pilot FROM PUBLIC,anon,authenticated,service_role;
INSERT INTO public.tv_auto_publication_pilot(id) VALUES(true);

-- Private owner-only copies of verified Phase 4F-A2 / M2-B2 contracts.
CREATE OR REPLACE FUNCTION public.tv_m2b33b_preflight_internal(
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
  -- Private owner-only copy; caller is the service-only queue processor.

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
CREATE FUNCTION public.tv_m2b33b_build_snapshot_internal()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
DECLARE
  v_target public.tv_devices%ROWTYPE;
  v_preflight jsonb;
  v_snapshot jsonb;
  p_device_code constant text := 'MJHK-6A1CCCFD7F842D6F';
  p_allow_empty_playlist constant boolean := false;
  v_finance_count integer;
  v_old_finance_count integer;
BEGIN
  -- One pilot publisher at a time. All writes below share a transaction.
  PERFORM pg_advisory_xact_lock(41462, 1);

  SELECT * INTO STRICT v_target
  FROM public.tv_devices
  WHERE device_code = p_device_code
  FOR UPDATE;

  -- M2B2_MIXED_PUBLISHER: no global or TV MASJID assignments.
  IF NOT EXISTS (SELECT 1 FROM public.tv_devices WHERE device_code='MJHK-634C6740AFF203D0'
    AND desired_revision_id IS NULL AND applied_revision_id IS NULL)
    OR EXISTS (SELECT 1 FROM public.tv_publication_state WHERE active_revision_id IS NOT NULL)
  THEN RAISE EXCEPTION 'M2B2_SCOPE_CHANGED'; END IF;
  IF v_target.name IS DISTINCT FROM 'MJHK E2E TV A' OR v_target.desired_revision_id IS NULL
     OR v_target.desired_revision_id IS DISTINCT FROM v_target.applied_revision_id
     OR NOT EXISTS (SELECT 1 FROM storage.buckets WHERE id='tv-content' AND public=false)
  THEN RAISE EXCEPTION 'AUTO_PILOT_SCOPE_OR_SYNC_INVALID'; END IF;
  v_preflight := public.tv_m2b33b_preflight_internal(p_device_code, p_allow_empty_playlist);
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

  IF EXISTS (
    SELECT 1 FROM public.tv_playlist_items pi JOIN public.tv_content c ON c.id=pi.content_id
    WHERE pi.active AND c.source_type='manual'
      AND (c.metadata #>> '{pilot_library,schema}' IS DISTINCT FROM '1'
        OR c.metadata #>> '{pilot_library,pilot_code}' IS DISTINCT FROM v_target.device_code
        OR c.metadata #>> '{pilot_library,decision}' IS DISTINCT FROM 'approved'
        OR pi.device_scope IS DISTINCT FROM 'selected'
        OR (SELECT count(*) FROM public.tv_playlist_item_devices l WHERE l.playlist_item_id=pi.id)<>1
        OR NOT EXISTS (SELECT 1 FROM public.tv_playlist_item_devices l WHERE l.playlist_item_id=pi.id AND l.device_id=v_target.id)
        OR (SELECT count(*) FROM public.tv_playlist_items l WHERE l.content_id=c.id)<>1
        OR c.status IS DISTINCT FROM 'published'
        OR c.content_type NOT IN ('image','image_text','text')
        OR pi.duration_seconds IS NULL OR pi.duration_seconds NOT BETWEEN 3 AND 300
        OR c.storage_url IS NOT NULL
        OR (c.content_type IN ('image','image_text') AND (
          c.storage_bucket IS DISTINCT FROM 'tv-content' OR c.storage_path IS NULL
          OR c.storage_path NOT LIKE 'cms-slideshow/%'
          OR c.storage_path LIKE '%/website-bridge/%' OR c.storage_path LIKE '%/home/%'
          OR NOT EXISTS (SELECT 1 FROM storage.objects o WHERE o.bucket_id='tv-content' AND o.name=c.storage_path)))
        OR (c.content_type IN ('text','image_text') AND (
          nullif(btrim(c.metadata->>'heading'),'') IS NULL
          OR nullif(btrim(c.metadata->>'body'),'') IS NULL
          OR length(c.metadata->>'heading')>300 OR length(c.metadata->>'body')>4000))
      )
  ) THEN RAISE EXCEPTION 'M2B2_MANUAL_SCOPE_OR_CONTENT_INVALID'; END IF;

  IF EXISTS (
    SELECT 1 FROM public.tv_display_profiles p LEFT JOIN public.tv_content c ON c.id=p.home_content_id
    WHERE p.is_default AND p.home_content_id IS NOT NULL AND (
      c.id IS NULL OR c.status IS DISTINCT FROM 'published' OR c.content_type IS DISTINCT FROM 'image'
      OR c.source_type IS DISTINCT FROM 'dedicated_screen' OR c.source_id IS DISTINCT FROM 'home:'||c.id::text
      OR c.metadata->>'role' IS DISTINCT FROM 'home_screen' OR c.metadata->>'pilot_code' IS DISTINCT FROM v_target.device_code
      OR c.storage_bucket IS DISTINCT FROM 'tv-content' OR c.storage_url IS NOT NULL
      OR c.storage_path IS NULL OR c.storage_path !~ '^cms-slideshow/[0-9a-f-]{36}/home/[0-9a-f-]{36}[.](jpg|png|webp)$'
      OR EXISTS (SELECT 1 FROM public.tv_playlist_items pi WHERE pi.content_id=c.id)
      OR EXISTS (SELECT 1 FROM public.tv_state_assets a WHERE a.content_id=c.id)
      OR NOT EXISTS (SELECT 1 FROM storage.objects o WHERE o.bucket_id='tv-content' AND o.name=c.storage_path)
    )
  ) THEN RAISE EXCEPTION 'M2B2_HOME_CONTENT_INVALID'; END IF;

  -- Builder mirrors the deployed Phase 2B snapshot contract. It includes ONLY
  -- published content because the existing Gateway media route rejects drafts.
v_snapshot := jsonb_build_object(
    'schema_version',
      (select schema_version from public.tv_schema_meta where id = 1),

    'generated_at',
      now(),
    'pilot_playlist_contract', '4F-C1C3',
    'mixed_playlist_contract', 'M2-B2',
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
                          order by c.title, c.id)
         from public.tv_content c
         where c.status = 'published'),
        '[]'::jsonb
      ),

    -- C1C3: only selected, approved, published bridge images for pilot.
    -- Private URL is NEVER embedded in revisions: only content ID descriptor.
    'playlist_items',
      coalesce((
        SELECT jsonb_agg(jsonb_build_object(
          'id', pi.id::text, 'type', c.content_type, 'title', c.title,
          'duration_seconds', pi.duration_seconds,
          'fullscreen', CASE WHEN c.source_type='manual' THEN COALESCE((c.metadata->>'fullscreen')::boolean,false) ELSE true END,
          'always_show', false,
          'starts_at', pi.starts_at,
          'ends_at', CASE WHEN c.source_type = 'agenda' THEN
            LEAST(COALESCE(pi.ends_at, 'infinity'::timestamptz),
              ((c.metadata #>> '{website_bridge,source_date}')::date + 1)::timestamp
                AT TIME ZONE 'Asia/Jakarta')
            ELSE pi.ends_at END,
          'payload', CASE c.content_type WHEN 'text' THEN jsonb_build_object(
              'heading',c.metadata->>'heading','body',c.metadata->>'body')
            WHEN 'image_text' THEN jsonb_build_object(
              'media_content_id',c.id::text,'heading',c.metadata->>'heading','body',c.metadata->>'body')
            ELSE jsonb_build_object('media_content_id', c.id::text,
              'alt_text', left(COALESCE(NULLIF(c.metadata->>'alt_text',''),c.title),200)) END,
          -- Keep raw metadata needed by C1C2 Gateway entitlement gate.
          'content_id', c.id::text,
          'active', true,
          'device_scope', 'selected'
        ) ORDER BY pi.priority DESC, pi.sort_order, pi.id)
        FROM public.tv_playlist_items pi
        JOIN public.tv_content c ON c.id = pi.content_id
        WHERE pi.active = true AND pi.device_scope = 'selected'
          AND c.status = 'published'
          AND ((c.content_type = 'image' AND c.source_type IN ('finance','agenda')
            AND c.storage_bucket = 'tv-content' AND c.storage_path IS NOT NULL
            AND c.metadata #>> '{website_bridge,schema}' = '1'
            AND c.metadata #>> '{website_bridge,decision}' = 'approved'
            AND c.metadata #>> '{website_bridge,pilot_code}' = v_target.device_code)
          OR (c.source_type='manual' AND c.metadata #>> '{pilot_library,decision}'='approved'
            AND c.metadata #>> '{pilot_library,pilot_code}'=v_target.device_code))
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
          AND c.status = 'published'
          AND ((c.source_type IN ('finance','agenda') AND c.metadata #>> '{website_bridge,decision}'='approved')
            OR (c.source_type='manual' AND c.metadata #>> '{pilot_library,decision}'='approved'))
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
         where rt.active = true AND (rt.device_scope='all' OR
           (rt.device_scope='selected' AND EXISTS (SELECT 1 FROM public.tv_running_text_devices l
              WHERE l.running_text_id=rt.id AND l.device_id=v_target.id)))),
        '[]'::jsonb
      ),

    'running_text_devices',
      coalesce(
        (select jsonb_agg(to_jsonb(rtd)
                          order by rtd.running_text_id, rtd.device_id)
         from public.tv_running_text_devices rtd WHERE rtd.device_id=v_target.id),
        '[]'::jsonb
      )
  );

  -- Keep only relations of projected items, never stale finance or expired agenda.
  v_snapshot:=jsonb_set(v_snapshot,'{playlist_item_devices}',COALESCE((
    SELECT jsonb_agg(l) FROM jsonb_array_elements(v_snapshot->'playlist_item_devices') l
    WHERE EXISTS (SELECT 1 FROM jsonb_array_elements(v_snapshot->'playlist_items') i
      WHERE i->>'id'=l->>'playlist_item_id')
  ),'[]'::jsonb));
  -- M2B1_PROJECTED_PLAYLIST_GUARD
  IF jsonb_array_length(v_snapshot->'playlist_items') = 0
     AND p_allow_empty_playlist IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'PILOT_PROJECTED_PLAYLIST_EMPTY';
  END IF;


  -- Finance remains an indivisible two-page unit. Fail closed if an existing
  -- approved pair would disappear because the new report has not been approved.
  SELECT count(*) INTO v_finance_count
  FROM jsonb_array_elements(v_snapshot->'playlist_items') i
  JOIN public.tv_content c ON c.id::text=i->>'content_id'
  WHERE c.source_type='finance';
  SELECT count(*) INTO v_old_finance_count
  FROM public.tv_config_revisions r
  CROSS JOIN LATERAL jsonb_array_elements(r.snapshot->'playlist_items') i
  CROSS JOIN LATERAL jsonb_array_elements(r.snapshot->'content') c
  WHERE r.id=v_target.desired_revision_id AND c->>'id'=i->>'content_id' AND c->>'source_type'='finance';
  IF v_finance_count NOT IN (0,2) OR (v_old_finance_count=2 AND v_finance_count=0)
  THEN RAISE EXCEPTION 'AUTO_FINANCE_PAIR_REQUIRED'; END IF;
  -- All projected media must still exist before assigning a revision.
  IF EXISTS (
    SELECT 1 FROM jsonb_array_elements(v_snapshot->'playlist_items') i
    JOIN public.tv_content c ON c.id::text=i->>'content_id'
    WHERE i->>'type' IN ('image','image_text') AND (
      c.storage_bucket IS DISTINCT FROM 'tv-content' OR c.storage_url IS NOT NULL
      OR NOT EXISTS(SELECT 1 FROM storage.objects o WHERE o.bucket_id='tv-content' AND o.name=c.storage_path)
    )
  ) OR EXISTS (
    SELECT 1 FROM public.tv_state_assets a JOIN public.tv_content c ON c.id=a.content_id
    WHERE a.enabled AND c.content_type='image' AND (
      c.storage_bucket IS DISTINCT FROM 'tv-content' OR c.storage_url IS NOT NULL
      OR NOT EXISTS(SELECT 1 FROM storage.objects o WHERE o.bucket_id='tv-content' AND o.name=c.storage_path)
    )
  ) THEN RAISE EXCEPTION 'AUTO_PROJECTED_MEDIA_MISSING'; END IF;
  RETURN v_snapshot;
END;
$function$;

CREATE OR REPLACE FUNCTION public.tv_m2b33b_queue_sync_internal(
  p_device_code text,
  p_expected_revision_id uuid,
  p_actor uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE
  v_device public.tv_devices%ROWTYPE;
  v_existing public.tv_device_commands%ROWTYPE;
  v_inserted public.tv_device_commands%ROWTYPE;
BEGIN
  IF p_actor IS NULL THEN RAISE EXCEPTION 'AUTO_ACTOR_REQUIRED'; END IF;
  IF p_device_code IS DISTINCT FROM 'MJHK-6A1CCCFD7F842D6F'
      OR p_expected_revision_id IS NULL THEN
    RAISE EXCEPTION 'PILOT_TARGET_OR_REVISION_INVALID';
  END IF;

  -- Locks this pilot device row to serialize concurrent B3 RPC requests.
  SELECT d.* INTO v_device
  FROM public.tv_devices AS d
  WHERE d.device_code = p_device_code
  FOR UPDATE;

  IF NOT FOUND
    OR v_device.name IS DISTINCT FROM 'MJHK E2E TV A'
    OR v_device.enabled IS DISTINCT FROM TRUE
    OR v_device.paired_at IS NULL THEN
    RAISE EXCEPTION 'PILOT_DEVICE_NOT_ELIGIBLE';
  END IF;

  IF v_device.desired_revision_id IS DISTINCT FROM p_expected_revision_id THEN
    RAISE EXCEPTION 'PILOT_DESIRED_REVISION_CHANGED';
  END IF;

  IF v_device.applied_revision_id = p_expected_revision_id THEN
    RETURN pg_catalog.jsonb_build_object(
      'phase', '4F-B3',
      'queue_state', 'already_synced',
      'command_id', NULL,
      'target_device_code', v_device.device_code,
      'desired_revision_id', p_expected_revision_id,
      'global_active_unchanged', TRUE,
      'other_devices_unchanged', TRUE
    );
  END IF;

  SELECT c.* INTO v_existing
  FROM public.tv_device_commands AS c
  WHERE c.device_id = v_device.id
    AND c.command_type = 'sync_now'
    AND c.status IN ('pending','delivered')
    AND c.expires_at > pg_catalog.now()
  ORDER BY c.created_at ASC
  LIMIT 1;

  IF FOUND THEN
    RETURN pg_catalog.jsonb_build_object(
      'phase', '4F-B3',
      'queue_state', 'reused',
      'command_id', v_existing.id,
      'target_device_code', v_device.device_code,
      'desired_revision_id', p_expected_revision_id,
      'global_active_unchanged', TRUE,
      'other_devices_unchanged', TRUE
    );
  END IF;

  -- Trigger also serializes with the legacy Phase 4E direct INSERT path.
  -- Payload contains a nonsecret revision identifier only.
  BEGIN
    INSERT INTO public.tv_device_commands
      (device_id, command_type, payload, created_by)
    VALUES
      (v_device.id, 'sync_now',
       pg_catalog.jsonb_build_object(
         'source', 'cms_m2b33b',
         'revision_id', p_expected_revision_id::text
       ), p_actor)
    RETURNING * INTO v_inserted;
  EXCEPTION
    WHEN unique_violation THEN
      -- Can happen if legacy Phase 4E inserts between our read and insert.
      IF SQLERRM IS DISTINCT FROM 'SYNC_NOW_ALREADY_ACTIVE' THEN
        RAISE;
      END IF;
      SELECT c.* INTO v_existing
      FROM public.tv_device_commands AS c
      WHERE c.device_id = v_device.id
        AND c.command_type = 'sync_now'
        AND c.status IN ('pending','delivered')
        AND c.expires_at > pg_catalog.now()
      ORDER BY c.created_at ASC LIMIT 1;
      IF NOT FOUND THEN RAISE; END IF;
      RETURN pg_catalog.jsonb_build_object(
        'phase', '4F-B3',
        'queue_state', 'reused',
        'command_id', v_existing.id,
        'target_device_code', v_device.device_code,
        'desired_revision_id', p_expected_revision_id,
        'global_active_unchanged', TRUE,
        'other_devices_unchanged', TRUE
      );
  END;

  RETURN pg_catalog.jsonb_build_object(
    'phase', '4F-B3',
    'queue_state', 'queued',
    'command_id', v_inserted.id,
    'target_device_code', v_device.device_code,
    'desired_revision_id', p_expected_revision_id,
    'global_active_unchanged', TRUE,
    'other_devices_unchanged', TRUE
  );
END;
$fn$;

REVOKE ALL ON FUNCTION public.tv_m2b33b_preflight_internal(text,boolean), public.tv_m2b33b_build_snapshot_internal(), public.tv_m2b33b_queue_sync_internal(text,uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;

-- Normalize only volatile timestamp and unordered content rows.
CREATE FUNCTION public.tv_m2b33b_fingerprint(p_snapshot jsonb)
RETURNS text LANGUAGE sql IMMUTABLE STRICT SET search_path='' AS $$
  SELECT pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(
    (pg_catalog.jsonb_set(p_snapshot-'generated_at','{content}',COALESCE(
      (SELECT pg_catalog.jsonb_agg(c ORDER BY c->>'id')
       FROM pg_catalog.jsonb_array_elements(p_snapshot->'content') c),'[]'::jsonb)))::text,'UTF8')),'hex')
$$;
REVOKE ALL ON FUNCTION public.tv_m2b33b_fingerprint(jsonb) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.tv_admin_auto_publication_status()
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE q public.tv_auto_publication_pilot%ROWTYPE; d public.tv_devices%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL OR NOT COALESCE(public.is_mjhk_admin(),false) THEN RAISE EXCEPTION 'AUTO_ADMIN_REQUIRED'; END IF;
  SELECT * INTO STRICT q FROM public.tv_auto_publication_pilot WHERE id;
  SELECT * INTO STRICT d FROM public.tv_devices WHERE device_code='MJHK-6A1CCCFD7F842D6F';
  RETURN jsonb_build_object('state',q.state,'generation',q.generation,'handled_generation',q.handled_generation,
    'attempts',q.attempts,'last_error',q.last_error,'desired',d.desired_revision_id,'applied',d.applied_revision_id,
    'last_revision_id',q.last_revision_id,'updated_at',q.updated_at);
END; $$;

CREATE FUNCTION public.tv_admin_auto_publication_request(p_reason text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT COALESCE(public.is_mjhk_admin(),false) THEN RAISE EXCEPTION 'AUTO_ADMIN_REQUIRED'; END IF;
  IF p_reason IS DISTINCT FROM 'manual_pilot_request' THEN RAISE EXCEPTION 'AUTO_REASON_INVALID'; END IF;
  UPDATE public.tv_auto_publication_pilot SET generation=generation+1,requested_by=auth.uid(),reason=p_reason,
    state='queued', last_error=NULL, attempts=CASE WHEN state='blocked' THEN 0 ELSE attempts END,
    next_retry_at=CASE WHEN state='blocked' THEN NULL ELSE next_retry_at END, updated_at=now()
    WHERE id;
  RETURN public.tv_admin_auto_publication_status();
END; $$;

-- Fixed device, no public caller-controlled target or actor.
CREATE FUNCTION public.tv_m2b33b_auto_prepare()
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE q public.tv_auto_publication_pilot%ROWTYPE; d public.tv_devices%ROWTYPE;
  r public.tv_config_revisions%ROWTYPE; s jsonb; fingerprint text; cmd jsonb;
BEGIN
  SELECT * INTO STRICT q FROM public.tv_auto_publication_pilot WHERE id;
  IF q.state='blocked' OR (q.generation=q.handled_generation AND q.state IN ('idle','synced','no_change')) THEN
    RETURN jsonb_build_object('state',q.state);
  END IF;
  IF NOT pg_try_advisory_xact_lock(41462,1) THEN RETURN '{"state":"busy"}'::jsonb; END IF;
  SELECT * INTO STRICT q FROM public.tv_auto_publication_pilot WHERE id FOR UPDATE;
  IF q.state='blocked' OR (q.generation=q.handled_generation AND q.state IN ('idle','synced','no_change')) THEN
    RETURN jsonb_build_object('state',q.state);
  END IF;
  BEGIN
    SELECT * INTO STRICT d FROM public.tv_devices WHERE device_code='MJHK-6A1CCCFD7F842D6F' FOR UPDATE;
    IF d.name IS DISTINCT FROM 'MJHK E2E TV A' OR NOT d.enabled OR d.paired_at IS NULL OR d.device_token_hash IS NULL
       OR d.desired_revision_id IS NULL
       OR EXISTS(SELECT 1 FROM public.tv_publication_state WHERE active_revision_id IS NOT NULL)
       OR NOT EXISTS(SELECT 1 FROM public.tv_devices WHERE device_code='MJHK-634C6740AFF203D0' AND desired_revision_id IS NULL AND applied_revision_id IS NULL)
       OR NOT EXISTS(SELECT 1 FROM storage.buckets WHERE id='tv-content' AND public=false)
    THEN RAISE EXCEPTION 'AUTO_SCOPE_CHANGED'; END IF;
    SELECT * INTO STRICT r FROM public.tv_config_revisions WHERE id=d.desired_revision_id;
    IF r.status IS DISTINCT FROM 'draft' OR r.change_summary->>'mode' IS DISTINCT FROM 'pilot'
        OR r.change_summary->>'device_code' IS DISTINCT FROM d.device_code
        OR r.snapshot->>'target_device_code' IS DISTINCT FROM d.device_code
        OR r.snapshot->>'target_device_id' IS DISTINCT FROM d.id::text
        OR r.snapshot->>'mixed_playlist_contract' IS DISTINCT FROM 'M2-B2'
    THEN RAISE EXCEPTION 'AUTO_BASE_REVISION_INVALID'; END IF;
    -- No new revision until the existing desired revision receives ACK.
    IF d.desired_revision_id IS DISTINCT FROM d.applied_revision_id THEN
      -- Never take over a manually created pending revision; wait for manual sync.
      IF q.last_revision_id IS DISTINCT FROM d.desired_revision_id THEN
        RETURN '{"state":"waiting_previous"}'::jsonb;
      END IF;
      IF EXISTS (SELECT 1 FROM public.tv_device_commands c WHERE c.device_id=d.id AND c.command_type='sync_now'
        AND c.status IN ('pending','delivered') AND c.expires_at>now()) OR q.next_retry_at>now() THEN
        RETURN '{"state":"awaiting_ack"}'::jsonb;
      END IF;
      IF q.attempts>=3 THEN
        UPDATE public.tv_auto_publication_pilot SET state='blocked',last_error='ACK_RETRY_LIMIT',updated_at=now() WHERE id;
        RETURN '{"state":"blocked"}'::jsonb;
      END IF;
      cmd:=public.tv_m2b33b_queue_sync_internal(d.device_code,d.desired_revision_id,q.requested_by);
      UPDATE public.tv_auto_publication_pilot SET state='awaiting_ack',attempts=attempts+
        CASE WHEN cmd->>'queue_state'='queued' THEN 1 ELSE 0 END,
        last_command_id=(cmd->>'command_id')::uuid,next_retry_at=now()+interval '60 seconds',updated_at=now() WHERE id;
      RETURN '{"state":"awaiting_ack"}'::jsonb;
    END IF;
    IF EXISTS (SELECT 1 FROM public.tv_device_commands c WHERE c.device_id=d.id AND c.command_type='sync_now'
      AND c.status IN ('pending','delivered') AND c.expires_at>now()) THEN
      RETURN '{"state":"waiting_previous"}'::jsonb;
    END IF;
    IF q.generation=q.handled_generation THEN
      UPDATE public.tv_auto_publication_pilot SET state='synced',attempts=0,next_retry_at=NULL,updated_at=now() WHERE id;
      RETURN '{"state":"synced"}'::jsonb;
    END IF;
    s:=public.tv_m2b33b_build_snapshot_internal();
    fingerprint:=public.tv_m2b33b_fingerprint(s);
    IF fingerprint=public.tv_m2b33b_fingerprint(r.snapshot) THEN
      UPDATE public.tv_auto_publication_pilot SET handled_generation=generation,state='no_change',attempts=0,next_retry_at=NULL,updated_at=now() WHERE id;
      RETURN '{"state":"no_change"}'::jsonb;
    END IF;
    RETURN jsonb_build_object('state','candidate','generation',q.generation,'base_revision_id',r.id,
      'base_revision_number',r.revision_number,'fingerprint',fingerprint,'snapshot',s);
  EXCEPTION WHEN OTHERS THEN
    UPDATE public.tv_auto_publication_pilot SET state='blocked',last_error=
      CASE WHEN SQLERRM LIKE 'AUTO_%' OR SQLERRM LIKE 'PILOT_%' OR SQLERRM LIKE 'M2B2_%' THEN left(SQLERRM,250)
      ELSE 'AUTO_PREFLIGHT_ERROR' END,updated_at=now() WHERE id;
    RETURN '{"state":"blocked"}'::jsonb;
  END;
END; $$;

CREATE FUNCTION public.tv_m2b33b_auto_commit(p_generation bigint,p_base_revision_id uuid,p_fingerprint text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE q public.tv_auto_publication_pilot%ROWTYPE; d public.tv_devices%ROWTYPE;
  s jsonb; rid uuid; rev bigint; cmd jsonb; n integer;
BEGIN
  IF NOT pg_try_advisory_xact_lock(41462,1) THEN RETURN '{"state":"busy"}'::jsonb; END IF;
  SELECT * INTO STRICT q FROM public.tv_auto_publication_pilot WHERE id FOR UPDATE;
  IF q.state='blocked' OR q.generation IS DISTINCT FROM p_generation OR q.generation<=q.handled_generation
    OR q.requested_by IS NULL THEN RETURN '{"state":"stale"}'::jsonb; END IF;
  SELECT * INTO STRICT d FROM public.tv_devices WHERE device_code='MJHK-6A1CCCFD7F842D6F' FOR UPDATE;
  IF p_base_revision_id IS NULL OR d.desired_revision_id IS DISTINCT FROM p_base_revision_id OR d.applied_revision_id IS DISTINCT FROM p_base_revision_id THEN
    RETURN '{"state":"stale"}'::jsonb; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(d.id::text||':sync_now',0));
  IF EXISTS(SELECT 1 FROM public.tv_device_commands c WHERE c.device_id=d.id AND c.command_type='sync_now'
      AND c.status IN ('pending','delivered') AND c.expires_at>now()) THEN RETURN '{"state":"busy"}'::jsonb; END IF;
  BEGIN
    s:=public.tv_m2b33b_build_snapshot_internal();
    IF p_fingerprint IS NULL OR public.tv_m2b33b_fingerprint(s) IS DISTINCT FROM p_fingerprint THEN
      RETURN '{"state":"stale"}'::jsonb;
    END IF;
    IF public.tv_m2b33b_fingerprint(s)=(SELECT public.tv_m2b33b_fingerprint(snapshot) FROM public.tv_config_revisions WHERE id=p_base_revision_id) THEN
      UPDATE public.tv_auto_publication_pilot SET state='no_change',handled_generation=generation,attempts=0,next_retry_at=NULL,updated_at=now() WHERE id;
      RETURN '{"state":"no_change"}'::jsonb;
    END IF;
    INSERT INTO public.tv_config_revisions(status,snapshot,change_summary,created_by)
    VALUES('draft',s,jsonb_build_object('mode','pilot','phase','4F-A2','device_code',d.device_code,
      'is_global_publication',false,'origin','M2-B3.3B.1'),q.requested_by)
    RETURNING id,revision_number INTO rid,rev;
    UPDATE public.tv_devices SET desired_revision_id=rid WHERE id=d.id AND device_code='MJHK-6A1CCCFD7F842D6F'
      AND enabled AND paired_at IS NOT NULL AND device_token_hash IS NOT NULL AND desired_revision_id=applied_revision_id;
    GET DIAGNOSTICS n=ROW_COUNT;
    IF n<>1 THEN RAISE EXCEPTION 'AUTO_ASSIGNMENT_FAILED'; END IF;
    cmd:=public.tv_m2b33b_queue_sync_internal(d.device_code,rid,q.requested_by);
    IF cmd->>'queue_state' IS DISTINCT FROM 'queued' THEN RAISE EXCEPTION 'AUTO_SYNC_COMMAND_FAILED'; END IF;
    UPDATE public.tv_auto_publication_pilot SET handled_generation=generation,state='awaiting_ack',last_revision_id=rid,
      last_command_id=(cmd->>'command_id')::uuid,attempts=1,next_retry_at=now()+interval '60 seconds',last_error=NULL,updated_at=now() WHERE id;
    RETURN jsonb_build_object('state','awaiting_ack','revision_number',rev);
  EXCEPTION WHEN OTHERS THEN
    -- The nested transaction rolls back revision, desired pointer and command.
    UPDATE public.tv_auto_publication_pilot SET state='blocked',last_error='AUTO_COMMIT_FAILED',updated_at=now() WHERE id;
    RETURN '{"state":"blocked"}'::jsonb;
  END;
END; $$;

CREATE FUNCTION public.tv_m2b33b_auto_reject(p_generation bigint,p_base_revision_id uuid,p_fingerprint text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE q public.tv_auto_publication_pilot%ROWTYPE; d public.tv_devices%ROWTYPE;
BEGIN
  IF NOT pg_try_advisory_xact_lock(41462,1) THEN RETURN '{"state":"busy"}'::jsonb; END IF;
  SELECT * INTO STRICT q FROM public.tv_auto_publication_pilot WHERE id FOR UPDATE;
  SELECT * INTO STRICT d FROM public.tv_devices WHERE device_code='MJHK-6A1CCCFD7F842D6F' FOR UPDATE;
  IF q.generation IS DISTINCT FROM p_generation OR q.generation<=q.handled_generation
    OR d.desired_revision_id IS DISTINCT FROM p_base_revision_id OR d.applied_revision_id IS DISTINCT FROM p_base_revision_id
    OR public.tv_m2b33b_fingerprint(public.tv_m2b33b_build_snapshot_internal()) IS DISTINCT FROM p_fingerprint
  THEN RETURN '{"state":"stale"}'::jsonb; END IF;
  UPDATE public.tv_auto_publication_pilot SET state='blocked',last_error='PLAYER_VALIDATION_FAILED',updated_at=now() WHERE id;
  RETURN '{"state":"blocked"}'::jsonb;
END; $$;

REVOKE ALL ON FUNCTION public.tv_admin_auto_publication_status(),public.tv_admin_auto_publication_request(text),
 public.tv_m2b33b_auto_prepare(),public.tv_m2b33b_auto_commit(bigint,uuid,text),public.tv_m2b33b_auto_reject(bigint,uuid,text)
 FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.tv_admin_auto_publication_status(),public.tv_admin_auto_publication_request(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.tv_m2b33b_auto_prepare(),public.tv_m2b33b_auto_commit(bigint,uuid,text),
 public.tv_m2b33b_auto_reject(bigint,uuid,text) TO service_role;
COMMIT;
