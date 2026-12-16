-- MJHK TV Phase 4F-C1C.4: controlled two-page finance pilot activation.
-- INSTALL ONLY: create 3 admin-only functions; no content, playlist, device, revision or command writes during installation.
-- The live Worker C1C2 must be deployed and tested separately BEFORE activation.
BEGIN;

CREATE OR REPLACE FUNCTION public.tv_admin_bridge_pilot_release_gate()
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $gate$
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
BEGIN
  IF auth.uid() IS NULL OR NOT COALESCE(public.is_mjhk_admin(),false) THEN
    RAISE EXCEPTION 'pilot_release_admin_required';
  END IF;

  SELECT * INTO v_pilot FROM public.tv_devices
    WHERE device_code='MJHK-6A1CCCFD7F842D6F';
  SELECT * INTO v_masjid FROM public.tv_devices
    WHERE device_code='MJHK-634C6740AFF203D0';
  SELECT active_revision_id INTO v_global FROM public.tv_publication_state LIMIT 1;

  IF v_pilot.id IS NULL OR v_pilot.enabled IS DISTINCT FROM true OR v_pilot.paired_at IS NULL THEN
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
         OR v_item.sort_order IS DISTINCT FROM v_expected_order
         OR v_item.duration_seconds IS DISTINCT FROM v_expected_seconds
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
  IF v_active_count NOT IN (0,2) THEN v_fail:=v_fail||'"partial_activation_forbidden"'::jsonb; END IF;
  SELECT count(*) INTO v_other_active_count
    FROM public.tv_playlist_items pi JOIN public.tv_content c ON c.id=pi.content_id
    WHERE pi.active=true AND c.source_type IN ('finance','agenda')
      AND (v_finance.id IS NULL OR c.source_id NOT IN (v_finance.id::text||':p1',v_finance.id::text||':p2'));
  IF v_other_active_count<>0 THEN v_fail:=v_fail||'"other_bridge_playlist_active"'::jsonb; END IF;

  IF v_pilot.desired_revision_id IS NOT NULL THEN
    SELECT COALESCE(pg_catalog.jsonb_array_length(
      CASE WHEN pg_catalog.jsonb_typeof(snapshot->'playlist_items')='array'
        THEN snapshot->'playlist_items' ELSE '[]'::jsonb END),0)
      INTO v_snapshot_item_count FROM public.tv_config_revisions
      WHERE id=v_pilot.desired_revision_id;
  END IF;
  IF COALESCE(v_snapshot_item_count,0)<>0 THEN v_fail:=v_fail||'"current_pilot_revision_has_playlist"'::jsonb; END IF;

  RETURN pg_catalog.jsonb_build_object(
    'phase','4F-C1C.4','ready',pg_catalog.jsonb_array_length(v_fail)=0 AND v_active_count=0,
    'activated',pg_catalog.jsonb_array_length(v_fail)=0 AND v_active_count=2,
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
$gate$;

CREATE OR REPLACE FUNCTION public.tv_admin_bridge_pilot_activate_finance(
  p_expected_revision_id uuid,p_confirmation text
)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $activate$
DECLARE
  v_pilot public.tv_devices%ROWTYPE;
  v_finance public.keuangan%ROWTYPE;
  v_gate jsonb;
  v_count integer;
  v_ids uuid[];
BEGIN
  IF auth.uid() IS NULL OR NOT COALESCE(public.is_mjhk_admin(),false) THEN
    RAISE EXCEPTION 'pilot_release_admin_required';
  END IF;
  IF p_confirmation IS DISTINCT FROM 'ACTIVATE MJHK E2E TV A FINANCE 2 PAGES' THEN
    RAISE EXCEPTION 'pilot_release_confirmation_invalid';
  END IF;
  -- Same advisory key as the locked pilot publisher. Prevent concurrent publish/activation.
  PERFORM pg_catalog.pg_advisory_xact_lock(41462,1);
  SELECT * INTO v_pilot FROM public.tv_devices WHERE device_code='MJHK-6A1CCCFD7F842D6F' FOR UPDATE;
  IF NOT FOUND OR p_expected_revision_id IS NULL OR
    v_pilot.desired_revision_id IS DISTINCT FROM p_expected_revision_id OR
    v_pilot.applied_revision_id IS DISTINCT FROM p_expected_revision_id THEN
    RAISE EXCEPTION 'pilot_revision_changed_no_activation';
  END IF;
  SELECT * INTO v_finance FROM public.keuangan f WHERE f.status='publish'
    AND f.periode_awal IS NOT NULL AND f.periode_akhir IS NOT NULL
    AND f.periode_akhir-f.periode_awal=6
    AND f.periode_akhir<=(pg_catalog.timezone('Asia/Jakarta',pg_catalog.now()))::date
    ORDER BY f.periode_akhir DESC,f.tanggal_publish DESC NULLS LAST,f.id DESC LIMIT 1
    FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'latest_weekly_finance_missing'; END IF;
  -- Block concurrent C1B edits on both target content and playlist rows.
  PERFORM 1 FROM public.tv_content c WHERE c.source_type='finance'
    AND c.source_id IN (v_finance.id::text||':p1',v_finance.id::text||':p2') FOR UPDATE;
  PERFORM 1 FROM public.tv_playlist_items pi JOIN public.tv_content c ON c.id=pi.content_id
    WHERE c.source_type='finance' AND c.source_id IN (v_finance.id::text||':p1',v_finance.id::text||':p2')
    FOR UPDATE OF pi;
  v_gate := public.tv_admin_bridge_pilot_release_gate();
  IF v_gate->>'ready' IS DISTINCT FROM 'true' THEN
    RAISE EXCEPTION 'pilot_release_preflight_blocked: %',v_gate->'errors';
  END IF;
  SELECT pg_catalog.array_agg(c.id ORDER BY c.source_id) INTO v_ids FROM public.tv_content c
    WHERE c.source_type='finance' AND c.source_id IN (v_finance.id::text||':p1',v_finance.id::text||':p2');
  UPDATE public.tv_content SET status='published' WHERE id = ANY(v_ids) AND status='draft';
  GET DIAGNOSTICS v_count = ROW_COUNT;
  IF v_count<>2 THEN RAISE EXCEPTION 'pilot_release_content_update_incomplete'; END IF;
  UPDATE public.tv_playlist_items SET active=true
   WHERE content_id=ANY(v_ids) AND active=false AND device_scope='selected';
  GET DIAGNOSTICS v_count=ROW_COUNT;
  IF v_count<>2 THEN RAISE EXCEPTION 'pilot_release_playlist_update_incomplete'; END IF;
  RETURN pg_catalog.jsonb_build_object('phase','4F-C1C.4','activated',true,
      'pilot_device_code',v_pilot.device_code,'content_ids',pg_catalog.to_jsonb(v_ids),
      'items_activated',2,'revision_created',false,'sync_enqueued',false,
      'expected_revision_id',p_expected_revision_id,'global_active_revision_unchanged',true,
      'tv_masjid_unchanged',true);
END;
$activate$;

CREATE OR REPLACE FUNCTION public.tv_admin_bridge_pilot_cancel_activation(
  p_expected_revision_id uuid,p_confirmation text
)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $cancel$
DECLARE
  v_pilot public.tv_devices%ROWTYPE;
  v_finance public.keuangan%ROWTYPE;
  v_gate jsonb;
  v_ids uuid[];
  v_count integer;
BEGIN
  IF auth.uid() IS NULL OR NOT COALESCE(public.is_mjhk_admin(),false) THEN
    RAISE EXCEPTION 'pilot_release_admin_required';
  END IF;
  IF p_confirmation IS DISTINCT FROM 'CANCEL MJHK E2E TV A FINANCE BEFORE PUBLISH' THEN
    RAISE EXCEPTION 'pilot_cancel_confirmation_invalid';
  END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(41462,1);
  SELECT * INTO v_pilot FROM public.tv_devices WHERE device_code='MJHK-6A1CCCFD7F842D6F' FOR UPDATE;
  IF NOT FOUND OR p_expected_revision_id IS NULL OR
     v_pilot.desired_revision_id IS DISTINCT FROM p_expected_revision_id OR
     v_pilot.applied_revision_id IS DISTINCT FROM p_expected_revision_id THEN
    RAISE EXCEPTION 'pilot_already_published_or_revision_changed';
  END IF;
  SELECT * INTO v_finance FROM public.keuangan WHERE status='publish'
    AND periode_awal IS NOT NULL AND periode_akhir IS NOT NULL
    AND periode_akhir-periode_awal=6
    AND periode_akhir<=(pg_catalog.timezone('Asia/Jakarta',pg_catalog.now()))::date
    ORDER BY periode_akhir DESC,tanggal_publish DESC NULLS LAST,id DESC LIMIT 1 FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'latest_weekly_finance_missing'; END IF;
  PERFORM 1 FROM public.tv_content WHERE source_type='finance'
    AND source_id IN (v_finance.id::text||':p1',v_finance.id::text||':p2') FOR UPDATE;
  PERFORM 1 FROM public.tv_playlist_items pi JOIN public.tv_content c ON c.id=pi.content_id
    WHERE c.source_type='finance' AND c.source_id IN (v_finance.id::text||':p1',v_finance.id::text||':p2') FOR UPDATE OF pi;
  v_gate := public.tv_admin_bridge_pilot_release_gate();
  IF v_gate->>'activated' IS DISTINCT FROM 'true' THEN
    RAISE EXCEPTION 'pilot_not_in_safe_pre_publish_activation_state: %',v_gate->'errors';
  END IF;
  SELECT pg_catalog.array_agg(c.id ORDER BY c.source_id) INTO v_ids FROM public.tv_content c
    WHERE c.source_type='finance' AND c.source_id IN (v_finance.id::text||':p1',v_finance.id::text||':p2');
  UPDATE public.tv_playlist_items SET active=false
    WHERE content_id=ANY(v_ids) AND active=true AND device_scope='selected';
  GET DIAGNOSTICS v_count=ROW_COUNT;
  IF v_count<>2 THEN RAISE EXCEPTION 'pilot_cancel_playlist_update_incomplete'; END IF;
  UPDATE public.tv_content SET status='draft' WHERE id=ANY(v_ids) AND status='published';
  GET DIAGNOSTICS v_count=ROW_COUNT;
  IF v_count<>2 THEN RAISE EXCEPTION 'pilot_cancel_content_update_incomplete'; END IF;
  RETURN pg_catalog.jsonb_build_object('phase','4F-C1C.4','cancelled',true,
    'pilot_device_code',v_pilot.device_code,'items_deactivated',2,
    'revision_changed',false,'tv_masjid_unchanged',true,'global_active_unchanged',true);
END;
$cancel$;

REVOKE ALL ON FUNCTION public.tv_admin_bridge_pilot_release_gate() FROM PUBLIC,anon;
REVOKE ALL ON FUNCTION public.tv_admin_bridge_pilot_activate_finance(uuid,text) FROM PUBLIC,anon;
REVOKE ALL ON FUNCTION public.tv_admin_bridge_pilot_cancel_activation(uuid,text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.tv_admin_bridge_pilot_release_gate() TO authenticated;
GRANT EXECUTE ON FUNCTION public.tv_admin_bridge_pilot_activate_finance(uuid,text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.tv_admin_bridge_pilot_cancel_activation(uuid,text) TO authenticated;
COMMIT;
