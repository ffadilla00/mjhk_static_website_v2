-- M2-B3.3B.2: atomic CMS source save + pilot queue. No operational data writes on install.
BEGIN;
DO $audit$
DECLARE x record;
BEGIN
  -- These exact deployed hashes were verified in B1 UAT.
  FOR x IN SELECT * FROM (VALUES
    ('public.tv_admin_pilot_preflight(text,boolean)','8587070a4cd915a73b7875fd9b15fade'),
    ('public.tv_admin_publish_pilot_config(text,text,boolean,jsonb)','df4b854e0983a7162a49460717a8e4f9'),
    ('public.tv_admin_queue_pilot_sync_now(text,uuid)','cccbcb7371ddf877b2a52242073240c6'),
    ('public.tv_guard_active_sync_now_insert()','72e8ad31bc5051cda1887fe7e73f9eff')
  ) t(signature,hash) LOOP
    IF md5(pg_get_functiondef(to_regprocedure(x.signature))) IS DISTINCT FROM x.hash
    THEN RAISE EXCEPTION 'M2B33B2_BASELINE_DRIFT: %',x.signature; END IF;
  END LOOP;
  IF to_regprocedure('public.tv_admin_auto_publication_request(text)') IS NULL
    OR to_regprocedure('public.tv_m2b33b_auto_prepare()') IS NULL
    OR to_regprocedure('public.tv_m2b33b_auto_commit(bigint,uuid,text)') IS NULL
    OR to_regprocedure('public.tv_m2b33b_build_snapshot_internal()') IS NULL
    OR position('d.desired_revision_id IS DISTINCT FROM d.applied_revision_id' IN pg_get_functiondef('public.tv_m2b33b_auto_prepare()'::regprocedure))=0
    OR position('d.applied_revision_id IS DISTINCT FROM p_base_revision_id' IN pg_get_functiondef('public.tv_m2b33b_auto_commit(bigint,uuid,text)'::regprocedure))=0
    OR NOT EXISTS (SELECT 1 FROM public.tv_auto_publication_pilot WHERE id AND generation=handled_generation AND state IN ('idle','synced','no_change'))
    OR NOT EXISTS (SELECT 1 FROM public.tv_devices WHERE device_code='MJHK-6A1CCCFD7F842D6F'
        AND name='MJHK E2E TV A' AND enabled AND paired_at IS NOT NULL AND device_token_hash IS NOT NULL
        AND desired_revision_id IS NOT NULL AND desired_revision_id=applied_revision_id)
    OR NOT EXISTS (SELECT 1 FROM public.tv_devices WHERE device_code='MJHK-634C6740AFF203D0'
        AND desired_revision_id IS NULL AND applied_revision_id IS NULL)
    OR EXISTS (SELECT 1 FROM public.tv_publication_state WHERE active_revision_id IS NOT NULL)
    OR NOT EXISTS (SELECT 1 FROM storage.buckets WHERE id='tv-content' AND NOT public)
    OR NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public.tv_content'::regclass AND conname='tv_content_source_type_source_id_key')
  THEN RAISE EXCEPTION 'M2B33B2_BASELINE_NOT_READY'; END IF;
END; $audit$;

CREATE FUNCTION public.tv_m2b33b2_require_pilot()
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $fn$
DECLARE v public.tv_devices%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL OR NOT COALESCE(public.is_mjhk_admin(),false) THEN
    RAISE EXCEPTION 'ADMIN_REQUIRED';
  END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(41462,1);
  PERFORM 1 FROM public.tv_auto_publication_pilot WHERE id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'AUTO_QUEUE_MISSING'; END IF;
  SELECT * INTO v FROM public.tv_devices WHERE device_code='MJHK-6A1CCCFD7F842D6F' FOR UPDATE;
  IF NOT FOUND OR v.enabled IS DISTINCT FROM true OR v.paired_at IS NULL
    OR v.device_token_hash IS NULL OR v.desired_revision_id IS NULL
    OR v.name IS DISTINCT FROM 'MJHK E2E TV A'
    OR NOT EXISTS (SELECT 1 FROM public.tv_devices WHERE device_code='MJHK-634C6740AFF203D0'
      AND desired_revision_id IS NULL AND applied_revision_id IS NULL)
    OR EXISTS (SELECT 1 FROM public.tv_publication_state WHERE active_revision_id IS NOT NULL)
    OR NOT EXISTS (SELECT 1 FROM storage.buckets WHERE id='tv-content' AND public=false)
  THEN RAISE EXCEPTION 'M2B33B2_PILOT_SCOPE_INVALID'; END IF;
  RETURN v.id;
END; $fn$;

-- Internal, authenticated enqueue inside the source mutation transaction.
CREATE FUNCTION public.tv_m2b33b2_enqueue()
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  RETURN public.tv_admin_auto_publication_request('manual_pilot_request');
END; $$;
CREATE FUNCTION public.tv_admin_m2b33b2_manual_playlist(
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
    -- Keep published media immutable for historical/applied revisions.
    UPDATE public.tv_playlist_items SET active=false WHERE id=pi.id;
    RETURN jsonb_build_object('enabled',false,'content_id',c.id,'revision_created',false,'queue',public.tv_m2b33b2_enqueue());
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
  RETURN jsonb_build_object('enabled',true,'content_id',c.id,'playlist_id',v_playlist,'revision_created',false,'queue',public.tv_m2b33b2_enqueue());
END; $fn$;

CREATE FUNCTION public.tv_admin_m2b33b2_set_home(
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
  PERFORM public.tv_m2b33b2_require_pilot();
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
  RETURN jsonb_build_object('saved',true,'home_content_id',v_id,'home_duration_seconds',p_duration,'revision_created',false,'queue',public.tv_m2b33b2_enqueue());
END; $fn$;


CREATE FUNCTION public.tv_admin_m2b33b2_running_text(p_id uuid,p_expected_updated_at timestamptz,p_action text,p_payload jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v public.tv_running_text%ROWTYPE; old public.tv_running_text%ROWTYPE; saved uuid;
BEGIN
  PERFORM public.tv_m2b33b2_require_pilot();
  IF p_action IS NULL OR p_action NOT IN ('save','delete') THEN RAISE EXCEPTION 'CMS_ACTION_INVALID'; END IF;
  IF p_id IS NOT NULL THEN
    SELECT * INTO old FROM public.tv_running_text WHERE id=p_id FOR UPDATE;
    IF NOT FOUND OR old.updated_at IS DISTINCT FROM p_expected_updated_at THEN RAISE EXCEPTION 'CMS_RUNNING_TEXT_CHANGED'; END IF;
  END IF;
  IF p_action='delete' THEN
    IF p_id IS NULL THEN RAISE EXCEPTION 'CMS_RUNNING_TEXT_ID_REQUIRED'; END IF;
    DELETE FROM public.tv_running_text WHERE id=p_id;
    saved:=p_id;
  ELSE
    IF jsonb_typeof(p_payload) IS DISTINCT FROM 'object' OR NOT (p_payload ?& ARRAY['text_content','sort_order','priority','active','starts_at','ends_at','weekdays','state_scope']::text[]) OR (p_payload - ARRAY['text_content','sort_order','priority','active','starts_at','ends_at','weekdays','state_scope']::text[]) <> '{}'::jsonb THEN RAISE EXCEPTION 'CMS_PAYLOAD_INVALID'; END IF;
    v:=jsonb_populate_record(NULL::public.tv_running_text,p_payload);
    IF v.text_content IS NULL OR length(btrim(v.text_content)) NOT BETWEEN 1 AND 500
      OR v.sort_order IS NULL OR v.sort_order NOT BETWEEN 0 AND 9999 THEN RAISE EXCEPTION 'CMS_RUNNING_TEXT_INVALID'; END IF;
    IF p_id IS NULL THEN
      INSERT INTO public.tv_running_text(text_content,sort_order,priority,active,starts_at,ends_at,weekdays,state_scope)
      VALUES(v.text_content,v.sort_order,v.priority,v.active,v.starts_at,v.ends_at,v.weekdays,v.state_scope) RETURNING id INTO saved;
    ELSE
      UPDATE public.tv_running_text SET text_content=v.text_content,
    sort_order=v.sort_order,
    priority=v.priority,
    active=v.active,
    starts_at=v.starts_at,
    ends_at=v.ends_at,
    weekdays=v.weekdays,
    state_scope=v.state_scope WHERE id=p_id RETURNING id INTO saved;
    END IF;
  END IF;
  RETURN jsonb_build_object('saved',true,'id',saved,'queue',public.tv_m2b33b2_enqueue());
END; $$;

CREATE FUNCTION public.tv_admin_m2b33b2_theme(p_profile_id uuid,p_expected jsonb,p_payload jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v public.tv_display_profiles%ROWTYPE; old public.tv_display_profiles%ROWTYPE; saved public.tv_display_profiles%ROWTYPE;
BEGIN
  PERFORM public.tv_m2b33b2_require_pilot();
  SELECT * INTO old FROM public.tv_display_profiles WHERE id=p_profile_id FOR UPDATE;
  IF NOT FOUND OR jsonb_typeof(p_expected) IS DISTINCT FROM 'object'
    OR (SELECT jsonb_object_agg(k,to_jsonb(old)->k) FROM jsonb_object_keys(p_expected) k) IS DISTINCT FROM p_expected
    OR NOT (p_expected ?& ARRAY['prayer_panel_side','header_show_clock','header_show_mosque','header_show_gregorian_date',
      'header_show_hijri_date','default_slide_duration_seconds','running_text_speed_px_per_second','theme'])
  THEN RAISE EXCEPTION 'CMS_PROFILE_CHANGED'; END IF;
  IF jsonb_typeof(p_payload) IS DISTINCT FROM 'object' OR NOT (p_payload ?& ARRAY['prayer_panel_side','header_show_clock','header_show_mosque','header_show_gregorian_date','header_show_hijri_date','default_slide_duration_seconds','running_text_speed_px_per_second','theme']::text[]) OR (p_payload - ARRAY['prayer_panel_side','header_show_clock','header_show_mosque','header_show_gregorian_date','header_show_hijri_date','default_slide_duration_seconds','running_text_speed_px_per_second','theme']::text[]) <> '{}'::jsonb THEN RAISE EXCEPTION 'CMS_PAYLOAD_INVALID'; END IF;
  v:=jsonb_populate_record(NULL::public.tv_display_profiles,p_payload);
  IF jsonb_typeof(v.theme) IS DISTINCT FROM 'object' OR v.theme->>'running_text_font_size_px' IS NULL
    OR (v.theme->>'running_text_font_size_px')::integer NOT BETWEEN 20 AND 48
    OR v.default_slide_duration_seconds NOT BETWEEN 3 AND 300
    OR v.running_text_speed_px_per_second NOT BETWEEN 5 AND 300 THEN RAISE EXCEPTION 'CMS_THEME_INVALID'; END IF;
  UPDATE public.tv_display_profiles SET prayer_panel_side=v.prayer_panel_side,
    header_show_clock=v.header_show_clock,
    header_show_mosque=v.header_show_mosque,
    header_show_gregorian_date=v.header_show_gregorian_date,
    header_show_hijri_date=v.header_show_hijri_date,
    default_slide_duration_seconds=v.default_slide_duration_seconds,
    running_text_speed_px_per_second=v.running_text_speed_px_per_second,
    theme=v.theme WHERE id=p_profile_id RETURNING * INTO saved;
  RETURN jsonb_build_object('saved',true,'profile',to_jsonb(saved),'queue',public.tv_m2b33b2_enqueue());
END; $$;

CREATE FUNCTION public.tv_admin_m2b33b2_prayer_global(p_expected_updated_at timestamptz,p_payload jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v public.tv_system_settings%ROWTYPE; old public.tv_system_settings%ROWTYPE; saved public.tv_system_settings%ROWTYPE;
BEGIN
  PERFORM public.tv_m2b33b2_require_pilot();
  SELECT * INTO old FROM public.tv_system_settings WHERE id=1 FOR UPDATE;
  IF NOT FOUND OR old.updated_at IS DISTINCT FROM p_expected_updated_at THEN RAISE EXCEPTION 'CMS_PRAYER_GLOBAL_CHANGED'; END IF;
  IF jsonb_typeof(p_payload) IS DISTINCT FROM 'object' OR NOT (p_payload ?& ARRAY['timezone','latitude','longitude','prayer_calculation_config','hijri_adjustment_days','ramadan_mode','imsak_offset_minutes','syuruq_adjustment_minutes','syuruq_wait_minutes','isyraq_duration_minutes','forbidden_before_maghrib_minutes','fullscreen_adhan_threshold_minutes','fullscreen_iqamah_threshold_minutes','beep_adhan_count','beep_iqamah_count','beep_forbidden_count','beep_isyraq_count','beep_imsak_count','jumat_prayer_end_mode','jumat_prayer_duration_minutes']::text[]) OR (p_payload - ARRAY['timezone','latitude','longitude','prayer_calculation_config','hijri_adjustment_days','ramadan_mode','imsak_offset_minutes','syuruq_adjustment_minutes','syuruq_wait_minutes','isyraq_duration_minutes','forbidden_before_maghrib_minutes','fullscreen_adhan_threshold_minutes','fullscreen_iqamah_threshold_minutes','beep_adhan_count','beep_iqamah_count','beep_forbidden_count','beep_isyraq_count','beep_imsak_count','jumat_prayer_end_mode','jumat_prayer_duration_minutes']::text[]) <> '{}'::jsonb THEN RAISE EXCEPTION 'CMS_PAYLOAD_INVALID'; END IF;
  v:=jsonb_populate_record(NULL::public.tv_system_settings,p_payload);
  IF NOT EXISTS(SELECT 1 FROM pg_timezone_names WHERE name=v.timezone)
    OR v.latitude NOT BETWEEN -90 AND 90 OR v.longitude NOT BETWEEN -180 AND 180
    OR jsonb_typeof(v.prayer_calculation_config) IS DISTINCT FROM 'object'
    OR v.jumat_prayer_end_mode IS DISTINCT FROM 'duration' OR v.jumat_prayer_duration_minutes IS NULL
    OR NOT EXISTS(SELECT 1 FROM public.tv_prayer_rules WHERE prayer_code='jumat' AND enabled AND adhan_pause_minutes>=1)
  THEN RAISE EXCEPTION 'CMS_PRAYER_GLOBAL_INVALID'; END IF;
  UPDATE public.tv_system_settings SET timezone=v.timezone,
    latitude=v.latitude,
    longitude=v.longitude,
    prayer_calculation_config=v.prayer_calculation_config,
    hijri_adjustment_days=v.hijri_adjustment_days,
    ramadan_mode=v.ramadan_mode,
    imsak_offset_minutes=v.imsak_offset_minutes,
    syuruq_adjustment_minutes=v.syuruq_adjustment_minutes,
    syuruq_wait_minutes=v.syuruq_wait_minutes,
    isyraq_duration_minutes=v.isyraq_duration_minutes,
    forbidden_before_maghrib_minutes=v.forbidden_before_maghrib_minutes,
    fullscreen_adhan_threshold_minutes=v.fullscreen_adhan_threshold_minutes,
    fullscreen_iqamah_threshold_minutes=v.fullscreen_iqamah_threshold_minutes,
    beep_adhan_count=v.beep_adhan_count,
    beep_iqamah_count=v.beep_iqamah_count,
    beep_forbidden_count=v.beep_forbidden_count,
    beep_isyraq_count=v.beep_isyraq_count,
    beep_imsak_count=v.beep_imsak_count,
    jumat_prayer_end_mode=v.jumat_prayer_end_mode,
    jumat_prayer_duration_minutes=v.jumat_prayer_duration_minutes WHERE id=1 RETURNING * INTO saved;
  RETURN jsonb_build_object('saved',true,'settings',to_jsonb(saved),'queue',public.tv_m2b33b2_enqueue());
END; $$;

CREATE FUNCTION public.tv_admin_m2b33b2_prayer_rules(p_updates jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v public.tv_prayer_rules%ROWTYPE; old public.tv_prayer_rules%ROWTYPE; item jsonb; code text;
BEGIN
  PERFORM public.tv_m2b33b2_require_pilot();
  IF jsonb_typeof(p_updates) IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'CMS_PRAYER_RULES_INVALID'; END IF;
  IF jsonb_array_length(p_updates)<>6 OR (SELECT count(DISTINCT e->>'prayerCode') FROM jsonb_array_elements(p_updates) e)<>6
    OR (SELECT count(*) FROM public.tv_prayer_rules)<>6 THEN RAISE EXCEPTION 'CMS_PRAYER_RULES_INVALID'; END IF;
  FOR item IN SELECT value FROM jsonb_array_elements(p_updates) ORDER BY value->>'prayerCode' LOOP
    code:=item->>'prayerCode';
    SELECT * INTO old FROM public.tv_prayer_rules WHERE prayer_code=code FOR UPDATE;
    IF NOT FOUND OR old.updated_at IS DISTINCT FROM (item->>'expectedUpdatedAt')::timestamptz THEN RAISE EXCEPTION 'CMS_PRAYER_RULE_CHANGED'; END IF;
    IF jsonb_typeof((item->'payload')) IS DISTINCT FROM 'object' OR NOT ((item->'payload') ?& ARRAY['display_name','time_adjustment_minutes','prayer_duration_minutes','adhan_countdown_minutes','adhan_pause_minutes','iqamah_countdown_minutes','iqamah_pause_seconds','enabled']::text[]) OR ((item->'payload') - ARRAY['display_name','time_adjustment_minutes','prayer_duration_minutes','adhan_countdown_minutes','adhan_pause_minutes','iqamah_countdown_minutes','iqamah_pause_seconds','enabled']::text[]) <> '{}'::jsonb THEN RAISE EXCEPTION 'CMS_PAYLOAD_INVALID'; END IF;
    v:=jsonb_populate_record(NULL::public.tv_prayer_rules,item->'payload');
    IF v.enabled IS DISTINCT FROM true OR v.display_name IS DISTINCT FROM old.display_name
      OR (code='jumat' AND v.adhan_pause_minutes<1)
      OR (code<>'jumat' AND (v.prayer_duration_minutes IS NULL OR v.iqamah_countdown_minutes IS NULL OR v.iqamah_pause_seconds IS NULL))
    THEN RAISE EXCEPTION 'CMS_PRAYER_RULE_INVALID'; END IF;
    UPDATE public.tv_prayer_rules SET display_name=v.display_name,
    time_adjustment_minutes=v.time_adjustment_minutes,
    prayer_duration_minutes=v.prayer_duration_minutes,
    adhan_countdown_minutes=v.adhan_countdown_minutes,
    adhan_pause_minutes=v.adhan_pause_minutes,
    iqamah_countdown_minutes=v.iqamah_countdown_minutes,
    iqamah_pause_seconds=v.iqamah_pause_seconds,
    enabled=v.enabled WHERE prayer_code=code;
  END LOOP;
  RETURN jsonb_build_object('saved',true,'queue',public.tv_m2b33b2_enqueue());
END; $$;

-- Save+activate a manual draft in one transaction. Existing published content
-- remains locked; the existing M2-B2 validation is reused by the new RPC.
CREATE FUNCTION public.tv_admin_m2b33b2_manual_save(p_id uuid,p_expected_updated_at timestamptz,p_payload jsonb,p_sort_order integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE c public.tv_content%ROWTYPE; v public.tv_content%ROWTYPE; v_id uuid; v_updated timestamptz;
BEGIN
  PERFORM public.tv_m2b33b2_require_pilot();
  IF jsonb_typeof(p_payload) IS DISTINCT FROM 'object' OR
    NOT (p_payload ?& ARRAY['title','content_type','body_text','metadata','status','storage_bucket','storage_path','storage_url']) OR
    (p_payload - ARRAY['title','content_type','body_text','metadata','status','storage_bucket','storage_path','storage_url'])<>'{}'::jsonb
  THEN RAISE EXCEPTION 'CMS_MANUAL_PAYLOAD_INVALID'; END IF;
  v:=jsonb_populate_record(NULL::public.tv_content,p_payload);
  IF v.status IS DISTINCT FROM 'draft' OR jsonb_typeof(v.metadata) IS DISTINCT FROM 'object'
     OR v.metadata ? 'pilot_library' OR v.metadata ? 'website_bridge' OR v.metadata ? 'role'
     OR v.storage_url IS NOT NULL THEN RAISE EXCEPTION 'CMS_MANUAL_PAYLOAD_INVALID'; END IF;
  IF p_id IS NULL THEN
    IF v.content_type IN ('image','image_text') AND (v.storage_path IS NULL OR v.storage_path NOT LIKE 'cms-slideshow/'||auth.uid()::text||'/%'
       OR EXISTS(SELECT 1 FROM public.tv_content WHERE storage_bucket='tv-content' AND storage_path=v.storage_path))
    THEN RAISE EXCEPTION 'CMS_MANUAL_NEW_OBJECT_INVALID'; END IF;
    INSERT INTO public.tv_content(title,content_type,body_text,metadata,status,storage_bucket,storage_path,storage_url,created_by)
      VALUES(v.title,v.content_type,v.body_text,v.metadata,'draft',v.storage_bucket,v.storage_path,NULL,auth.uid())
      RETURNING id,updated_at INTO v_id,v_updated;
  ELSE
    SELECT * INTO c FROM public.tv_content WHERE id=p_id FOR UPDATE;
    IF NOT FOUND OR c.updated_at IS DISTINCT FROM p_expected_updated_at OR c.status IS DISTINCT FROM 'draft'
       OR (c.source_type IS NOT NULL AND c.source_type<>'manual') OR c.metadata ? 'website_bridge' OR c.metadata ? 'role'
       OR EXISTS(SELECT 1 FROM public.tv_playlist_items WHERE content_id=c.id AND active)
    THEN RAISE EXCEPTION 'CMS_MANUAL_DRAFT_CHANGED'; END IF;
    IF v.content_type IN ('image','image_text') AND v.storage_path IS DISTINCT FROM c.storage_path AND
       (v.storage_path IS NULL OR v.storage_path NOT LIKE 'cms-slideshow/'||auth.uid()::text||'/%'
        OR EXISTS(SELECT 1 FROM public.tv_content WHERE storage_bucket='tv-content' AND storage_path=v.storage_path))
    THEN RAISE EXCEPTION 'CMS_MANUAL_NEW_OBJECT_INVALID'; END IF;
    UPDATE public.tv_content SET title=v.title,content_type=v.content_type,body_text=v.body_text,metadata=v.metadata,
      storage_bucket=v.storage_bucket,storage_path=v.storage_path,storage_url=NULL
      WHERE id=p_id RETURNING id,updated_at INTO v_id,v_updated;
  END IF;
  RETURN public.tv_admin_m2b33b2_manual_playlist(v_id,v_updated,true,p_sort_order,'MANUAL PILOT MJHK E2E TV A');
END; $$;

-- Preserve old published media IDs and storage objects. Canonical source keys
-- are released only by renaming the old key, never by deleting/updating bytes.
CREATE FUNCTION public.tv_admin_m2b33b2_dedicated(p_state_code text,p_expected_updated_at timestamptz,
  p_expected_content_id uuid,p_action text,p_storage_path text,p_enabled boolean,p_notes text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE a public.tv_state_assets%ROWTYPE; c public.tv_content%ROWTYPE; v_id uuid;
BEGIN
  PERFORM public.tv_m2b33b2_require_pilot();
  IF p_state_code IS NULL OR p_state_code NOT IN ('ADHAN_PAUSE','IQAMAH_PAUSE','SALAT','FORBIDDEN_PRAYER','SYURUQ_WAIT',
      'ISYRAQ','IMSAK','JUMAT_ADHAN_KHUTBAH','SALAT_JUMAT') OR
    p_action IS NULL OR p_action NOT IN ('keep','replace','remove') OR p_enabled IS NULL
  THEN RAISE EXCEPTION 'CMS_DEDICATED_INPUT_INVALID'; END IF;
  SELECT * INTO a FROM public.tv_state_assets WHERE state_code=p_state_code FOR UPDATE;
  IF NOT FOUND OR a.updated_at IS DISTINCT FROM p_expected_updated_at OR a.content_id IS DISTINCT FROM p_expected_content_id
  THEN RAISE EXCEPTION 'CMS_DEDICATED_MAPPING_CHANGED'; END IF;
  v_id:=a.content_id;
  SELECT * INTO c FROM public.tv_content WHERE source_type='dedicated_screen' AND source_id=p_state_code FOR UPDATE;
  IF a.content_id IS NOT NULL AND c.id IS DISTINCT FROM a.content_id THEN
    RAISE EXCEPTION 'CMS_DEDICATED_SOURCE_MISMATCH';
  END IF;
  IF c.id IS NOT NULL AND (c.metadata->>'role' IS DISTINCT FROM 'dedicated_screen'
     OR c.metadata->>'state_code' IS DISTINCT FROM p_state_code OR c.content_type IS DISTINCT FROM 'image'
     OR c.status NOT IN ('draft','published') OR c.storage_bucket IS DISTINCT FROM 'tv-content' OR c.storage_url IS NOT NULL
     OR EXISTS(SELECT 1 FROM public.tv_state_assets sa WHERE sa.content_id=c.id AND sa.state_code<>p_state_code)
     OR EXISTS(SELECT 1 FROM public.tv_playlist_items WHERE content_id=c.id)
     OR EXISTS(SELECT 1 FROM public.tv_display_profiles WHERE home_content_id=c.id))
  THEN RAISE EXCEPTION 'CMS_DEDICATED_EXISTING_UNSAFE'; END IF;
  IF p_action='replace' THEN
    IF p_storage_path IS NULL OR p_storage_path !~ ('^cms-dedicated-screen/'||lower(p_state_code)||'/[0-9a-f-]{36}[.](jpg|png|webp)$')
      OR NOT EXISTS(SELECT 1 FROM storage.objects WHERE bucket_id='tv-content' AND name=p_storage_path)
      OR EXISTS(SELECT 1 FROM public.tv_content WHERE storage_bucket='tv-content' AND storage_path=p_storage_path)
    THEN RAISE EXCEPTION 'CMS_DEDICATED_PRIVATE_OBJECT_INVALID'; END IF;
    IF c.id IS NOT NULL THEN
      UPDATE public.tv_content SET source_id=p_state_code||':retired:'||c.id::text WHERE id=c.id;
    END IF;
    INSERT INTO public.tv_content(title,content_type,source_type,source_id,storage_bucket,storage_path,storage_url,metadata,status,created_by)
    VALUES('Dedicated Screen · '||p_state_code,'image','dedicated_screen',p_state_code,'tv-content',p_storage_path,NULL,
      jsonb_build_object('role','dedicated_screen','state_code',p_state_code,'aspect_ratio','16:9'),'published',auth.uid())
    RETURNING id INTO v_id;
  ELSIF p_action='remove' THEN
    v_id:=NULL;
    p_enabled:=false;
  ELSIF v_id IS NOT NULL THEN
    IF NOT EXISTS(SELECT 1 FROM storage.objects WHERE bucket_id='tv-content' AND name=c.storage_path) THEN
      RAISE EXCEPTION 'CMS_DEDICATED_PRIVATE_OBJECT_MISSING';
    END IF;
    IF c.status='draft' THEN UPDATE public.tv_content SET status='published' WHERE id=v_id; END IF;
  END IF;
  IF p_enabled AND v_id IS NULL THEN RAISE EXCEPTION 'CMS_DEDICATED_ENABLED_WITHOUT_IMAGE'; END IF;
  UPDATE public.tv_state_assets SET content_id=v_id,enabled=p_enabled,notes=p_notes,updated_at=now() WHERE state_code=p_state_code;
  RETURN jsonb_build_object('saved',true,'content_id',v_id,'enabled',p_enabled,'queue',public.tv_m2b33b2_enqueue());
END; $$;

-- One approved agenda, or both finance pages in one transaction.
-- URLs/date/version are rechecked against locked website source rows. Uploads
-- are immutable; an uncertain network response never causes file deletion.
CREATE FUNCTION public.tv_admin_m2b33b2_website_approve(p_kind text,p_source_id bigint,
  p_source_date date,p_source_updated_at timestamptz,p_pages jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_pilot uuid; v_today date:=(timezone('Asia/Jakarta',now()))::date;
  a public.kajian%ROWTYPE; f public.keuangan%ROWTYPE; v_page integer;
  item jsonb; v_url text; v_key text; v_path text; v_title text; v_duration integer; v_order integer;
  c public.tv_content%ROWTYPE; v_id uuid; v_pi uuid; v_ids jsonb:='[]'::jsonb;
  v_prior record; v_expected_id uuid;
BEGIN
  v_pilot:=public.tv_m2b33b2_require_pilot();
  IF p_kind IS NULL OR p_kind NOT IN ('agenda','finance') OR p_source_id IS NULL OR p_source_id<1
      OR p_source_date IS NULL OR jsonb_typeof(p_pages) IS DISTINCT FROM 'array'
  THEN RAISE EXCEPTION 'CMS_WEBSITE_INPUT_INVALID'; END IF;
  IF jsonb_array_length(p_pages)<>(CASE p_kind WHEN 'agenda' THEN 1 ELSE 2 END) THEN
    RAISE EXCEPTION 'CMS_WEBSITE_PAGE_COUNT_INVALID';
  END IF;
  IF p_kind='agenda' THEN
    SELECT * INTO a FROM public.kajian WHERE id=p_source_id FOR SHARE;
    IF NOT FOUND OR a.status IS DISTINCT FROM 'publish' OR a.tanggal IS DISTINCT FROM p_source_date
       OR a.tanggal<v_today OR a.updated_at IS DISTINCT FROM p_source_updated_at
    THEN RAISE EXCEPTION 'CMS_WEBSITE_SOURCE_CHANGED'; END IF;
  ELSE
    SELECT * INTO f FROM public.keuangan WHERE status='publish' AND periode_akhir-periode_awal=6 AND periode_akhir<=v_today
      ORDER BY periode_akhir DESC,tanggal_publish DESC NULLS LAST,id DESC LIMIT 1 FOR SHARE;
    IF NOT FOUND OR f.id IS DISTINCT FROM p_source_id OR f.periode_akhir IS DISTINCT FROM p_source_date
      OR f.updated_at IS DISTINCT FROM p_source_updated_at OR nullif(f.image_url,'') IS NULL OR nullif(f.image_url_page_2,'') IS NULL
    THEN RAISE EXCEPTION 'CMS_FINANCE_SOURCE_CHANGED_OR_INCOMPLETE'; END IF;
    IF (p_pages->0->>'sort_order')::integer >= (p_pages->1->>'sort_order')::integer
    THEN RAISE EXCEPTION 'CMS_FINANCE_ORDER_INVALID'; END IF;
  END IF;
  -- Validate and update each page under the same database transaction.
  FOR v_page IN 1..jsonb_array_length(p_pages) LOOP
    item:=p_pages->(v_page-1);
    v_key:=CASE WHEN p_kind='agenda' THEN p_source_id::text ELSE p_source_id::text||':p'||v_page::text END;
    -- Also serialize against the legacy staging RPC for this key.
    PERFORM pg_advisory_xact_lock(406101,hashtext(p_kind||':'||v_key));
    v_url:=CASE WHEN p_kind='agenda' THEN a.poster_url WHEN v_page=1 THEN f.image_url ELSE f.image_url_page_2 END;
    v_title:=CASE WHEN p_kind='agenda' THEN left(COALESCE(a.judul,'Agenda MJHK'),120)
                 ELSE 'Laporan Keuangan Pekanan MJHK · Halaman '||v_page::text END;
    v_path:=item->>'storage_path'; v_duration:=(item->>'duration_seconds')::integer; v_order:=(item->>'sort_order')::integer;
    v_expected_id:=(item->>'expected_content_id')::uuid;
    IF (item->>'page')::integer IS DISTINCT FROM v_page OR v_url IS NULL OR v_url IS DISTINCT FROM item->>'source_url'
      OR v_duration IS NULL OR v_duration NOT BETWEEN 3 AND 300 OR v_order IS NULL OR v_order NOT BETWEEN 1 AND 9999
      OR v_path IS NULL OR v_path !~ ('^cms-slideshow/'||auth.uid()::text||'/website-bridge/'||p_kind||'/'||p_source_id::text||'/p'||v_page::text||'/[0-9a-f-]{36}[.](jpg|png)$')
      OR NOT EXISTS(SELECT 1 FROM storage.objects WHERE bucket_id='tv-content' AND name=v_path)
      OR EXISTS(SELECT 1 FROM public.tv_content WHERE storage_bucket='tv-content' AND storage_path=v_path)
    THEN RAISE EXCEPTION 'CMS_WEBSITE_MEDIA_OR_OPTIONS_INVALID'; END IF;
    SELECT * INTO c FROM public.tv_content WHERE source_type=p_kind AND source_id=v_key FOR UPDATE;
    IF c.id IS DISTINCT FROM v_expected_id THEN RAISE EXCEPTION 'CMS_WEBSITE_COPY_CHANGED'; END IF;
    IF c.id IS NOT NULL THEN
      IF c.metadata#>>'{website_bridge,schema}' IS DISTINCT FROM '1'
         OR c.metadata#>>'{website_bridge,pilot_code}' IS DISTINCT FROM 'MJHK-6A1CCCFD7F842D6F'
         OR c.content_type IS DISTINCT FROM 'image' OR c.status NOT IN ('draft','published')
         OR c.storage_bucket IS DISTINCT FROM 'tv-content' OR c.storage_url IS NOT NULL
         OR EXISTS(SELECT 1 FROM public.tv_state_assets WHERE content_id=c.id)
         OR EXISTS(SELECT 1 FROM public.tv_display_profiles WHERE home_content_id=c.id)
      THEN RAISE EXCEPTION 'CMS_WEBSITE_EXISTING_UNSAFE'; END IF;
      PERFORM 1 FROM public.tv_playlist_items WHERE content_id=c.id FOR UPDATE;
      IF (SELECT count(*) FROM public.tv_playlist_items WHERE content_id=c.id)>1
        OR EXISTS(SELECT 1 FROM public.tv_playlist_items p WHERE p.content_id=c.id AND
          (p.device_scope IS DISTINCT FROM 'selected' OR
           (SELECT count(*) FROM public.tv_playlist_item_devices l WHERE l.playlist_item_id=p.id)<>1 OR
           NOT EXISTS(SELECT 1 FROM public.tv_playlist_item_devices l WHERE l.playlist_item_id=p.id AND l.device_id=v_pilot)))
      THEN RAISE EXCEPTION 'CMS_WEBSITE_EXISTING_SCOPE_INVALID'; END IF;
      UPDATE public.tv_playlist_items SET active=false WHERE content_id=c.id;
      UPDATE public.tv_content SET source_id=v_key||':retired:'||c.id::text WHERE id=c.id;
    END IF;
    INSERT INTO public.tv_content(title,content_type,source_type,source_id,storage_bucket,storage_path,storage_url,metadata,status,created_by)
    VALUES(v_title,'image',p_kind,v_key,'tv-content',v_path,NULL,jsonb_build_object(
      'duration_seconds',v_duration,'always_show',true,'fullscreen',true,'alt_text',v_title,
      'website_bridge',jsonb_build_object('schema',1,'decision','approved','source_url',v_url,
      'source_date',p_source_date,'source_updated_at',p_source_updated_at,'source_key',v_key,'page',v_page,
      'pilot_code','MJHK-6A1CCCFD7F842D6F')),'published',auth.uid()) RETURNING id INTO v_id;
    INSERT INTO public.tv_playlist_items(content_id,sort_order,duration_seconds,priority,active,device_scope,ends_at)
    VALUES(v_id,v_order,v_duration,40,true,'selected',CASE WHEN p_kind='agenda'
      THEN (p_source_date+1)::timestamp AT TIME ZONE 'Asia/Jakarta' ELSE NULL END) RETURNING id INTO v_pi;
    INSERT INTO public.tv_playlist_item_devices(playlist_item_id,device_id) VALUES(v_pi,v_pilot);
    v_ids:=v_ids||jsonb_build_array(v_id);
  END LOOP;
  -- Deactivate older finance playlists only if their verified scope is the pilot.
  -- Previous revisions still reference immutable published rows and paths.
  IF p_kind='finance' THEN
    FOR v_prior IN SELECT p.id,p.device_scope,c.metadata
       FROM public.tv_playlist_items p JOIN public.tv_content c ON c.id=p.content_id
       WHERE p.active AND c.source_type='finance' AND c.source_id NOT IN (p_source_id::text||':p1',p_source_id::text||':p2')
       FOR UPDATE OF p LOOP
      IF v_prior.device_scope IS DISTINCT FROM 'selected'
        OR v_prior.metadata#>>'{website_bridge,pilot_code}' IS DISTINCT FROM 'MJHK-6A1CCCFD7F842D6F'
        OR (SELECT count(*) FROM public.tv_playlist_item_devices WHERE playlist_item_id=v_prior.id)<>1
        OR NOT EXISTS(SELECT 1 FROM public.tv_playlist_item_devices WHERE playlist_item_id=v_prior.id AND device_id=v_pilot)
      THEN RAISE EXCEPTION 'CMS_FINANCE_OLD_SCOPE_INVALID'; END IF;
      UPDATE public.tv_playlist_items SET active=false WHERE id=v_prior.id;
    END LOOP;
  END IF;
  RETURN jsonb_build_object('saved',true,'content_ids',v_ids,'target_device_code','MJHK-6A1CCCFD7F842D6F','queue',public.tv_m2b33b2_enqueue());
END; $$;

-- The B1 engine still serializes revisions and retains its existing pending
-- guard. Tighten only the snapshot freshness checks for website source edits.
-- Use exact existing clauses; abort deployment on baseline drift.
DO $freshness$
DECLARE v_def text; v_next text;
  a_old text:=$a$AND k.poster_url = c.metadata #>> '{website_bridge,source_url}'$a$;
  a_new text:=$a$AND k.poster_url = c.metadata #>> '{website_bridge,source_url}'
              AND k.tanggal::text = c.metadata #>> '{website_bridge,source_date}'
              AND k.updated_at IS NOT DISTINCT FROM (c.metadata #>> '{website_bridge,source_updated_at}')::timestamptz$a$;
  c_old text:=$c$where c.status = 'published'),$c$;
  c_new text:=$c$where c.status = 'published'
           AND NOT (COALESCE(c.source_type,'') IN ('agenda','finance','dedicated_screen') AND COALESCE(c.source_id,'') LIKE '%:retired:%')),$c$;
  f_old text:=$f$AND (CASE WHEN c.source_id LIKE '%:p1' THEN k.image_url$f$;
  f_new text:=$f$AND k.periode_akhir::text = c.metadata #>> '{website_bridge,source_date}'
              AND k.updated_at IS NOT DISTINCT FROM (c.metadata #>> '{website_bridge,source_updated_at}')::timestamptz
              AND (CASE WHEN c.source_id LIKE '%:p1' THEN k.image_url$f$;
BEGIN
  SELECT pg_get_functiondef('public.tv_m2b33b_build_snapshot_internal()'::regprocedure) INTO v_def;
  IF (length(v_def)-length(replace(v_def,a_old,'')))<>length(a_old)
     OR (length(v_def)-length(replace(v_def,f_old,'')))<>length(f_old)
     OR (length(v_def)-length(replace(v_def,c_old,'')))<>length(c_old)
     OR position(a_new IN v_def)>0 OR position(f_new IN v_def)>0 OR position(c_new IN v_def)>0
  THEN RAISE EXCEPTION 'CMS_SNAPSHOT_BASELINE_DRIFT'; END IF;
  v_next:=replace(replace(replace(v_def,a_old,a_new),f_old,f_new),c_old,c_new);
  EXECUTE v_next;
END; $freshness$;
REVOKE ALL ON FUNCTION public.tv_m2b33b2_require_pilot(),public.tv_m2b33b2_enqueue()
FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.tv_admin_m2b33b2_manual_playlist(uuid,timestamptz,boolean,integer,text),
 public.tv_admin_m2b33b2_set_home(uuid,uuid,text,text,integer,text),
 public.tv_admin_m2b33b2_running_text(uuid,timestamptz,text,jsonb),
 public.tv_admin_m2b33b2_theme(uuid,jsonb,jsonb),
 public.tv_admin_m2b33b2_prayer_global(timestamptz,jsonb),
 public.tv_admin_m2b33b2_prayer_rules(jsonb),
 public.tv_admin_m2b33b2_manual_save(uuid,timestamptz,jsonb,integer),
 public.tv_admin_m2b33b2_dedicated(text,timestamptz,uuid,text,text,boolean,text),
 public.tv_admin_m2b33b2_website_approve(text,bigint,date,timestamptz,jsonb)
FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.tv_admin_m2b33b2_manual_playlist(uuid,timestamptz,boolean,integer,text),
 public.tv_admin_m2b33b2_set_home(uuid,uuid,text,text,integer,text),
 public.tv_admin_m2b33b2_running_text(uuid,timestamptz,text,jsonb),
 public.tv_admin_m2b33b2_theme(uuid,jsonb,jsonb),
 public.tv_admin_m2b33b2_prayer_global(timestamptz,jsonb),
 public.tv_admin_m2b33b2_prayer_rules(jsonb),
 public.tv_admin_m2b33b2_manual_save(uuid,timestamptz,jsonb,integer),
 public.tv_admin_m2b33b2_dedicated(text,timestamptz,uuid,text,text,boolean,text),
 public.tv_admin_m2b33b2_website_approve(text,bigint,date,timestamptz,jsonb)
TO authenticated;
COMMIT;
