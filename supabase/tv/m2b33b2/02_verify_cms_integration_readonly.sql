-- Select ALL or run without selecting text. No writes.
SELECT jsonb_pretty(jsonb_build_object(
  'mode','READ_ONLY','phase','M2-B3.3B.2',
  'functions',(SELECT jsonb_agg(jsonb_build_object('signature',sig,'installed',fn IS NOT NULL,
    'anon_denied',CASE WHEN fn IS NOT NULL THEN NOT has_function_privilege('anon',fn,'EXECUTE') END,
    'authenticated_correct',CASE WHEN fn IS NOT NULL THEN has_function_privilege('authenticated',fn,'EXECUTE')=admin_rpc END,
    'service_denied',CASE WHEN fn IS NOT NULL THEN NOT has_function_privilege('service_role',fn,'EXECUTE') END
  ) ORDER BY sig) FROM (SELECT v.*,to_regprocedure(sig)::oid fn FROM (VALUES
    ('public.tv_admin_m2b33b2_running_text(uuid,timestamptz,text,jsonb)',true),
    ('public.tv_admin_m2b33b2_theme(uuid,jsonb,jsonb)',true),
    ('public.tv_admin_m2b33b2_prayer_global(timestamptz,jsonb)',true),
    ('public.tv_admin_m2b33b2_prayer_rules(jsonb)',true),
    ('public.tv_admin_m2b33b2_manual_save(uuid,timestamptz,jsonb,integer)',true),
    ('public.tv_admin_m2b33b2_manual_playlist(uuid,timestamptz,boolean,integer,text)',true),
    ('public.tv_admin_m2b33b2_set_home(uuid,uuid,text,text,integer,text)',true),
    ('public.tv_admin_m2b33b2_dedicated(text,timestamptz,uuid,text,text,boolean,text)',true),
    ('public.tv_admin_m2b33b2_website_approve(text,bigint,date,timestamptz,jsonb)',true),
    ('public.tv_m2b33b2_require_pilot()',false),('public.tv_m2b33b2_enqueue()',false)
  ) v(sig,admin_rpc)) checks),
  'queue',(SELECT to_jsonb(q)-'requested_by' FROM public.tv_auto_publication_pilot q WHERE id),
  'devices',(SELECT jsonb_agg(jsonb_build_object('name',d.name,'desired',d.desired_revision_id,'applied',d.applied_revision_id,
      'synced',d.desired_revision_id IS NOT DISTINCT FROM d.applied_revision_id,'revision_number',r.revision_number)
    ORDER BY d.name) FROM public.tv_devices d LEFT JOIN public.tv_config_revisions r ON r.id=d.desired_revision_id
    WHERE d.device_code IN ('MJHK-6A1CCCFD7F842D6F','MJHK-634C6740AFF203D0')),
  'private_bucket',EXISTS(SELECT 1 FROM storage.buckets WHERE id='tv-content' AND NOT public),
  'global_active_revision_count',(SELECT count(*) FROM public.tv_publication_state WHERE active_revision_id IS NOT NULL),
  'publisher_unchanged',md5(pg_get_functiondef(to_regprocedure('public.tv_admin_publish_pilot_config(text,text,boolean,jsonb)')))='df4b854e0983a7162a49460717a8e4f9',
  'pending_guard_unchanged',md5(pg_get_functiondef(to_regprocedure('public.tv_admin_pilot_preflight(text,boolean)')))='8587070a4cd915a73b7875fd9b15fade',
  'builder_source_freshness',position('k.updated_at IS NOT DISTINCT FROM' IN pg_get_functiondef(to_regprocedure('public.tv_m2b33b_build_snapshot_internal()')))>0,
  'historical_media',jsonb_build_object(
    'retired_published_rows',(SELECT count(*) FROM public.tv_content WHERE status='published' AND source_id LIKE '%:retired:%'),
    'retired_published_missing_objects',(SELECT count(*) FROM public.tv_content c WHERE c.status='published' AND c.source_id LIKE '%:retired:%'
      AND NOT EXISTS(SELECT 1 FROM storage.objects o WHERE o.bucket_id='tv-content' AND o.name=c.storage_path)),
    'retired_active_playlist_rows',(SELECT count(*) FROM public.tv_content c JOIN public.tv_playlist_items p ON p.content_id=c.id
      WHERE c.source_id LIKE '%:retired:%' AND p.active)
  ),
  'pilot_revision_website_items',COALESCE((SELECT jsonb_agg(jsonb_build_object('source_id',c->>'source_id',
      'source_type',c->>'source_type','date',c#>>'{metadata,website_bridge,source_date}',
      'title',c->>'title','duration',i->>'duration_seconds'))
    FROM public.tv_devices d JOIN public.tv_config_revisions r ON r.id=d.desired_revision_id
    CROSS JOIN LATERAL jsonb_array_elements(r.snapshot->'playlist_items') i
    JOIN LATERAL jsonb_array_elements(r.snapshot->'content') c ON c->>'id'=i->>'content_id'
    WHERE d.device_code='MJHK-6A1CCCFD7F842D6F' AND c->>'source_type' IN ('agenda','finance')
  ),'[]'::jsonb)
)) AS mjhk_b2_verification;
