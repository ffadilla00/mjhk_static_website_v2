-- M2-B1. Install only. Does not activate any item, create a revision, or assign a device.
BEGIN;

CREATE OR REPLACE FUNCTION public.tv_admin_bridge_pilot_activate_agenda(
  p_content_id uuid, p_confirmation text
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $activate$
DECLARE
  v_pilot public.tv_devices%ROWTYPE;
  v_content public.tv_content%ROWTYPE;
  v_item public.tv_playlist_items%ROWTYPE;
  v_source public.kajian%ROWTYPE;
  v_end timestamptz;
BEGIN
  IF auth.uid() IS NULL OR NOT COALESCE(public.is_mjhk_admin(),false) THEN
    RAISE EXCEPTION 'agenda_admin_required';
  END IF;
  IF p_confirmation IS DISTINCT FROM 'ACTIVATE MJHK E2E TV A AGENDA' THEN
    RAISE EXCEPTION 'agenda_confirmation_required';
  END IF;
  -- Serialize with the existing pilot publisher.
  PERFORM pg_catalog.pg_advisory_xact_lock(41462,1);
  SELECT * INTO v_pilot FROM public.tv_devices
   WHERE device_code='MJHK-6A1CCCFD7F842D6F' FOR UPDATE;
  IF NOT FOUND OR v_pilot.enabled IS DISTINCT FROM true OR v_pilot.paired_at IS NULL
     OR v_pilot.device_token_hash IS NULL OR v_pilot.desired_revision_id IS NULL
     OR v_pilot.desired_revision_id IS DISTINCT FROM v_pilot.applied_revision_id THEN
    RAISE EXCEPTION 'agenda_pilot_not_ready_or_synced';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.tv_devices d
    WHERE d.device_code='MJHK-634C6740AFF203D0'
      AND d.desired_revision_id IS NULL AND d.applied_revision_id IS NULL)
    OR EXISTS (SELECT 1 FROM public.tv_publication_state WHERE active_revision_id IS NOT NULL) THEN
    RAISE EXCEPTION 'agenda_isolated_pilot_boundary_changed';
  END IF;
  SELECT * INTO v_content FROM public.tv_content WHERE id=p_content_id FOR UPDATE;
  IF NOT FOUND OR v_content.source_type IS DISTINCT FROM 'agenda'
     OR v_content.status NOT IN ('draft','published')
     OR v_content.content_type IS DISTINCT FROM 'image'
     OR v_content.metadata #>> '{website_bridge,schema}' IS DISTINCT FROM '1'
     OR v_content.metadata #>> '{website_bridge,decision}' IS DISTINCT FROM 'approved'
     OR v_content.metadata #>> '{website_bridge,pilot_code}' IS DISTINCT FROM v_pilot.device_code
     OR v_content.storage_bucket IS DISTINCT FROM 'tv-content'
     OR v_content.storage_url IS NOT NULL OR v_content.storage_path IS NULL
     OR v_content.storage_path NOT LIKE 'cms-slideshow/%/website-bridge/agenda/%'
     OR NOT EXISTS (SELECT 1 FROM storage.buckets b WHERE b.id='tv-content' AND b.public=false)
     OR NOT EXISTS (SELECT 1 FROM storage.objects o WHERE o.bucket_id='tv-content' AND o.name=v_content.storage_path) THEN
    RAISE EXCEPTION 'agenda_content_not_approved_or_private';
  END IF;

  SELECT * INTO v_source FROM public.kajian k WHERE k.id::text=v_content.source_id;
  IF NOT FOUND OR v_source.status IS DISTINCT FROM 'publish' OR v_source.tanggal IS NULL
     OR v_source.tanggal < (pg_catalog.timezone('Asia/Jakarta',pg_catalog.now()))::date
     OR v_source.tanggal::text IS DISTINCT FROM v_content.metadata #>> '{website_bridge,source_date}'
     OR v_source.poster_url IS NULL
     OR v_source.poster_url IS DISTINCT FROM v_content.metadata #>> '{website_bridge,source_url}' THEN
    RAISE EXCEPTION 'agenda_source_expired_or_changed';
  END IF;

  SELECT * INTO v_item FROM public.tv_playlist_items WHERE content_id=p_content_id FOR UPDATE;
  IF NOT FOUND OR (SELECT pg_catalog.count(*) FROM public.tv_playlist_items
       WHERE content_id=p_content_id)<>1
     OR v_item.device_scope IS DISTINCT FROM 'selected'
     OR (SELECT pg_catalog.count(*) FROM public.tv_playlist_item_devices WHERE playlist_item_id=v_item.id)<>1
     OR NOT EXISTS (SELECT 1 FROM public.tv_playlist_item_devices
       WHERE playlist_item_id=v_item.id AND device_id=v_pilot.id)
     OR v_item.duration_seconds IS NULL OR v_item.duration_seconds NOT BETWEEN 3 AND 300
     OR v_item.sort_order IS NULL OR v_item.sort_order NOT BETWEEN 1 AND 9999
     OR (v_item.active IS TRUE AND v_content.status IS DISTINCT FROM 'published')
     OR (v_item.active IS DISTINCT FROM true AND v_content.status IS DISTINCT FROM 'draft') THEN
    RAISE EXCEPTION 'agenda_playlist_scope_or_status_invalid';
  END IF;
  -- Never keep the candidate beyond the end of its agenda day (WIB).
  v_end := LEAST(COALESCE(v_item.ends_at,'infinity'::timestamptz),
    (v_source.tanggal+1)::timestamp AT TIME ZONE 'Asia/Jakarta');
  IF v_end<=pg_catalog.now() OR (v_item.starts_at IS NOT NULL AND
      (v_item.starts_at>=v_end OR v_item.starts_at>pg_catalog.now())) THEN
    RAISE EXCEPTION 'agenda_playlist_window_invalid';
  END IF;
  UPDATE public.tv_content SET status='published' WHERE id=v_content.id;
  UPDATE public.tv_playlist_items SET active=true,ends_at=v_end WHERE id=v_item.id;
  RETURN pg_catalog.jsonb_build_object(
    'activated',true,'content_id',v_content.id,'playlist_active',true,
    'target_device_code',v_pilot.device_code,'revision_created',false
  );
END;
$activate$;
REVOKE ALL ON FUNCTION public.tv_admin_bridge_pilot_activate_agenda(uuid,text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.tv_admin_bridge_pilot_activate_agenda(uuid,text) TO authenticated;

-- Apply a narrow edit to the EXACT publisher definition audited in revision 12.
-- Preserve every existing projection, permission, and device scope rule.
DO $patch$
DECLARE
  v_definition text;
  v_anchor constant text := '  -- Snapshot always stays a DRAFT for this isolated pilot.';
  v_gate constant text := $gate$  -- M2B1_PROJECTED_PLAYLIST_GUARD
  IF jsonb_array_length(v_snapshot->'playlist_items') = 0
     AND p_allow_empty_playlist IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'PILOT_PROJECTED_PLAYLIST_EMPTY';
  END IF;

$gate$;
BEGIN
  SELECT pg_catalog.pg_get_functiondef(
    pg_catalog.to_regprocedure('public.tv_admin_publish_pilot_config(text,text,boolean,jsonb)'))
    INTO v_definition;
  IF v_definition IS NULL THEN RAISE EXCEPTION 'M2B1_PUBLISHER_MISSING'; END IF;
  IF pg_catalog.strpos(v_definition,v_gate)>0 THEN RETURN; END IF;
  IF pg_catalog.md5(v_definition) <> 'c0c2419869b876566612475e6d8adb35' THEN
    RAISE EXCEPTION 'M2B1_PUBLISHER_CHANGED_SINCE_AUDIT';
  END IF;
  IF pg_catalog.strpos(v_definition,v_anchor)=0 OR
     (pg_catalog.length(v_definition)-pg_catalog.length(pg_catalog.replace(v_definition,v_anchor,'')))<>pg_catalog.length(v_anchor) THEN
    RAISE EXCEPTION 'M2B1_PUBLISHER_ANCHOR_MISMATCH';
  END IF;
  EXECUTE pg_catalog.replace(v_definition,v_anchor,v_gate||v_anchor);
END;
$patch$;
COMMIT;
