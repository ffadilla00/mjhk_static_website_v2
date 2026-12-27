-- M2-B2 | Install only; does NOT activate items, publish revisions or assign devices.
-- Audit-locked definitions. Run once in Supabase SQL editor. Any drift aborts transaction.
BEGIN;
DO $audit$
BEGIN
  IF pg_catalog.md5(pg_catalog.pg_get_functiondef(pg_catalog.to_regprocedure('public.tv_admin_publish_pilot_config(text,text,boolean,jsonb)'))) IS DISTINCT FROM '0dbbe035ddf55cefe3a3b6ce51d678a6' THEN
    RAISE EXCEPTION 'M2B2_AUDIT_DRIFT: tv_admin_publish_pilot_config';
  END IF;
  IF pg_catalog.md5(pg_catalog.pg_get_functiondef(pg_catalog.to_regprocedure('public.tv_admin_bridge_pilot_release_gate()'))) IS DISTINCT FROM '3f8ed58d5436b573308587d6ed0da080' THEN
    RAISE EXCEPTION 'M2B2_AUDIT_DRIFT: tv_admin_bridge_pilot_release_gate';
  END IF;
  IF pg_catalog.md5(pg_catalog.pg_get_functiondef(pg_catalog.to_regprocedure('public.tv_admin_bridge_pilot_activate_finance(uuid,text)'))) IS DISTINCT FROM '71fc845b8c5152538ad75f57c67a522b' THEN
    RAISE EXCEPTION 'M2B2_AUDIT_DRIFT: tv_admin_bridge_pilot_activate_finance';
  END IF;
  IF pg_catalog.md5(pg_catalog.pg_get_functiondef(pg_catalog.to_regprocedure('public.tv_admin_bridge_pilot_cancel_activation(uuid,text)'))) IS DISTINCT FROM 'd163068bebfd1fcb4be853f206d6fbd3' THEN
    RAISE EXCEPTION 'M2B2_AUDIT_DRIFT: tv_admin_bridge_pilot_cancel_activation';
  END IF;
  IF pg_catalog.md5(pg_catalog.pg_get_functiondef(pg_catalog.to_regprocedure('public.tv_admin_pilot_preflight(text,boolean)'))) IS DISTINCT FROM '8587070a4cd915a73b7875fd9b15fade' THEN
    RAISE EXCEPTION 'M2B2_AUDIT_DRIFT: tv_admin_pilot_preflight';
  END IF;
  IF EXISTS (SELECT 1 FROM public.tv_publication_state WHERE active_revision_id IS NOT NULL)
   OR NOT EXISTS (SELECT 1 FROM public.tv_devices WHERE device_code='MJHK-634C6740AFF203D0'
     AND desired_revision_id IS NULL AND applied_revision_id IS NULL)
   OR NOT EXISTS (SELECT 1 FROM public.tv_devices WHERE device_code='MJHK-6A1CCCFD7F842D6F'
     AND enabled AND paired_at IS NOT NULL AND desired_revision_id=applied_revision_id)
   OR NOT EXISTS (SELECT 1 FROM storage.buckets WHERE id='tv-content' AND public=false)
  THEN RAISE EXCEPTION 'M2B2_SCOPE_CHANGED'; END IF;
END; $audit$;

ALTER TABLE public.tv_display_profiles ADD COLUMN home_content_id uuid REFERENCES public.tv_content(id) ON DELETE SET NULL,
  ADD COLUMN home_duration_seconds integer NOT NULL DEFAULT 10 CHECK (home_duration_seconds BETWEEN 3 AND 120);

CREATE OR REPLACE FUNCTION public.tv_admin_publish_pilot_config(p_device_code text, p_confirmation text, p_allow_empty_playlist boolean DEFAULT false, p_change_summary jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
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

  -- M2B2_MIXED_PUBLISHER: no global or TV MASJID assignments.
  IF NOT EXISTS (SELECT 1 FROM public.tv_devices WHERE device_code='MJHK-634C6740AFF203D0'
    AND desired_revision_id IS NULL AND applied_revision_id IS NULL)
    OR EXISTS (SELECT 1 FROM public.tv_publication_state WHERE active_revision_id IS NOT NULL)
  THEN RAISE EXCEPTION 'M2B2_SCOPE_CHANGED'; END IF;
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
$function$;

CREATE OR REPLACE FUNCTION public.tv_admin_bridge_pilot_release_gate()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_pilot public.tv_devices%ROWTYPE;
  v_masjid public.tv_devices%ROWTYPE;
  v_finance public.keuangan%ROWTYPE;
  v_item record;
  v_fail jsonb := '[]'::jsonb;
  v_rows jsonb := '[]'::jsonb;
  v_count integer := 0;
  v_active_count integer := 0;
  v_other_active_count integer := 0;
  v_snapshot_item_count integer := 0;
  v_publisher_ready boolean := false;
  v_global uuid;
  v_expected_key text;
  v_expected_url text;
  v_expected_order integer;
  v_expected_seconds integer;
  v_snapshot jsonb;
  v_matches integer := 0;
  v_current_finance_count integer := 0;
  v_finance_verified boolean := false;
BEGIN
  IF auth.uid() IS NULL OR NOT COALESCE(public.is_mjhk_admin(),false) THEN
    RAISE EXCEPTION 'pilot_release_admin_required';
  END IF;

  SELECT * INTO v_pilot FROM public.tv_devices
    WHERE device_code='MJHK-6A1CCCFD7F842D6F';
  SELECT * INTO v_masjid FROM public.tv_devices
    WHERE device_code='MJHK-634C6740AFF203D0';
  SELECT active_revision_id INTO v_global FROM public.tv_publication_state LIMIT 1;

  IF v_pilot.id IS NULL OR v_pilot.enabled IS DISTINCT FROM true OR v_pilot.paired_at IS NULL OR v_pilot.device_token_hash IS NULL THEN
    v_fail := v_fail || '"pilot_not_enabled_or_paired"'::jsonb;
  ELSIF v_pilot.desired_revision_id IS NULL OR
        v_pilot.desired_revision_id IS DISTINCT FROM v_pilot.applied_revision_id THEN
    v_fail := v_fail || '"pilot_revision_not_synced"'::jsonb;
  END IF;
  IF v_masjid.id IS NULL OR v_masjid.desired_revision_id IS NOT NULL OR v_masjid.applied_revision_id IS NOT NULL THEN
    v_fail := v_fail || '"tv_masjid_revision_changed"'::jsonb;
  END IF;
  IF v_global IS NOT NULL THEN v_fail := v_fail || '"global_active_changed"'::jsonb; END IF;

  SELECT COALESCE(pg_catalog.pg_get_functiondef(
      pg_catalog.to_regprocedure('public.tv_admin_publish_pilot_config(text,text,boolean,jsonb)')) LIKE '%pilot_playlist_contract%',false)
     AND COALESCE(pg_catalog.pg_get_functiondef(
      pg_catalog.to_regprocedure('public.tv_admin_publish_pilot_config(text,text,boolean,jsonb)')) LIKE '%media_content_id%',false)
    INTO v_publisher_ready;
  IF NOT v_publisher_ready THEN v_fail := v_fail || '"typed_publisher_not_installed"'::jsonb; END IF;
  IF NOT EXISTS (SELECT 1 FROM storage.buckets b WHERE b.id='tv-content' AND b.public=false) THEN
    v_fail := v_fail || '"tv_content_bucket_not_private"'::jsonb;
  END IF;

  SELECT * INTO v_finance FROM public.keuangan f
   WHERE f.status='publish' AND f.periode_awal IS NOT NULL AND f.periode_akhir IS NOT NULL
     AND f.periode_akhir-f.periode_awal=6
     AND f.periode_akhir<=(pg_catalog.timezone('Asia/Jakarta',pg_catalog.now()))::date
   ORDER BY f.periode_akhir DESC,f.tanggal_publish DESC NULLS LAST,f.id DESC LIMIT 1;
  IF v_finance.id IS NULL OR v_finance.image_url IS NULL OR v_finance.image_url_page_2 IS NULL THEN
    v_fail := v_fail || '"latest_weekly_finance_two_pages_missing"'::jsonb;
  ELSE
    FOR v_item IN
      SELECT c.id AS content_id,c.source_type,c.source_id,c.content_type,c.status AS content_status,
             c.storage_bucket,c.storage_path,c.storage_url,c.metadata,
             pi.id AS playlist_id,pi.active,pi.device_scope,pi.sort_order,pi.duration_seconds,
             pi.starts_at,pi.ends_at
        FROM public.tv_content c
        LEFT JOIN public.tv_playlist_items pi ON pi.content_id=c.id
       WHERE c.source_type='finance'
         AND c.source_id IN (v_finance.id::text||':p1',v_finance.id::text||':p2')
       ORDER BY c.source_id,pi.id
    LOOP
      v_count := v_count+1;
      IF v_item.active IS TRUE THEN v_active_count := v_active_count+1; END IF;
      IF v_item.source_id=v_finance.id::text||':p1' THEN
        v_expected_url:=v_finance.image_url; v_expected_order:=600; v_expected_seconds:=20;
      ELSIF v_item.source_id=v_finance.id::text||':p2' THEN
        v_expected_url:=v_finance.image_url_page_2; v_expected_order:=602; v_expected_seconds:=15;
      ELSE
        v_expected_url:=NULL; v_expected_order:=NULL; v_expected_seconds:=NULL;
      END IF;
      IF v_item.playlist_id IS NULL OR v_item.source_type IS DISTINCT FROM 'finance'
         OR v_item.content_type IS DISTINCT FROM 'image'
         OR v_item.metadata #>> '{website_bridge,schema}' IS DISTINCT FROM '1'
         OR v_item.metadata #>> '{website_bridge,decision}' IS DISTINCT FROM 'approved'
         OR v_item.metadata #>> '{website_bridge,pilot_code}' IS DISTINCT FROM 'MJHK-6A1CCCFD7F842D6F'
         OR v_item.metadata #>> '{website_bridge,source_url}' IS DISTINCT FROM v_expected_url
         OR v_item.storage_bucket IS DISTINCT FROM 'tv-content'
         OR v_item.storage_url IS NOT NULL OR v_item.storage_path IS NULL
         OR v_item.storage_path NOT LIKE 'cms-slideshow/%/website-bridge/finance/%'
         OR NOT EXISTS (SELECT 1 FROM storage.objects o
                        WHERE o.bucket_id='tv-content' AND o.name=v_item.storage_path)
         OR v_item.device_scope IS DISTINCT FROM 'selected'
         OR v_item.sort_order IS NULL
         OR v_item.duration_seconds IS NULL OR v_item.duration_seconds NOT BETWEEN 3 AND 300
         OR (v_item.starts_at IS NOT NULL AND v_item.starts_at > pg_catalog.now())
         OR (v_item.ends_at IS NOT NULL AND v_item.ends_at <= pg_catalog.now())
         OR (SELECT count(*) FROM public.tv_playlist_items pi2
             WHERE pi2.content_id=v_item.content_id) <> 1
         OR (SELECT count(*) FROM public.tv_playlist_item_devices rel
             WHERE rel.playlist_item_id=v_item.playlist_id) <> 1
         OR NOT EXISTS (SELECT 1 FROM public.tv_playlist_item_devices rel
             WHERE rel.playlist_item_id=v_item.playlist_id AND rel.device_id=v_pilot.id)
      THEN
        v_fail := v_fail || pg_catalog.jsonb_build_array('finance_item_invalid:'||v_item.source_id);
      END IF;
      IF (v_item.active IS TRUE AND v_item.content_status IS DISTINCT FROM 'published') OR
         (v_item.active IS DISTINCT FROM true AND v_item.content_status IS DISTINCT FROM 'draft') THEN
        v_fail := v_fail || pg_catalog.jsonb_build_array('finance_status_mismatch:'||v_item.source_id);
      END IF;
      v_rows := v_rows || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
         'source_id',v_item.source_id,'content_id',v_item.content_id,
         'playlist_id',v_item.playlist_id,'content_status',v_item.content_status,
         'active',v_item.active,'sort_order',v_item.sort_order,'duration_seconds',v_item.duration_seconds,
         'private_object_exists',EXISTS(SELECT 1 FROM storage.objects o
           WHERE o.bucket_id='tv-content' AND o.name=v_item.storage_path)
      ));
    END LOOP;
  END IF;
  IF v_count<>2 THEN v_fail:=v_fail||'"finance_page_count_not_two"'::jsonb; END IF;
  IF v_count=2 AND NOT EXISTS (
    SELECT 1 FROM public.tv_playlist_items p1 JOIN public.tv_content c1 ON c1.id=p1.content_id
    JOIN public.tv_playlist_items p2 ON p2.sort_order>p1.sort_order AND p2.priority=p1.priority
    JOIN public.tv_content c2 ON c2.id=p2.content_id
    WHERE c1.source_type='finance' AND c1.source_id=v_finance.id::text||':p1'
      AND c2.source_type='finance' AND c2.source_id=v_finance.id::text||':p2'
  ) THEN v_fail:=v_fail||'"finance_page_order_invalid"'::jsonb; END IF;
  IF v_active_count NOT IN (0,2) THEN v_fail:=v_fail||'"partial_activation_forbidden"'::jsonb; END IF;
  SELECT count(*) INTO v_other_active_count
    FROM public.tv_playlist_items pi JOIN public.tv_content c ON c.id=pi.content_id
    WHERE pi.active=true AND c.source_type IN ('finance','agenda')
      AND (v_finance.id IS NULL OR c.source_id NOT IN (v_finance.id::text||':p1',v_finance.id::text||':p2'));
  -- M2B2 permits independently approved agenda and manual content; old finance is excluded by publisher.

  IF v_pilot.desired_revision_id IS NOT NULL THEN
    SELECT COALESCE(pg_catalog.jsonb_array_length(
      CASE WHEN pg_catalog.jsonb_typeof(snapshot->'playlist_items')='array'
        THEN snapshot->'playlist_items' ELSE '[]'::jsonb END),0)
      INTO v_snapshot_item_count FROM public.tv_config_revisions
      WHERE id=v_pilot.desired_revision_id;
  END IF;
  IF v_pilot.desired_revision_id IS NOT NULL AND v_finance.id IS NOT NULL THEN
    SELECT r.snapshot INTO v_snapshot FROM public.tv_config_revisions r
    WHERE r.id=v_pilot.desired_revision_id AND r.status='draft'
      AND r.change_summary->>'mode'='pilot' AND r.change_summary->>'device_code'=v_pilot.device_code
      AND r.change_summary->>'is_global_publication'='false' AND r.snapshot->>'target_device_id'=v_pilot.id::text
      AND r.snapshot->>'target_device_code'=v_pilot.device_code;
    IF v_snapshot IS NULL THEN v_fail:=v_fail||'"pilot_snapshot_target_invalid"'::jsonb; END IF;
    SELECT count(*) INTO v_current_finance_count
    FROM jsonb_array_elements(COALESCE(v_snapshot->'playlist_items','[]'::jsonb)) i
    WHERE i->>'content_id' IN (SELECT c.id::text FROM public.tv_content c WHERE c.source_type='finance'
      AND c.source_id IN (v_finance.id::text||':p1',v_finance.id::text||':p2'));
    SELECT count(*) INTO v_matches FROM jsonb_array_elements(v_rows) x
    WHERE (SELECT count(*) FROM jsonb_array_elements(COALESCE(v_snapshot->'playlist_items','[]'::jsonb)) i
      WHERE i->>'id'=x->>'playlist_id' AND i->>'content_id'=x->>'content_id'
        AND i#>>'{payload,media_content_id}'=x->>'content_id' AND i->>'type'='image'
        AND i->>'active'='true' AND i->>'device_scope'='selected'
        AND i->>'duration_seconds'=x->>'duration_seconds'
        AND (SELECT count(*) FROM jsonb_array_elements(COALESCE(v_snapshot->'playlist_item_devices','[]'::jsonb)) l
          WHERE l->>'playlist_item_id'=x->>'playlist_id')=1
        AND EXISTS (SELECT 1 FROM jsonb_array_elements(COALESCE(v_snapshot->'playlist_item_devices','[]'::jsonb)) l
          WHERE l->>'playlist_item_id'=x->>'playlist_id' AND l->>'device_id'=v_pilot.id::text)
    )=1;
  END IF;
  IF v_current_finance_count<>0 AND NOT (v_current_finance_count=2 AND v_matches=2 AND v_active_count=2)
    THEN v_fail:=v_fail||'"finance_revision_conflict"'::jsonb; END IF;
  v_finance_verified:=v_current_finance_count=2 AND v_matches=2 AND v_active_count=2
    AND jsonb_array_length(v_fail)=0;

  RETURN pg_catalog.jsonb_build_object(
    'phase','M2-B2','ready',pg_catalog.jsonb_array_length(v_fail)=0 AND v_active_count=0 AND v_current_finance_count=0,
    'activated',pg_catalog.jsonb_array_length(v_fail)=0 AND v_active_count=2 AND v_current_finance_count=0,
    'published_synced',v_finance_verified,'finance_snapshot_count',v_current_finance_count,
    'errors',v_fail,'items',v_rows,'approved_pages',v_count,
    'active_pages',v_active_count,'other_active_bridge',v_other_active_count,
    'pilot_name',v_pilot.name,'pilot_device_code',v_pilot.device_code,
    'pilot_desired_revision_id',v_pilot.desired_revision_id,
    'pilot_applied_revision_id',v_pilot.applied_revision_id,
    'tv_masjid_desired_revision_id',v_masjid.desired_revision_id,
    'tv_masjid_applied_revision_id',v_masjid.applied_revision_id,
    'global_active_revision_id',v_global,'typed_publisher',v_publisher_ready,
    'note','READ_ONLY; does not confirm Worker deployment or browser render'
  );
END;
$function$;


-- Internal helper. Not callable by anon/authenticated clients.
CREATE FUNCTION public.tv_m2b2_require_pilot()
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $fn$
DECLARE v public.tv_devices%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL OR NOT COALESCE(public.is_mjhk_admin(),false) THEN
    RAISE EXCEPTION 'ADMIN_REQUIRED';
  END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(41462,1);
  SELECT * INTO v FROM public.tv_devices WHERE device_code='MJHK-6A1CCCFD7F842D6F' FOR UPDATE;
  IF NOT FOUND OR v.enabled IS DISTINCT FROM true OR v.paired_at IS NULL
    OR v.device_token_hash IS NULL OR v.desired_revision_id IS NULL
    OR v.desired_revision_id IS DISTINCT FROM v.applied_revision_id
    OR v.name IS DISTINCT FROM 'MJHK E2E TV A'
    OR NOT EXISTS (SELECT 1 FROM public.tv_devices WHERE device_code='MJHK-634C6740AFF203D0'
      AND desired_revision_id IS NULL AND applied_revision_id IS NULL)
    OR EXISTS (SELECT 1 FROM public.tv_publication_state WHERE active_revision_id IS NOT NULL)
    OR NOT EXISTS (SELECT 1 FROM storage.buckets WHERE id='tv-content' AND public=false)
  THEN RAISE EXCEPTION 'M2B2_PILOT_SCOPE_OR_SYNC_INVALID'; END IF;
  RETURN v.id;
END; $fn$;
REVOKE ALL ON FUNCTION public.tv_m2b2_require_pilot() FROM PUBLIC,anon,authenticated;

CREATE FUNCTION public.tv_admin_m2b2_manual_playlist(
  p_content_id uuid, p_expected_updated_at timestamptz, p_enabled boolean,
  p_sort_order integer, p_confirmation text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $fn$
DECLARE
  v_device uuid;
  c public.tv_content%ROWTYPE;
  pi public.tv_playlist_items%ROWTYPE;
  v_duration integer;
  v_start timestamptz;
  v_end timestamptz;
  v_playlist uuid;
BEGIN
  IF p_confirmation IS DISTINCT FROM 'MANUAL PILOT MJHK E2E TV A' OR p_enabled IS NULL
     OR p_sort_order IS NULL OR p_sort_order NOT BETWEEN 1 AND 9999 THEN
    RAISE EXCEPTION 'M2B2_MANUAL_CONFIRMATION_OR_ORDER_INVALID';
  END IF;
  v_device:=public.tv_m2b2_require_pilot();
  SELECT * INTO c FROM public.tv_content WHERE id=p_content_id FOR UPDATE;
  IF NOT FOUND OR c.updated_at IS DISTINCT FROM p_expected_updated_at
    OR (c.source_type IS NOT NULL AND c.source_type<>'manual')
    OR c.status NOT IN ('draft','published') OR c.content_type NOT IN ('image','image_text','text')
    OR (c.status='published' AND (
      c.source_type IS DISTINCT FROM 'manual'
      OR c.metadata#>>'{pilot_library,decision}' IS DISTINCT FROM 'approved'
      OR c.metadata#>>'{pilot_library,pilot_code}' IS DISTINCT FROM 'MJHK-6A1CCCFD7F842D6F'))
    OR (c.metadata ? 'website_bridge') OR (c.metadata ? 'role')
  THEN RAISE EXCEPTION 'M2B2_MANUAL_CONTENT_INVALID_OR_CHANGED'; END IF;

  PERFORM 1 FROM public.tv_playlist_items WHERE content_id=c.id FOR UPDATE;
  IF (SELECT count(*) FROM public.tv_playlist_items WHERE content_id=c.id)>1
  THEN RAISE EXCEPTION 'M2B2_MANUAL_DUPLICATE_PLAYLIST'; END IF;
  SELECT * INTO pi FROM public.tv_playlist_items WHERE content_id=c.id;
  IF pi.id IS NOT NULL AND (pi.device_scope IS DISTINCT FROM 'selected'
    OR (SELECT count(*) FROM public.tv_playlist_item_devices l WHERE l.playlist_item_id=pi.id)<>1
    OR NOT EXISTS (SELECT 1 FROM public.tv_playlist_item_devices l
      WHERE l.playlist_item_id=pi.id AND l.device_id=v_device))
  THEN RAISE EXCEPTION 'M2B2_MANUAL_WRONG_SCOPE'; END IF;
  IF NOT p_enabled THEN
    IF pi.id IS NULL OR c.status<>'published' THEN RAISE EXCEPTION 'M2B2_MANUAL_NOT_ACTIVATED'; END IF;
    -- Keep published media immutable for historical/applied revisions.
    UPDATE public.tv_playlist_items SET active=false WHERE id=pi.id;
    RETURN jsonb_build_object('enabled',false,'content_id',c.id,'revision_created',false);
  END IF;

  v_duration:=(c.metadata->>'duration_seconds')::integer;
  IF v_duration IS NULL OR v_duration NOT BETWEEN 3 AND 300 OR nullif(btrim(c.title),'') IS NULL
    OR length(c.title)>200 OR c.storage_url IS NOT NULL
    OR (c.content_type IN ('image','image_text') AND (
       c.storage_bucket IS DISTINCT FROM 'tv-content' OR c.storage_path IS NULL
       OR c.storage_path NOT LIKE 'cms-slideshow/%' OR c.storage_path LIKE '%/website-bridge/%'
       OR c.storage_path LIKE '%/home/%'
       OR NOT EXISTS (SELECT 1 FROM storage.objects o WHERE o.bucket_id='tv-content' AND o.name=c.storage_path)))
    OR (c.content_type IN ('text','image_text') AND (
       nullif(btrim(c.metadata->>'heading'),'') IS NULL OR nullif(btrim(c.metadata->>'body'),'') IS NULL
       OR length(c.metadata->>'heading')>300 OR length(c.metadata->>'body')>4000))
    OR (c.content_type='text' AND (c.storage_path IS NOT NULL OR c.storage_bucket IS NOT NULL))
  THEN RAISE EXCEPTION 'M2B2_MANUAL_DATA_OR_STORAGE_INVALID'; END IF;
  IF NOT COALESCE((c.metadata->>'always_show')::boolean,false) THEN
    v_start:=(c.metadata->>'starts_at')::timestamptz;
    v_end:=(c.metadata->>'ends_at')::timestamptz;
    IF v_end IS NOT NULL AND (v_end<=now() OR (v_start IS NOT NULL AND v_end<=v_start))
    THEN RAISE EXCEPTION 'M2B2_MANUAL_SCHEDULE_EXPIRED_OR_INVALID'; END IF;
  END IF;
  IF c.status='draft' THEN
    UPDATE public.tv_content SET source_type='manual',status='published',
      metadata=COALESCE(metadata,'{}'::jsonb)||jsonb_build_object('pilot_library',
        jsonb_build_object('schema',1,'decision','approved','pilot_code','MJHK-6A1CCCFD7F842D6F'))
    WHERE id=c.id;
  END IF;
  IF pi.id IS NULL THEN
    INSERT INTO public.tv_playlist_items(content_id,sort_order,duration_seconds,priority,active,device_scope,starts_at,ends_at)
      VALUES(c.id,p_sort_order,v_duration,40,true,'selected',v_start,v_end) RETURNING id INTO v_playlist;
    INSERT INTO public.tv_playlist_item_devices(playlist_item_id,device_id) VALUES(v_playlist,v_device);
  ELSE
    UPDATE public.tv_playlist_items SET active=true,sort_order=p_sort_order,duration_seconds=v_duration,
      priority=40,starts_at=v_start,ends_at=v_end WHERE id=pi.id;
    v_playlist:=pi.id;
  END IF;
  RETURN jsonb_build_object('enabled',true,'content_id',c.id,'playlist_id',v_playlist,'revision_created',false);
END; $fn$;

CREATE FUNCTION public.tv_admin_m2b2_set_home(
  p_profile_id uuid,p_expected_home uuid,p_action text,p_storage_path text,
  p_duration integer,p_confirmation text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $fn$
DECLARE v_profile public.tv_display_profiles%ROWTYPE; v_id uuid; v_asset uuid;
BEGIN
  IF p_confirmation IS DISTINCT FROM 'HOME PILOT MJHK E2E TV A'
    OR p_action IS NULL OR p_action NOT IN ('keep','replace','remove')
    OR p_duration IS NULL OR p_duration NOT BETWEEN 3 AND 120 THEN
    RAISE EXCEPTION 'M2B2_HOME_INPUT_INVALID';
  END IF;
  PERFORM public.tv_m2b2_require_pilot();
  SELECT * INTO v_profile FROM public.tv_display_profiles WHERE id=p_profile_id AND is_default=true FOR UPDATE;
  IF NOT FOUND OR v_profile.home_content_id IS DISTINCT FROM p_expected_home THEN
    RAISE EXCEPTION 'M2B2_HOME_PROFILE_CHANGED';
  END IF;
  v_id:=v_profile.home_content_id;
  IF p_action='replace' THEN
    IF p_storage_path IS NULL OR p_storage_path NOT LIKE 'cms-slideshow/'||auth.uid()::text||'/home/%'
       OR p_storage_path !~ '^cms-slideshow/[0-9a-f-]{36}/home/[0-9a-f-]{36}\.(jpg|png|webp)$'
       OR NOT EXISTS (SELECT 1 FROM storage.objects o WHERE o.bucket_id='tv-content' AND o.name=p_storage_path)
       OR EXISTS (SELECT 1 FROM public.tv_content WHERE storage_bucket='tv-content' AND storage_path=p_storage_path)
    THEN RAISE EXCEPTION 'M2B2_HOME_PRIVATE_OBJECT_INVALID'; END IF;
    v_asset:=pg_catalog.gen_random_uuid();
    INSERT INTO public.tv_content(id,title,content_type,source_type,source_id,storage_bucket,storage_path,storage_url,metadata,status,created_by)
    VALUES(v_asset,'Home MJHK','image','dedicated_screen','home:'||v_asset::text,'tv-content',p_storage_path,NULL,
      jsonb_build_object('role','home_screen','pilot_code','MJHK-6A1CCCFD7F842D6F'),'published',auth.uid())
    RETURNING id INTO v_id;
  ELSIF p_action='remove' THEN v_id:=NULL;
  END IF;
  -- Never delete old asset, object or row: revisions may still need it.
  UPDATE public.tv_display_profiles SET home_content_id=v_id,home_duration_seconds=p_duration WHERE id=v_profile.id;
  RETURN jsonb_build_object('saved',true,'home_content_id',v_id,'home_duration_seconds',p_duration,'revision_created',false);
END; $fn$;

REVOKE ALL ON FUNCTION public.tv_admin_m2b2_manual_playlist(uuid,timestamptz,boolean,integer,text) FROM PUBLIC,anon;
REVOKE ALL ON FUNCTION public.tv_admin_m2b2_set_home(uuid,uuid,text,text,integer,text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.tv_admin_m2b2_manual_playlist(uuid,timestamptz,boolean,integer,text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.tv_admin_m2b2_set_home(uuid,uuid,text,text,integer,text) TO authenticated;
COMMIT;
