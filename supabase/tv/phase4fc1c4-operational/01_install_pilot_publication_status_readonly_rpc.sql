-- MJHK TV 4F-C1C.4 Operational UI status hotfix.
-- INSTALL: creates ONE read-only, admin-guarded status RPC. No table/data updates.
-- Does not replace the existing C1C.4 release gate, activate, cancel, publisher, or sync RPCs.
BEGIN;

CREATE OR REPLACE FUNCTION public.tv_admin_bridge_pilot_publication_status()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $publication$
DECLARE
  v_pilot public.tv_devices%ROWTYPE;
  v_masjid public.tv_devices%ROWTYPE;
  v_rev public.tv_config_revisions%ROWTYPE;
  v_finance public.keuangan%ROWTYPE;
  v_item record;
  v_snapshot jsonb := '[]'::jsonb;
  v_global uuid;
  v_errors jsonb := '[]'::jsonb;
  v_detail jsonb := '[]'::jsonb;
  v_page integer;
  v_expected_key text;
  v_expected_url text;
  v_expected_order integer;
  v_expected_duration integer;
  v_row_count integer;
  v_match_count integer;
  v_complete boolean := false;
BEGIN
  IF auth.uid() IS NULL OR NOT COALESCE(public.is_mjhk_admin(),false) THEN
    RAISE EXCEPTION 'pilot_publication_status_admin_required';
  END IF;

  SELECT * INTO v_pilot FROM public.tv_devices
   WHERE device_code='MJHK-6A1CCCFD7F842D6F';
  SELECT * INTO v_masjid FROM public.tv_devices
   WHERE device_code='MJHK-634C6740AFF203D0';
  SELECT active_revision_id INTO v_global
   FROM public.tv_publication_state LIMIT 1;

  IF v_pilot.id IS NULL OR v_pilot.enabled IS DISTINCT FROM true
     OR v_pilot.paired_at IS NULL THEN
    v_errors := v_errors || '"pilot_unavailable"'::jsonb;
  ELSIF v_pilot.desired_revision_id IS NULL OR
        v_pilot.desired_revision_id IS DISTINCT FROM v_pilot.applied_revision_id THEN
    v_errors := v_errors || '"revision_not_synced"'::jsonb;
  END IF;
  IF v_masjid.id IS NULL OR v_masjid.desired_revision_id IS NOT NULL
     OR v_masjid.applied_revision_id IS NOT NULL THEN
    v_errors := v_errors || '"tv_masjid_modified"'::jsonb;
  END IF;
  IF v_global IS NOT NULL THEN
    v_errors := v_errors || '"global_publication_modified"'::jsonb;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM storage.buckets b WHERE b.id='tv-content' AND b.public=false) THEN
    v_errors := v_errors || '"private_storage_bucket_unavailable"'::jsonb;
  END IF;

  IF v_pilot.desired_revision_id IS NOT NULL THEN
    SELECT * INTO v_rev FROM public.tv_config_revisions
      WHERE id=v_pilot.desired_revision_id;
  END IF;
  IF v_rev.id IS NULL OR v_rev.status IS DISTINCT FROM 'draft'
     OR v_rev.change_summary->>'mode' IS DISTINCT FROM 'pilot'
     OR v_rev.snapshot->>'pilot_playlist_contract' IS DISTINCT FROM '4F-C1C3' THEN
    v_errors := v_errors || '"pilot_revision_contract_invalid"'::jsonb;
  END IF;

  IF pg_catalog.jsonb_typeof(v_rev.snapshot->'playlist_items')='array' THEN
    v_snapshot := v_rev.snapshot->'playlist_items';
  END IF;
  IF pg_catalog.jsonb_array_length(v_snapshot)<>2 THEN
    v_errors := v_errors || '"revision_must_contain_exactly_two_items"'::jsonb;
  END IF;

  SELECT * INTO v_finance FROM public.keuangan f
   WHERE f.status='publish' AND f.periode_awal IS NOT NULL
     AND f.periode_akhir IS NOT NULL AND f.periode_akhir-f.periode_awal=6
     AND f.periode_akhir <= (pg_catalog.timezone('Asia/Jakarta',pg_catalog.now()))::date
   ORDER BY f.periode_akhir DESC, f.tanggal_publish DESC NULLS LAST, f.id DESC LIMIT 1;
  IF v_finance.id IS NULL OR v_finance.image_url IS NULL
     OR v_finance.image_url_page_2 IS NULL THEN
    v_errors := v_errors || '"current_weekly_finance_not_available"'::jsonb;
  ELSE
    FOR v_page IN 1..2 LOOP
      v_expected_key := v_finance.id::text || ':p' || v_page::text;
      IF v_page=1 THEN
        v_expected_url := v_finance.image_url;
        v_expected_order := 600;
        v_expected_duration := 20;
      ELSE
        v_expected_url := v_finance.image_url_page_2;
        v_expected_order := 602;
        v_expected_duration := 15;
      END IF;
      SELECT COUNT(*) INTO v_row_count
        FROM public.tv_content c
        JOIN public.tv_playlist_items pi ON pi.content_id=c.id
        WHERE c.source_type='finance' AND c.source_id=v_expected_key;
      IF v_row_count<>1 THEN
        v_errors := v_errors || pg_catalog.jsonb_build_array('bridge_rows_invalid:'||v_expected_key);
        CONTINUE;
      END IF;
      SELECT c.id AS content_id,c.content_type,c.status AS content_status,c.storage_bucket,
             c.storage_path,c.storage_url,c.metadata,pi.id AS playlist_id,pi.active,
             pi.device_scope,pi.sort_order,pi.duration_seconds,pi.starts_at,pi.ends_at
        INTO v_item
        FROM public.tv_content c
        JOIN public.tv_playlist_items pi ON pi.content_id=c.id
        WHERE c.source_type='finance' AND c.source_id=v_expected_key;
      IF v_item.content_type IS DISTINCT FROM 'image'
         OR v_item.content_status IS DISTINCT FROM 'published'
         OR v_item.active IS DISTINCT FROM true
         OR v_item.device_scope IS DISTINCT FROM 'selected'
         OR v_item.sort_order IS DISTINCT FROM v_expected_order
         OR v_item.duration_seconds IS DISTINCT FROM v_expected_duration
         OR (v_item.starts_at IS NOT NULL AND v_item.starts_at>pg_catalog.now())
         OR (v_item.ends_at IS NOT NULL AND v_item.ends_at<=pg_catalog.now())
         OR v_item.storage_bucket IS DISTINCT FROM 'tv-content'
         OR v_item.storage_url IS NOT NULL OR v_item.storage_path IS NULL
         OR v_item.storage_path NOT LIKE 'cms-slideshow/%/website-bridge/finance/%'
         OR v_item.metadata #>> '{website_bridge,decision}' IS DISTINCT FROM 'approved'
         OR v_item.metadata #>> '{website_bridge,pilot_code}' IS DISTINCT FROM 'MJHK-6A1CCCFD7F842D6F'
         OR v_item.metadata #>> '{website_bridge,source_url}' IS DISTINCT FROM v_expected_url
         OR NOT EXISTS(SELECT 1 FROM storage.objects o
                       WHERE o.bucket_id='tv-content' AND o.name=v_item.storage_path)
         OR (SELECT COUNT(*) FROM public.tv_playlist_item_devices rel
             WHERE rel.playlist_item_id=v_item.playlist_id)<>1
         OR NOT EXISTS(SELECT 1 FROM public.tv_playlist_item_devices rel
             WHERE rel.playlist_item_id=v_item.playlist_id AND rel.device_id=v_pilot.id)
      THEN
        v_errors := v_errors || pg_catalog.jsonb_build_array('bridge_item_not_verified:'||v_expected_key);
      END IF;
      SELECT COUNT(*) INTO v_match_count
        FROM pg_catalog.jsonb_array_elements(v_snapshot) snap(value)
       WHERE snap.value->>'id'=v_item.playlist_id::text
         AND snap.value->>'content_id'=v_item.content_id::text
         AND snap.value->'payload'->>'media_content_id'=v_item.content_id::text
         AND snap.value->>'type'='image'
         AND snap.value->>'sort_order'=v_expected_order::text
         AND snap.value->>'duration_seconds'=v_expected_duration::text;
      -- sort_order might be intentionally omitted from the adapter-facing snapshot.
      -- If so, confirm ordering using array position instead of incorrectly declaring success.
      IF v_match_count<>1 AND NOT EXISTS (
        SELECT 1 FROM pg_catalog.jsonb_array_elements(v_snapshot) sk(value)
          WHERE sk.value ? 'sort_order'
      ) THEN
        SELECT COUNT(*) INTO v_match_count
          FROM pg_catalog.jsonb_array_elements(v_snapshot) WITH ORDINALITY AS snap(value,pos)
         WHERE snap.value->>'id'=v_item.playlist_id::text
           AND snap.value->>'content_id'=v_item.content_id::text
           AND snap.value->'payload'->>'media_content_id'=v_item.content_id::text
           AND snap.value->>'type'='image'
           AND snap.value->>'duration_seconds'=v_expected_duration::text
           AND snap.pos=v_page;
      END IF;
      IF v_match_count<>1 THEN
        v_errors := v_errors || pg_catalog.jsonb_build_array('snapshot_item_mismatch:'||v_expected_key);
      END IF;
      v_detail := v_detail || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
        'source_id',v_expected_key,'content_id',v_item.content_id,
        'playlist_id',v_item.playlist_id,'order',v_expected_order,
        'duration',v_expected_duration,'snapshot_match',v_match_count=1
      ));
    END LOOP;
  END IF;

  v_complete := pg_catalog.jsonb_array_length(v_errors)=0;
  RETURN pg_catalog.jsonb_build_object(
    'phase','4F-C1C.4-OPERATIONAL',
    'read_only',true,
    'published_synced',v_complete,
    'revision_id',v_rev.id,
    'revision_number',v_rev.revision_number,
    'validated_items',v_detail,
    'errors',v_errors,
    'pilot_device_code','MJHK-6A1CCCFD7F842D6F',
    'tv_masjid_unchanged',v_masjid.id IS NOT NULL AND
       v_masjid.desired_revision_id IS NULL AND v_masjid.applied_revision_id IS NULL,
    'global_active_unchanged',v_global IS NULL
  );
END;
$publication$;

REVOKE ALL ON FUNCTION public.tv_admin_bridge_pilot_publication_status() FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.tv_admin_bridge_pilot_publication_status() TO authenticated;
COMMIT;
