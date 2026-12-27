-- Read only. Run before install and again after install and UAT.
WITH f AS (
  SELECT oid,md5(replace(prosrc,chr(13),'')) AS body_hash,prosecdef
  FROM pg_proc WHERE oid=to_regprocedure('public.tv_admin_m2b33b2_theme(uuid,jsonb,jsonb)')
)
SELECT jsonb_pretty(jsonb_build_object(
  'mode','READ_ONLY',
  'phase','M2-B3.3B.2-HF01',
  'b2_baseline',(SELECT body_hash='6e386cec0540768f2498599c2f9e0bf3' FROM f),
  'hf01_installed',(SELECT body_hash='af30fc6d19f5f6cc1767466499a58036' FROM f),
  'security_definer',(SELECT prosecdef FROM f),
  'anon_denied',(SELECT NOT has_function_privilege('anon',oid,'EXECUTE') FROM f),
  'service_denied',(SELECT NOT has_function_privilege('service_role',oid,'EXECUTE') FROM f),
  'authenticated_allowed',(SELECT has_function_privilege('authenticated',oid,'EXECUTE') FROM f),
  'queue',(SELECT jsonb_build_object('state',state,'generation',generation,'handled_generation',handled_generation,'last_error',last_error)
      FROM public.tv_auto_publication_pilot WHERE id),
  'devices',(SELECT jsonb_agg(jsonb_build_object('name',d.name,'desired',r.revision_number,
      'applied',a.revision_number,'synced',d.desired_revision_id IS NOT DISTINCT FROM d.applied_revision_id) ORDER BY d.name)
      FROM public.tv_devices d LEFT JOIN public.tv_config_revisions r ON r.id=d.desired_revision_id
      LEFT JOIN public.tv_config_revisions a ON a.id=d.applied_revision_id
      WHERE d.device_code IN ('MJHK-6A1CCCFD7F842D6F','MJHK-634C6740AFF203D0')),
  'global_active_revision_count',(SELECT count(*) FROM public.tv_publication_state WHERE active_revision_id IS NOT NULL),
  'profile',(SELECT jsonb_agg(jsonb_build_object('id',id,'name',name,'updated_at',updated_at,
      'font_key_present',theme ? 'running_text_font_size_px','font_size',theme->'running_text_font_size_px')) FROM public.tv_display_profiles)
)) AS hf01_verification;
