-- HF02A: install only. Five source-save RPCs. Never executes save or enqueue.
BEGIN;
DO $audit$
DECLARE x record; fn oid;
BEGIN
  PERFORM pg_advisory_xact_lock(41462,1);
  FOR x IN SELECT * FROM (VALUES
    ('public.tv_admin_m2b33b2_dedicated(text,timestamp with time zone,uuid,text,text,boolean,text)','cf2dc1c90a4941d08cf8f109d363f452'),
    ('public.tv_admin_m2b33b2_manual_playlist(uuid,timestamp with time zone,boolean,integer,text)','2c2f4264abf9e6e1d8bb518168ee63aa'),
    ('public.tv_admin_m2b33b2_manual_save(uuid,timestamp with time zone,jsonb,integer)','a7352b370b574424c1fb2d6a8223681e'),
    ('public.tv_admin_m2b33b2_prayer_global(timestamp with time zone,jsonb)','984bb2091b944b3c6d7387355497ae2b'),
    ('public.tv_admin_m2b33b2_prayer_rules(jsonb)','ba0558eefe616f21de93fa9babc43eb7'),
    ('public.tv_admin_m2b33b2_running_text(uuid,timestamp with time zone,text,jsonb)','d957807129f3de30f5db7b7ed0f243a0'),
    ('public.tv_admin_m2b33b2_set_home(uuid,uuid,text,text,integer,text)','7ca8d595c3100ccf1a731533acb0e0e2'),
    ('public.tv_admin_m2b33b2_theme(uuid,jsonb,jsonb)','af30fc6d19f5f6cc1767466499a58036'),
    ('public.tv_admin_m2b33b2_website_approve(text,bigint,date,timestamp with time zone,jsonb)','7891bcdc6442b4ba4e0528d97c1cfd3f')
  ) t(signature,expected_body) LOOP
    fn:=to_regprocedure(x.signature);
    IF (SELECT md5(replace(prosrc,chr(13),'')) FROM pg_proc WHERE oid=fn) IS DISTINCT FROM x.expected_body
      OR NOT EXISTS(SELECT 1 FROM pg_proc WHERE oid=fn AND prosecdef)
      OR has_function_privilege('anon',fn,'EXECUTE')
      OR has_function_privilege('service_role',fn,'EXECUTE')
      OR NOT has_function_privilege('authenticated',fn,'EXECUTE')
    THEN RAISE EXCEPTION 'HF02A_RPC_DRIFT: %',x.signature; END IF;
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
  THEN RAISE EXCEPTION 'HF02A_PILOT_BASELINE_NOT_READY'; END IF;
END; $audit$;
CREATE OR REPLACE FUNCTION public.tv_admin_m2b33b2_set_home(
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
  IF p_action<>'replace' AND v_id IS NOT DISTINCT FROM v_profile.home_content_id
    AND p_duration IS NOT DISTINCT FROM v_profile.home_duration_seconds THEN
    RETURN jsonb_build_object('saved',true,'changed',false,'home_content_id',v_id,
      'home_duration_seconds',p_duration,'revision_created',false,'queue',NULL);
  END IF;
  UPDATE public.tv_display_profiles SET home_content_id=v_id,home_duration_seconds=p_duration WHERE id=v_profile.id;
  RETURN jsonb_build_object('saved',true,'changed',true,'home_content_id',v_id,'home_duration_seconds',p_duration,'revision_created',false,'queue',public.tv_m2b33b2_enqueue());
END; $fn$;

CREATE OR REPLACE FUNCTION public.tv_admin_m2b33b2_running_text(p_id uuid,p_expected_updated_at timestamptz,p_action text,p_payload jsonb)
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
      IF ROW(old.text_content,old.sort_order,old.priority,old.active,old.starts_at,old.ends_at,old.weekdays,old.state_scope) IS NOT DISTINCT FROM
        ROW(v.text_content,v.sort_order,v.priority,v.active,v.starts_at,v.ends_at,v.weekdays,v.state_scope) THEN
        RETURN jsonb_build_object('saved',true,'changed',false,'id',p_id,'queue',NULL);
      END IF;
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
  RETURN jsonb_build_object('saved',true,'changed',true,'id',saved,'queue',public.tv_m2b33b2_enqueue());
END; $$;

CREATE OR REPLACE FUNCTION public.tv_admin_m2b33b2_prayer_global(p_expected_updated_at timestamptz,p_payload jsonb)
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
  IF (SELECT jsonb_object_agg(k,to_jsonb(old)->k) FROM jsonb_object_keys(p_payload) AS fields(k))
      IS NOT DISTINCT FROM (SELECT jsonb_object_agg(k,to_jsonb(v)->k) FROM jsonb_object_keys(p_payload) AS fields(k)) THEN
    RETURN jsonb_build_object('saved',true,'changed',false,'settings',to_jsonb(old),'queue',NULL);
  END IF;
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
  RETURN jsonb_build_object('saved',true,'changed',true,'settings',to_jsonb(saved),'queue',public.tv_m2b33b2_enqueue());
END; $$;

CREATE OR REPLACE FUNCTION public.tv_admin_m2b33b2_prayer_rules(p_updates jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v public.tv_prayer_rules%ROWTYPE; old public.tv_prayer_rules%ROWTYPE; item jsonb; code text; v_changed boolean:=false;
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
    IF (SELECT jsonb_object_agg(k,to_jsonb(old)->k) FROM jsonb_object_keys(item->'payload') AS fields(k))
      IS NOT DISTINCT FROM (SELECT jsonb_object_agg(k,to_jsonb(v)->k) FROM jsonb_object_keys(item->'payload') AS fields(k)) THEN CONTINUE; END IF;
    UPDATE public.tv_prayer_rules SET display_name=v.display_name,
    time_adjustment_minutes=v.time_adjustment_minutes,
    prayer_duration_minutes=v.prayer_duration_minutes,
    adhan_countdown_minutes=v.adhan_countdown_minutes,
    adhan_pause_minutes=v.adhan_pause_minutes,
    iqamah_countdown_minutes=v.iqamah_countdown_minutes,
    iqamah_pause_seconds=v.iqamah_pause_seconds,
    enabled=v.enabled WHERE prayer_code=code;
    v_changed:=true;
  END LOOP;
  IF NOT v_changed THEN
    RETURN jsonb_build_object('saved',true,'changed',false,'queue',NULL);
  END IF;
  RETURN jsonb_build_object('saved',true,'changed',true,'queue',public.tv_m2b33b2_enqueue());
END; $$;

CREATE OR REPLACE FUNCTION public.tv_admin_m2b33b2_dedicated(p_state_code text,p_expected_updated_at timestamptz,
  p_expected_content_id uuid,p_action text,p_storage_path text,p_enabled boolean,p_notes text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE a public.tv_state_assets%ROWTYPE; c public.tv_content%ROWTYPE; v_id uuid; v_published_changed boolean:=false;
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
    IF c.status='draft' THEN
      UPDATE public.tv_content SET status='published' WHERE id=v_id;
      v_published_changed:=true;
    END IF;
  END IF;
  IF p_enabled AND v_id IS NULL THEN RAISE EXCEPTION 'CMS_DEDICATED_ENABLED_WITHOUT_IMAGE'; END IF;
  IF p_action<>'replace' AND NOT v_published_changed AND v_id IS NOT DISTINCT FROM a.content_id
    AND p_enabled IS NOT DISTINCT FROM a.enabled AND p_notes IS NOT DISTINCT FROM a.notes THEN
    RETURN jsonb_build_object('saved',true,'changed',false,'content_id',v_id,'enabled',p_enabled,'queue',NULL);
  END IF;
  UPDATE public.tv_state_assets SET content_id=v_id,enabled=p_enabled,notes=p_notes,updated_at=now() WHERE state_code=p_state_code;
  RETURN jsonb_build_object('saved',true,'changed',true,'content_id',v_id,'enabled',p_enabled,'queue',public.tv_m2b33b2_enqueue());
END; $$;
DO $audit$
DECLARE x record; fn oid;
BEGIN
  PERFORM pg_advisory_xact_lock(41462,1);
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
    THEN RAISE EXCEPTION 'HF02A_RPC_DRIFT: %',x.signature; END IF;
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
  THEN RAISE EXCEPTION 'HF02A_PILOT_BASELINE_NOT_READY'; END IF;
END; $audit$;
COMMIT;
