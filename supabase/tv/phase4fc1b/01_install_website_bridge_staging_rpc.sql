-- MJHK TV Phase 4F-C1B: safe, pilot-only website candidate staging.
-- Creates two NEW RPCs. Does not change published revisions, commands,
-- the global active pointer, Phase 4E/B3 objects, or existing data on install.
-- Run as Supabase SQL Editor administrator. Transactional DDL.
BEGIN;

CREATE OR REPLACE FUNCTION public.tv_admin_bridge_stage_draft(
  p_kind text,
  p_source_id bigint,
  p_page smallint,
  p_storage_path text,
  p_source_url text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $body$
DECLARE
  v_today date := (pg_catalog.timezone('Asia/Jakarta', pg_catalog.now()))::date;
  v_source record;
  v_source_url text;
  v_source_date date;
  v_source_key text;
  v_title text;
  v_pilot uuid;
  v_content_id uuid;
  v_content_status text;
  v_content_metadata jsonb;
  v_content_path text;
  v_content_bucket text;
  v_playlist_id uuid;
  v_playlist_active boolean;
  v_playlist_scope text;
  v_reused boolean := false;
  v_meta jsonb;
BEGIN
  IF auth.uid() IS NULL OR NOT COALESCE(public.is_mjhk_admin(), false) THEN
    RAISE EXCEPTION 'bridge_admin_required';
  END IF;
  IF p_kind IS NULL OR p_kind NOT IN ('agenda','finance') OR p_source_id IS NULL OR p_source_id < 1 OR
     (p_kind = 'agenda' AND p_page <> 1) OR p_page IS NULL OR p_page NOT IN (1,2) THEN
    RAISE EXCEPTION 'invalid_bridge_source';
  END IF;
  IF p_storage_path IS NULL OR
     p_storage_path !~ ('^cms-slideshow/' || auth.uid()::text || '/website-bridge/' || p_kind || '/' || p_source_id::text || '/p' || p_page::text || '/[0-9a-f-]{36}[.](jpg|png)$') THEN
    RAISE EXCEPTION 'invalid_bridge_storage_path';
  END IF;

  v_source_key := CASE WHEN p_kind = 'agenda' THEN p_source_id::text
                       ELSE p_source_id::text || ':p' || p_page::text END;
  -- Serialize C1B requests for one website source, including requests from two tabs.
  PERFORM pg_catalog.pg_advisory_xact_lock(406101, pg_catalog.hashtext(p_kind || ':' || v_source_key));

  SELECT d.id INTO v_pilot
    FROM public.tv_devices d
   WHERE d.device_code = 'MJHK-6A1CCCFD7F842D6F';
  IF v_pilot IS NULL THEN RAISE EXCEPTION 'pilot_device_not_found'; END IF;

  IF p_kind = 'agenda' THEN
    SELECT id,status,tanggal,judul,poster_url,updated_at INTO v_source
      FROM public.kajian WHERE id = p_source_id;
    IF NOT FOUND OR v_source.status IS DISTINCT FROM 'publish' OR
       v_source.tanggal IS NULL OR v_source.tanggal < v_today THEN
      RAISE EXCEPTION 'agenda_not_eligible';
    END IF;
    v_source_url := v_source.poster_url;
    v_source_date := v_source.tanggal;
    v_title := pg_catalog.left(COALESCE(v_source.judul,'Agenda MJHK'),120);
  ELSE
    SELECT id,status,periode_awal,periode_akhir,tanggal_publish,
           image_url,image_url_page_2,updated_at INTO v_source
      FROM public.keuangan WHERE id = p_source_id;
    IF NOT FOUND OR v_source.status IS DISTINCT FROM 'publish' OR
       v_source.periode_awal IS NULL OR v_source.periode_akhir IS NULL OR
       v_source.periode_akhir - v_source.periode_awal <> 6 OR
       v_source.periode_akhir > v_today THEN
      RAISE EXCEPTION 'finance_not_eligible';
    END IF;
    -- Only the latest completed seven-day published report can be staged.
    IF p_source_id <> (
      SELECT k.id FROM public.keuangan k
      WHERE k.status = 'publish' AND k.periode_awal IS NOT NULL
        AND k.periode_akhir IS NOT NULL
        AND k.periode_akhir - k.periode_awal = 6
        AND k.periode_akhir <= v_today
      ORDER BY k.periode_akhir DESC, k.tanggal_publish DESC NULLS LAST, k.id DESC
      LIMIT 1
    ) THEN RAISE EXCEPTION 'finance_not_latest_weekly'; END IF;
    v_source_url := CASE WHEN p_page = 1 THEN v_source.image_url ELSE v_source.image_url_page_2 END;
    v_source_date := v_source.periode_akhir;
    v_title := 'Laporan Keuangan Pekanan MJHK · Halaman ' || p_page::text;
  END IF;
  IF v_source_url IS NULL OR pg_catalog.length(v_source_url) < 12 OR
     p_source_url IS DISTINCT FROM v_source_url THEN
    RAISE EXCEPTION 'website_poster_changed_or_missing';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM storage.objects o WHERE o.bucket_id = 'tv-content'
       AND o.name = p_storage_path
  ) THEN RAISE EXCEPTION 'bridge_storage_object_missing'; END IF;

  SELECT c.id,c.status,c.metadata,c.storage_path,c.storage_bucket
  INTO v_content_id,v_content_status,v_content_metadata,v_content_path,v_content_bucket
  FROM public.tv_content c
  WHERE c.source_type = p_kind AND c.source_id = v_source_key
  FOR UPDATE;
  IF v_content_id IS NOT NULL AND (
       v_content_status IS DISTINCT FROM 'draft' OR
       v_content_metadata -> 'website_bridge' ->> 'schema' IS DISTINCT FROM '1'
     ) THEN
    RAISE EXCEPTION 'bridge_existing_content_not_owned_or_not_draft';
  END IF;

  v_reused := v_content_id IS NOT NULL
    AND v_content_metadata -> 'website_bridge' ->> 'source_url' = v_source_url
    AND v_content_bucket = 'tv-content'
    AND COALESCE(v_content_path,'') <> ''
    AND EXISTS (SELECT 1 FROM storage.objects o WHERE o.bucket_id='tv-content' AND o.name=v_content_path);

  IF NOT v_reused THEN
    v_meta := pg_catalog.jsonb_build_object(
      'duration_seconds', 15,
      'always_show', true,
      'fullscreen', true,
      'alt_text', v_title,
      'website_bridge', pg_catalog.jsonb_build_object(
        'schema', 1, 'decision', 'staged',
        'source_url', v_source_url,
        'source_date', v_source_date,
        'source_updated_at', v_source.updated_at,
        'source_key', v_source_key, 'page', p_page,
        'pilot_code', 'MJHK-6A1CCCFD7F842D6F'
      )
    );
    IF v_content_id IS NULL THEN
      INSERT INTO public.tv_content
        (title,content_type,source_type,source_id,storage_url,storage_bucket,
         storage_path,body_text,metadata,status,created_by)
      VALUES
        (v_title,'image',p_kind,v_source_key,NULL,'tv-content',p_storage_path,
         NULL,v_meta,'draft',auth.uid())
      RETURNING id INTO v_content_id;
    ELSE
      -- Immutable uploaded paths: never remove the former asset, which may be
      -- referenced by revision history. Changed posters reset review to staged.
      UPDATE public.tv_content SET title=v_title,content_type='image',
             storage_url=NULL,storage_bucket='tv-content',storage_path=p_storage_path,
             body_text=NULL,metadata=v_meta,status='draft'
       WHERE id=v_content_id;
    END IF;
  END IF;

  SELECT p.id,p.active,p.device_scope
  INTO v_playlist_id,v_playlist_active,v_playlist_scope
  FROM public.tv_playlist_items p WHERE p.content_id=v_content_id
  ORDER BY p.created_at LIMIT 1 FOR UPDATE;

  IF v_playlist_id IS NULL THEN
    INSERT INTO public.tv_playlist_items
      (content_id,sort_order,duration_seconds,priority,active,device_scope)
    VALUES
      (v_content_id, CASE WHEN p_kind='agenda' THEN 200 ELSE 600+p_page END,
       15,40,false,'selected')
    RETURNING id INTO v_playlist_id;
  ELSE
    IF v_playlist_active IS DISTINCT FROM false OR v_playlist_scope <> 'selected' OR
       EXISTS (SELECT 1 FROM public.tv_playlist_items other
               WHERE other.content_id=v_content_id AND other.id<>v_playlist_id) THEN
      RAISE EXCEPTION 'bridge_playlist_unsafe_existing';
    END IF;
  END IF;

  IF EXISTS (SELECT 1 FROM public.tv_playlist_item_devices t
             WHERE t.playlist_item_id=v_playlist_id AND t.device_id<>v_pilot) THEN
    RAISE EXCEPTION 'bridge_playlist_other_device';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.tv_playlist_item_devices t
                 WHERE t.playlist_item_id=v_playlist_id AND t.device_id=v_pilot) THEN
    INSERT INTO public.tv_playlist_item_devices (playlist_item_id,device_id)
    VALUES (v_playlist_id,v_pilot);
  END IF;

  RETURN pg_catalog.jsonb_build_object(
    'phase','4F-C1B','staged',true,'reused',v_reused,
    'content_id',v_content_id,'playlist_item_id',v_playlist_id,
    'source_type',p_kind,'source_id',v_source_key,
    'storage_path',CASE WHEN v_reused THEN v_content_path ELSE p_storage_path END,
    'content_status','draft','playlist_active',false,
    'target_device_code','MJHK-6A1CCCFD7F842D6F'
  );
END;
$body$;

CREATE OR REPLACE FUNCTION public.tv_admin_bridge_review_draft(
  p_content_id uuid,
  p_decision text,
  p_duration_seconds integer,
  p_sort_order integer
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $body$
DECLARE
  v_row record;
  v_item record;
  v_pilot uuid;
  v_origin_status text;
  v_origin_url text;
  v_origin_date date;
  v_origin_from date;
  v_original_id bigint;
  v_page smallint;
BEGIN
  IF auth.uid() IS NULL OR NOT COALESCE(public.is_mjhk_admin(), false) THEN
    RAISE EXCEPTION 'bridge_admin_required';
  END IF;
  IF p_decision IS NULL OR p_decision NOT IN ('staged','approved','excluded') OR
     p_duration_seconds IS NULL OR p_duration_seconds < 3 OR p_duration_seconds > 300 OR
     p_sort_order IS NULL OR p_sort_order < 1 OR p_sort_order > 9999 THEN
    RAISE EXCEPTION 'invalid_bridge_review_options';
  END IF;
  SELECT id INTO v_pilot FROM public.tv_devices
    WHERE device_code='MJHK-6A1CCCFD7F842D6F';
  IF v_pilot IS NULL THEN RAISE EXCEPTION 'pilot_device_not_found'; END IF;
  SELECT id,source_type,source_id,status,metadata INTO v_row
    FROM public.tv_content WHERE id=p_content_id FOR UPDATE;
  IF NOT FOUND OR v_row.source_type NOT IN ('agenda','finance') OR
     v_row.status IS DISTINCT FROM 'draft' OR
     v_row.metadata -> 'website_bridge' ->> 'schema' IS DISTINCT FROM '1' THEN
    RAISE EXCEPTION 'not_bridge_draft';
  END IF;
  -- Re-check the live website source before approving: two open tabs may
  -- otherwise approve a poster that the website admin has already replaced.
  -- Excluding is always allowed, even if the source has become stale.
  IF p_decision = 'approved' THEN
    IF v_row.source_type = 'agenda' THEN
      IF v_row.source_id !~ '^[1-9][0-9]*$' THEN RAISE EXCEPTION 'bridge_source_id_invalid'; END IF;
      v_original_id := v_row.source_id::bigint;
      SELECT status,tanggal,poster_url INTO v_origin_status,v_origin_date,v_origin_url
        FROM public.kajian WHERE id=v_original_id;
      IF NOT FOUND OR v_origin_status IS DISTINCT FROM 'publish' OR
         v_origin_date IS NULL OR v_origin_date < (pg_catalog.timezone('Asia/Jakarta',pg_catalog.now()))::date THEN
        RAISE EXCEPTION 'bridge_approval_agenda_expired_or_unpublished';
      END IF;
    ELSE
      IF v_row.source_id !~ '^[1-9][0-9]*:p[12]$' THEN RAISE EXCEPTION 'bridge_source_id_invalid'; END IF;
      v_original_id := pg_catalog.split_part(v_row.source_id,':',1)::bigint;
      v_page := pg_catalog.right(v_row.source_id,1)::smallint;
      SELECT status,periode_awal,periode_akhir,
             CASE WHEN v_page=1 THEN image_url ELSE image_url_page_2 END
      INTO v_origin_status,v_origin_from,v_origin_date,v_origin_url
      FROM public.keuangan WHERE id=v_original_id;
      IF NOT FOUND OR v_origin_status IS DISTINCT FROM 'publish' OR
         v_origin_from IS NULL OR v_origin_date IS NULL OR
         v_origin_date-v_origin_from<>6 OR
         v_origin_date>(pg_catalog.timezone('Asia/Jakarta',pg_catalog.now()))::date OR
         v_original_id <> (
            SELECT k.id FROM public.keuangan k WHERE k.status='publish'
             AND k.periode_awal IS NOT NULL AND k.periode_akhir IS NOT NULL
             AND k.periode_akhir-k.periode_awal=6
             AND k.periode_akhir<=(pg_catalog.timezone('Asia/Jakarta',pg_catalog.now()))::date
             ORDER BY k.periode_akhir DESC,k.tanggal_publish DESC NULLS LAST,k.id DESC LIMIT 1
         ) THEN RAISE EXCEPTION 'bridge_approval_finance_not_latest'; END IF;
    END IF;
    IF v_origin_url IS DISTINCT FROM v_row.metadata->'website_bridge'->>'source_url' THEN
      RAISE EXCEPTION 'bridge_approval_source_poster_changed';
    END IF;
  END IF;
  SELECT id,active,device_scope INTO v_item
    FROM public.tv_playlist_items WHERE content_id=p_content_id
    LIMIT 1 FOR UPDATE;
  IF NOT FOUND OR v_item.active IS DISTINCT FROM false OR v_item.device_scope <> 'selected' OR
     (SELECT pg_catalog.count(*) FROM public.tv_playlist_item_devices x
       WHERE x.playlist_item_id=v_item.id) <> 1 OR
     NOT EXISTS (SELECT 1 FROM public.tv_playlist_item_devices x
       WHERE x.playlist_item_id=v_item.id AND x.device_id=v_pilot) THEN
    RAISE EXCEPTION 'bridge_review_target_not_safe';
  END IF;
  UPDATE public.tv_content SET metadata =
    pg_catalog.jsonb_set(
      pg_catalog.jsonb_set(metadata,'{website_bridge,decision}',pg_catalog.to_jsonb(p_decision),true),
      '{duration_seconds}',pg_catalog.to_jsonb(p_duration_seconds),true
    )
  WHERE id=p_content_id;
  UPDATE public.tv_playlist_items
     SET duration_seconds=p_duration_seconds,sort_order=p_sort_order
   WHERE id=v_item.id AND active=false AND device_scope='selected';
  RETURN pg_catalog.jsonb_build_object(
    'phase','4F-C1B','review_saved',true,'content_id',p_content_id,
    'decision',p_decision,'duration_seconds',p_duration_seconds,
    'sort_order',p_sort_order,'playlist_active',false,
    'target_device_code','MJHK-6A1CCCFD7F842D6F'
  );
END;
$body$;

REVOKE ALL ON FUNCTION public.tv_admin_bridge_stage_draft(text,bigint,smallint,text,text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.tv_admin_bridge_stage_draft(text,bigint,smallint,text,text) FROM anon;
GRANT EXECUTE ON FUNCTION public.tv_admin_bridge_stage_draft(text,bigint,smallint,text,text) TO authenticated;
REVOKE ALL ON FUNCTION public.tv_admin_bridge_review_draft(uuid,text,integer,integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.tv_admin_bridge_review_draft(uuid,text,integer,integer) FROM anon;
GRANT EXECUTE ON FUNCTION public.tv_admin_bridge_review_draft(uuid,text,integer,integer) TO authenticated;

COMMIT;
