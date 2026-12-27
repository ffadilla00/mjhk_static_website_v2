-- M2-B3.3B.2-HF01: install only when exact B2 theme RPC is deployed.
-- No source data, queue, revision or device pointer changes during install.
BEGIN;
DO $check$
DECLARE fn oid:=to_regprocedure('public.tv_admin_m2b33b2_theme(uuid,jsonb,jsonb)');
BEGIN
  PERFORM pg_advisory_xact_lock(41462,1);
  IF (SELECT md5(replace(prosrc,chr(13),'')) FROM pg_proc WHERE oid=fn)
       IS DISTINCT FROM '6e386cec0540768f2498599c2f9e0bf3'
  THEN RAISE EXCEPTION 'HF01_THEME_RPC_BASELINE_DRIFT'; END IF;
  IF NOT EXISTS(SELECT 1 FROM public.tv_auto_publication_pilot
       WHERE id AND generation=handled_generation AND state IN ('idle','synced','no_change'))
     OR NOT EXISTS(SELECT 1 FROM public.tv_devices
       WHERE device_code='MJHK-6A1CCCFD7F842D6F' AND desired_revision_id IS NOT NULL
         AND desired_revision_id=applied_revision_id)
     OR NOT EXISTS(SELECT 1 FROM public.tv_devices
       WHERE device_code='MJHK-634C6740AFF203D0' AND desired_revision_id IS NULL AND applied_revision_id IS NULL)
     OR EXISTS(SELECT 1 FROM public.tv_publication_state WHERE active_revision_id IS NOT NULL)
     OR NOT EXISTS(SELECT 1 FROM storage.buckets WHERE id='tv-content' AND NOT public)
  THEN RAISE EXCEPTION 'HF01_PILOT_BASELINE_NOT_READY'; END IF;
  IF has_function_privilege('anon',fn,'EXECUTE')
     OR has_function_privilege('service_role',fn,'EXECUTE')
     OR NOT has_function_privilege('authenticated',fn,'EXECUTE')
  THEN RAISE EXCEPTION 'HF01_THEME_RPC_PRIVILEGE_DRIFT'; END IF;
END; $check$;

CREATE OR REPLACE FUNCTION public.tv_admin_m2b33b2_theme(p_profile_id uuid,p_expected jsonb,p_payload jsonb)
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
  -- HF01: no writes or enqueue for exactly equal editor-owned fields.
  -- The single legacy normalization below is safe: runtime uses 30 px for
  -- a missing/null font size. Do not normalize other defaults (CMS/player
  -- color fallbacks can differ). Stale values are already rejected above.
  IF (SELECT jsonb_object_agg(k,to_jsonb(old)->k)
      FROM jsonb_object_keys(p_payload) AS fields(k)) IS NOT DISTINCT FROM p_payload
    OR (
      jsonb_typeof(old.theme)='object'
      AND (old.theme->'running_text_font_size_px' IS NULL
           OR old.theme->'running_text_font_size_px'='null'::jsonb)
      AND p_payload->'theme'->'running_text_font_size_px'='30'::jsonb
      AND ((p_payload->'theme')-'running_text_font_size_px')= (old.theme-'running_text_font_size_px')
      AND (SELECT jsonb_object_agg(k,to_jsonb(old)->k)
           FROM jsonb_object_keys(p_payload-'theme') AS fields(k))
          IS NOT DISTINCT FROM (p_payload-'theme')
    )
  THEN
    RETURN jsonb_build_object('saved',true,'changed',false,
      'profile',to_jsonb(old),'queue',NULL);
  END IF;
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
  RETURN jsonb_build_object('saved',true,'changed',true,'profile',to_jsonb(saved),'queue',public.tv_m2b33b2_enqueue());
END; $$;

-- Explicitly preserve existing B2 authorization contract.
REVOKE ALL ON FUNCTION public.tv_admin_m2b33b2_theme(uuid,jsonb,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.tv_admin_m2b33b2_theme(uuid,jsonb,jsonb) TO authenticated;
COMMIT;
