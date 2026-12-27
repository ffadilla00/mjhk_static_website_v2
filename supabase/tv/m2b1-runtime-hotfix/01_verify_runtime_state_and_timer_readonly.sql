-- M2-B1.1 verification only. No data or schema changes.
WITH state_map(runtime_state,database_state) AS (
  VALUES ('NORMAL','NORMAL'),('PRE_ADHAN','ADHAN_COUNTDOWN'),
    ('ADHAN','ADHAN_PAUSE'),('IQAMAH_COUNTDOWN','IQAMAH_COUNTDOWN'),
    ('IQAMAH','IQAMAH_PAUSE'),('SALAT','SALAT'),
    ('PRAYER_PROHIBITION','FORBIDDEN_PRAYER'),('SYURUQ','SYURUQ_WAIT'),
    ('ISYRAQ','ISYRAQ'),('IMSAK','IMSAK'),
    ('FRIDAY_PRE_ADHAN','JUMAT_PRE_ADHAN'),
    ('FRIDAY_KHUTBAH','JUMAT_ADHAN_KHUTBAH'),('FRIDAY_SALAT','SALAT_JUMAT')
), pilot AS (
  SELECT d.name,d.desired_revision_id,d.applied_revision_id,d.last_seen_at,d.current_state,
         d.remaining_seconds,d.network_status,r.revision_number,r.snapshot
  FROM public.tv_devices d
  LEFT JOIN public.tv_config_revisions r ON r.id=d.applied_revision_id
  WHERE d.device_code='MJHK-6A1CCCFD7F842D6F'
)
SELECT jsonb_build_object(
  'mode','READ_ONLY',
  'all_state_codes_exist',(SELECT count(s.state_code)=13 FROM state_map m
    LEFT JOIN public.tv_state_definitions s ON s.state_code=m.database_state),
  'state_map',(SELECT jsonb_agg(jsonb_build_object('runtime',m.runtime_state,'database',m.database_state,
    'exists',s.state_code IS NOT NULL,'enabled',s.enabled) ORDER BY m.runtime_state)
    FROM state_map m LEFT JOIN public.tv_state_definitions s ON s.state_code=m.database_state),
  'pilot',(SELECT to_jsonb(p)-'snapshot' FROM pilot p),
  'applied_timers',(SELECT jsonb_build_object('syuruq_wait_minutes',p.snapshot#>'{system_settings,syuruq_wait_minutes}',
    'isyraq_duration_minutes',p.snapshot#>'{system_settings,isyraq_duration_minutes}',
    'prayer_rules',(SELECT jsonb_agg(jsonb_build_object('prayer_code',x->'prayer_code',
      'enabled',x->'enabled','adhan_countdown_minutes',x->'adhan_countdown_minutes',
      'iqamah_countdown_minutes',x->'iqamah_countdown_minutes'))
      FROM jsonb_array_elements(COALESCE(p.snapshot->'prayer_rules','[]'::jsonb)) x)) FROM pilot p),
  'applied_beep_counts',(SELECT jsonb_build_object(
    'adhan',p.snapshot#>'{system_settings,beep_adhan_count}',
    'iqamah',p.snapshot#>'{system_settings,beep_iqamah_count}',
    'forbidden',p.snapshot#>'{system_settings,beep_forbidden_count}',
    'isyraq',p.snapshot#>'{system_settings,beep_isyraq_count}',
    'imsak',p.snapshot#>'{system_settings,beep_imsak_count}') FROM pilot p),
  'global_active_revision_id',(SELECT active_revision_id FROM public.tv_publication_state LIMIT 1),
  'tv_masjid',(SELECT jsonb_build_object('desired',d.desired_revision_id,'applied',d.applied_revision_id)
    FROM public.tv_devices d WHERE d.device_code='MJHK-634C6740AFF203D0')
) AS mjhk_m2b1_runtime_verify;
