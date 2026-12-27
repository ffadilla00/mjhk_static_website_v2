-- HF02B1: install only, no source mutation, enqueue, media deletion or revision assignment.

BEGIN;

DO $audit$
DECLARE x record; fn oid;
BEGIN
  PERFORM pg_advisory_xact_lock(41462,1);
  IF to_regprocedure('public.tv_admin_m2b33b2_manual_draft_edit(uuid,timestamp with time zone,jsonb)') IS NOT NULL
    OR to_regprocedure('public.tv_admin_m2b33b2_manual_order(uuid,timestamp with time zone,integer,text,uuid,integer)') IS NOT NULL
  THEN RAISE EXCEPTION 'HF02B1_NEW_RPC_ALREADY_EXISTS'; END IF;
  FOR x IN SELECT * FROM (VALUES
    ('public.tv_admin_m2b33b2_dedicated(text,timestamp with time zone,uuid,text,text,boolean,text)','558efc6cecaee643be5c49f65d9caecc'),
    ('public.tv_admin_m2b33b2_manual_playlist(uuid,timestamp with time zone,boolean,integer,text)','2c2f4264abf9e6e1d8bb518168ee63aa'),
    ('public.tv_admin_m2b33b2_manual_save(uuid,timestamp with time zone,jsonb,integer)','a7352b370b574424c1fb2d6a8223681e'),
    ('public.tv_admin_m2b33b2_prayer_global(timestamp with time zone,jsonb)','6f1a3e05b861f4c3322cbf4adb3376cb'),
    ('public.tv_admin_m2b33b2_prayer_rules(jsonb)','ddfd8c947bf99c3b8d48bf750b5e0225'),
    ('public.tv_admin_m2b33b2_running_text(uuid,timestamp with time zone,text,jsonb)','63edb381ad909c5c6fc43ffb7aa6b6f9'),
    ('public.tv_admin_m2b33b2_set_home(uuid,uuid,text,text,integer,text)','7ab0e2e5dfc5b58f8b23f5f3d4ca1a49'),
    ('public.tv_admin_m2b33b2_theme(uuid,jsonb,jsonb)','af30fc6d19f5f6cc1767466499a58036'),
    ('public.tv_admin_m2b33b2_website_approve(text,bigint,date,timestamp with time zone,jsonb)','7891bcdc6442b4ba4e0528d97c1cfd3f')
  ) t(signature,expected_body) LOOP
    fn:=to_regprocedure(x.signature);
    IF (SELECT md5(replace(prosrc,chr(13),'')) FROM pg_proc WHERE oid=fn) IS DISTINCT FROM x.expected_body
      OR NOT EXISTS(SELECT 1 FROM pg_proc WHERE oid=fn AND prosecdef)
      OR has_function_privilege('anon',fn,'EXECUTE')
      OR has_function_privilege('service_role',fn,'EXECUTE')
      OR NOT has_function_privilege('authenticated',fn,'EXECUTE')
    THEN RAISE EXCEPTION 'HF02B1_RPC_DRIFT: %',x.signature; END IF;
  END LOOP;
  IF NOT EXISTS(SELECT 1 FROM public.tv_auto_publication_pilot
       WHERE id AND generation=handled_generation AND state IN ('idle','synced','no_change'))
     OR NOT EXISTS(SELECT 1 FROM public.tv_devices
       WHERE device_code='MJHK-6A1CCCFD7F842D6F' AND name='MJHK E2E TV A' AND enabled
         AND paired_at IS NOT NULL AND device_token_hash IS NOT NULL
         AND desired_revision_id IS NOT NULL AND desired_revision_id=applied_revision_id)
     OR NOT EXISTS(SELECT 1 FROM public.tv_devices
       WHERE device_code='MJHK-634C6740AFF203D0' AND desired_revision_id IS NULL AND applied_revision_id IS NULL)
     OR EXISTS(SELECT 1 FROM public.tv_publication_state WHERE active_revision_id IS NOT NULL)
     OR NOT EXISTS(SELECT 1 FROM storage.buckets WHERE id='tv-content' AND NOT public)
  THEN RAISE EXCEPTION 'HF02B1_PILOT_BASELINE_NOT_READY'; END IF;
END; $audit$;

CREATE OR REPLACE FUNCTION public.tv_admin_m2b33b2_manual_playlist(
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
  v_device:=public.tv_m2b33b2_require_pilot();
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
    IF pi.active IS NOT DISTINCT FROM false THEN
      RETURN jsonb_build_object('enabled',false,'changed',false,'content_id',c.id,'playlist_id',pi.id,'revision_created',false,'queue',NULL);
    END IF;
    -- Keep published media immutable for historical/applied revisions.
    UPDATE public.tv_playlist_items SET active=false WHERE id=pi.id;
    RETURN jsonb_build_object('enabled',false,'changed',true,'content_id',c.id,'playlist_id',pi.id,'revision_created',false,'queue',public.tv_m2b33b2_enqueue());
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
  -- The active playlist must already match the complete computed projection.
  -- A draft promotion, reactivation, priority/schedule repair or order edit is a real change.
  IF c.status='published' AND pi.id IS NOT NULL AND pi.active IS NOT DISTINCT FROM true
    AND pi.sort_order IS NOT DISTINCT FROM p_sort_order
    AND pi.duration_seconds IS NOT DISTINCT FROM v_duration
    AND pi.priority IS NOT DISTINCT FROM 40
    AND pi.starts_at IS NOT DISTINCT FROM v_start
    AND pi.ends_at IS NOT DISTINCT FROM v_end
  THEN
    RETURN jsonb_build_object('enabled',true,'changed',false,'content_id',c.id,'playlist_id',pi.id,'revision_created',false,'queue',NULL);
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
  RETURN jsonb_build_object('enabled',true,'changed',true,'content_id',c.id,'playlist_id',v_playlist,'revision_created',false,'queue',public.tv_m2b33b2_enqueue());
END; $fn$;

CREATE FUNCTION public.tv_admin_m2b33b2_manual_draft_edit(
  p_id uuid,p_expected_updated_at timestamptz,p_payload jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $fn$
DECLARE c public.tv_content%ROWTYPE; v public.tv_content%ROWTYPE;
  v_duration integer; v_start timestamptz; v_end timestamptz;
BEGIN
  IF auth.uid() IS NULL OR NOT COALESCE(public.is_mjhk_admin(),false) THEN
    RAISE EXCEPTION 'ADMIN_REQUIRED';
  END IF;
  -- Same serialization as promotion. Draft editing does not require an online
  -- or paired pilot, and cannot create a publication.
  PERFORM pg_catalog.pg_advisory_xact_lock(41462,1);
  IF p_id IS NULL OR p_expected_updated_at IS NULL
    OR jsonb_typeof(p_payload) IS DISTINCT FROM 'object'
    OR NOT (p_payload ?& ARRAY['title','content_type','body_text','metadata','status','storage_bucket','storage_path','storage_url'])
    OR (p_payload - ARRAY['title','content_type','body_text','metadata','status','storage_bucket','storage_path','storage_url'])<>'{}'::jsonb
  THEN RAISE EXCEPTION 'CMS_MANUAL_DRAFT_PAYLOAD_INVALID'; END IF;
  v:=jsonb_populate_record(NULL::public.tv_content,p_payload);
  IF v.status IS DISTINCT FROM 'draft' OR jsonb_typeof(v.metadata) IS DISTINCT FROM 'object'
    OR v.metadata ? 'pilot_library' OR v.metadata ? 'website_bridge' OR v.metadata ? 'role'
    OR v.storage_url IS NOT NULL OR v.content_type IS NULL
    OR v.content_type NOT IN ('image','image_text','text')
  THEN RAISE EXCEPTION 'CMS_MANUAL_DRAFT_PAYLOAD_INVALID'; END IF;
  SELECT * INTO c FROM public.tv_content WHERE id=p_id FOR UPDATE;
  IF NOT FOUND OR c.updated_at IS DISTINCT FROM p_expected_updated_at OR c.status IS DISTINCT FROM 'draft'
    OR (c.source_type IS NOT NULL AND c.source_type<>'manual')
    OR c.content_type NOT IN ('image','image_text','text')
    OR c.metadata ? 'website_bridge' OR c.metadata ? 'role' OR c.metadata ? 'pilot_library'
    OR EXISTS(SELECT 1 FROM public.tv_playlist_items WHERE content_id=c.id AND active)
    OR EXISTS(SELECT 1 FROM public.tv_state_assets WHERE content_id=c.id)
    OR EXISTS(SELECT 1 FROM public.tv_display_profiles WHERE home_content_id=c.id)
  THEN RAISE EXCEPTION 'CMS_MANUAL_DRAFT_CHANGED_OR_UNSAFE'; END IF;
  v_duration:=(v.metadata->>'duration_seconds')::integer;
  v_start:=(v.metadata->>'starts_at')::timestamptz;
  v_end:=(v.metadata->>'ends_at')::timestamptz;
  IF v_duration IS NULL OR v_duration NOT BETWEEN 3 AND 300 OR nullif(btrim(v.title),'') IS NULL
    OR length(v.title)>200
    OR jsonb_typeof(v.metadata->'fullscreen') IS DISTINCT FROM 'boolean'
    OR jsonb_typeof(v.metadata->'always_show') IS DISTINCT FROM 'boolean'
    OR (v_start IS NOT NULL AND v_end IS NOT NULL AND v_end<=v_start)
    OR (v.content_type IN ('text','image_text') AND (
      nullif(btrim(v.metadata->>'heading'),'') IS NULL OR nullif(btrim(v.metadata->>'body'),'') IS NULL
      OR length(v.metadata->>'heading')>300 OR length(v.metadata->>'body')>4000
      OR v.body_text IS DISTINCT FROM v.metadata->>'body'))
    OR (v.content_type='image' AND v.body_text IS NOT NULL)
    OR (v.content_type='text' AND (v.storage_bucket IS NOT NULL OR v.storage_path IS NOT NULL))
    OR (v.content_type IN ('image','image_text') AND (
      v.storage_bucket IS DISTINCT FROM 'tv-content' OR v.storage_path IS NULL
      OR v.storage_path NOT LIKE 'cms-slideshow/%'
      OR v.storage_path LIKE '%/website-bridge/%' OR v.storage_path LIKE '%/home/%'
      OR NOT EXISTS(SELECT 1 FROM storage.objects o WHERE o.bucket_id='tv-content' AND o.name=v.storage_path)))
  THEN RAISE EXCEPTION 'CMS_MANUAL_DRAFT_DATA_OR_STORAGE_INVALID'; END IF;
  IF v.content_type IN ('image','image_text') AND
    (v.storage_path IS DISTINCT FROM c.storage_path OR v.storage_bucket IS DISTINCT FROM c.storage_bucket)
    AND (v.storage_path NOT LIKE 'cms-slideshow/'||auth.uid()::text||'/%'
      OR EXISTS(SELECT 1 FROM public.tv_content other WHERE other.storage_bucket='tv-content' AND other.storage_path=v.storage_path))
  THEN RAISE EXCEPTION 'CMS_MANUAL_NEW_OBJECT_INVALID'; END IF;
  IF ROW(c.title,c.content_type,c.body_text,c.metadata,c.status,c.storage_bucket,c.storage_path,c.storage_url)
    IS NOT DISTINCT FROM ROW(v.title,v.content_type,v.body_text,v.metadata,v.status,v.storage_bucket,v.storage_path,v.storage_url)
  THEN
    RETURN jsonb_build_object('saved',true,'changed',false,'content_id',c.id,'updated_at',c.updated_at,'queue',NULL);
  END IF;
  -- Never delete or overwrite old storage. Draft content stays a draft.
  UPDATE public.tv_content SET title=v.title,content_type=v.content_type,body_text=v.body_text,
    metadata=v.metadata,storage_bucket=v.storage_bucket,storage_path=v.storage_path,storage_url=NULL
    WHERE id=c.id RETURNING * INTO c;
  RETURN jsonb_build_object('saved',true,'changed',true,'content_id',c.id,'updated_at',c.updated_at,'queue',NULL);
END; $fn$;

CREATE FUNCTION public.tv_admin_m2b33b2_manual_order(
  p_content_id uuid,p_expected_updated_at timestamptz,p_sort_order integer,p_confirmation text,
  p_playlist_id uuid,p_expected_sort_order integer
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $fn$
DECLARE pi public.tv_playlist_items%ROWTYPE;
BEGIN
  -- Prevent stale order-only intent from reactivating a disabled playlist or
  -- overwriting an intervening order edit. Existing RPC validates media/scope.
  PERFORM public.tv_m2b33b2_require_pilot();
  PERFORM 1 FROM public.tv_content WHERE id=p_content_id FOR UPDATE;
  SELECT * INTO pi FROM public.tv_playlist_items
    WHERE id=p_playlist_id AND content_id=p_content_id FOR UPDATE;
  IF NOT FOUND OR pi.active IS DISTINCT FROM true OR p_expected_sort_order IS NULL
    OR pi.sort_order IS DISTINCT FROM p_expected_sort_order
    OR NOT EXISTS(SELECT 1 FROM public.tv_content WHERE id=p_content_id AND status='published')
  THEN RAISE EXCEPTION 'CMS_MANUAL_PLAYLIST_CHANGED'; END IF;
  RETURN public.tv_admin_m2b33b2_manual_playlist(p_content_id,p_expected_updated_at,true,p_sort_order,p_confirmation);
END; $fn$;

REVOKE ALL ON FUNCTION public.tv_admin_m2b33b2_manual_draft_edit(uuid,timestamp with time zone,jsonb),
  public.tv_admin_m2b33b2_manual_order(uuid,timestamp with time zone,integer,text,uuid,integer) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.tv_admin_m2b33b2_manual_draft_edit(uuid,timestamp with time zone,jsonb),
  public.tv_admin_m2b33b2_manual_order(uuid,timestamp with time zone,integer,text,uuid,integer) TO authenticated;

DO $audit$
DECLARE x record; fn oid;
BEGIN
  PERFORM pg_advisory_xact_lock(41462,1);
  FOR x IN SELECT * FROM (VALUES
    ('public.tv_admin_m2b33b2_dedicated(text,timestamp with time zone,uuid,text,text,boolean,text)','558efc6cecaee643be5c49f65d9caecc'),
    ('public.tv_admin_m2b33b2_manual_playlist(uuid,timestamp with time zone,boolean,integer,text)','4c62e54d1253499058d8815d07d3583d'),
    ('public.tv_admin_m2b33b2_manual_save(uuid,timestamp with time zone,jsonb,integer)','a7352b370b574424c1fb2d6a8223681e'),
    ('public.tv_admin_m2b33b2_prayer_global(timestamp with time zone,jsonb)','6f1a3e05b861f4c3322cbf4adb3376cb'),
    ('public.tv_admin_m2b33b2_prayer_rules(jsonb)','ddfd8c947bf99c3b8d48bf750b5e0225'),
    ('public.tv_admin_m2b33b2_running_text(uuid,timestamp with time zone,text,jsonb)','63edb381ad909c5c6fc43ffb7aa6b6f9'),
    ('public.tv_admin_m2b33b2_set_home(uuid,uuid,text,text,integer,text)','7ab0e2e5dfc5b58f8b23f5f3d4ca1a49'),
    ('public.tv_admin_m2b33b2_theme(uuid,jsonb,jsonb)','af30fc6d19f5f6cc1767466499a58036'),
    ('public.tv_admin_m2b33b2_website_approve(text,bigint,date,timestamp with time zone,jsonb)','7891bcdc6442b4ba4e0528d97c1cfd3f'),
    ('public.tv_admin_m2b33b2_manual_draft_edit(uuid,timestamp with time zone,jsonb)','40ef73623c43cda470b8427f605aa854'),
    ('public.tv_admin_m2b33b2_manual_order(uuid,timestamp with time zone,integer,text,uuid,integer)','5d3c6e380e406dff5a526f1d6f445a94')
  ) t(signature,expected_body) LOOP
    fn:=to_regprocedure(x.signature);
    IF (SELECT md5(replace(prosrc,chr(13),'')) FROM pg_proc WHERE oid=fn) IS DISTINCT FROM x.expected_body
      OR NOT EXISTS(SELECT 1 FROM pg_proc WHERE oid=fn AND prosecdef)
      OR has_function_privilege('anon',fn,'EXECUTE')
      OR has_function_privilege('service_role',fn,'EXECUTE')
      OR NOT has_function_privilege('authenticated',fn,'EXECUTE')
    THEN RAISE EXCEPTION 'HF02B1_RPC_DRIFT: %',x.signature; END IF;
  END LOOP;
  IF NOT EXISTS(SELECT 1 FROM public.tv_auto_publication_pilot
       WHERE id AND generation=handled_generation AND state IN ('idle','synced','no_change'))
     OR NOT EXISTS(SELECT 1 FROM public.tv_devices
       WHERE device_code='MJHK-6A1CCCFD7F842D6F' AND name='MJHK E2E TV A' AND enabled
         AND paired_at IS NOT NULL AND device_token_hash IS NOT NULL
         AND desired_revision_id IS NOT NULL AND desired_revision_id=applied_revision_id)
     OR NOT EXISTS(SELECT 1 FROM public.tv_devices
       WHERE device_code='MJHK-634C6740AFF203D0' AND desired_revision_id IS NULL AND applied_revision_id IS NULL)
     OR EXISTS(SELECT 1 FROM public.tv_publication_state WHERE active_revision_id IS NOT NULL)
     OR NOT EXISTS(SELECT 1 FROM storage.buckets WHERE id='tv-content' AND NOT public)
  THEN RAISE EXCEPTION 'HF02B1_PILOT_BASELINE_NOT_READY'; END IF;
END; $audit$;

COMMIT;
