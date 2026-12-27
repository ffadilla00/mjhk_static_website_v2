-- Select ALL this file or run with no selected text. No writes.
SELECT jsonb_pretty(jsonb_build_object(
  'mode','READ_ONLY','phase','M2-B3.3B.2 preflight',
  'private_bucket',EXISTS(SELECT 1 FROM storage.buckets WHERE id='tv-content' AND NOT public),
  'global_active_revision_count',(SELECT count(*) FROM public.tv_publication_state WHERE active_revision_id IS NOT NULL),
  'devices',(SELECT jsonb_agg(jsonb_build_object('name',d.name,'desired',d.desired_revision_id,'applied',d.applied_revision_id,
      'synced',d.desired_revision_id IS NOT DISTINCT FROM d.applied_revision_id,'desired_number',r.revision_number,
      'active_sync_commands',(SELECT count(*) FROM public.tv_device_commands c WHERE c.device_id=d.id AND c.command_type='sync_now'
        AND c.status IN ('pending','delivered') AND c.expires_at>now())) ORDER BY d.name)
    FROM public.tv_devices d LEFT JOIN public.tv_config_revisions r ON r.id=d.desired_revision_id
    WHERE d.device_code IN ('MJHK-6A1CCCFD7F842D6F','MJHK-634C6740AFF203D0')),
  'queue',(SELECT to_jsonb(q)-'requested_by' FROM public.tv_auto_publication_pilot q WHERE id),
  'guards',jsonb_build_object(
    'publisher_unchanged',md5(pg_get_functiondef(to_regprocedure('public.tv_admin_publish_pilot_config(text,text,boolean,jsonb)')))='df4b854e0983a7162a49460717a8e4f9',
    'preflight_unchanged',md5(pg_get_functiondef(to_regprocedure('public.tv_admin_pilot_preflight(text,boolean)')))='8587070a4cd915a73b7875fd9b15fade',
    'queue_rpc_unchanged',md5(pg_get_functiondef(to_regprocedure('public.tv_admin_queue_pilot_sync_now(text,uuid)')))='cccbcb7371ddf877b2a52242073240c6',
    'active_sync_guard_unchanged',md5(pg_get_functiondef(to_regprocedure('public.tv_guard_active_sync_now_insert()')))='72e8ad31bc5051cda1887fe7e73f9eff',
    'b1_pending_guard',position('d.desired_revision_id IS DISTINCT FROM d.applied_revision_id'
       IN pg_get_functiondef(to_regprocedure('public.tv_m2b33b_auto_prepare()')))>0
  ),
  'agenda_current_candidates',COALESCE((
    SELECT jsonb_agg(jsonb_build_object('id',k.id,'title',k.judul,'source_date',k.tanggal,
      'content_id',c.id,'status',c.status,'old_date',c.metadata#>>'{website_bridge,source_date}',
      'same_url',k.poster_url IS NOT DISTINCT FROM c.metadata#>>'{website_bridge,source_url}',
      'same_updated_at',to_jsonb(k.updated_at) IS NOT DISTINCT FROM c.metadata#>'{website_bridge,source_updated_at}',
      'playlist_active',EXISTS(SELECT 1 FROM public.tv_playlist_items p WHERE p.content_id=c.id AND p.active)))
    FROM public.kajian k LEFT JOIN public.tv_content c ON c.source_type='agenda' AND c.source_id=k.id::text
    WHERE k.status='publish' AND k.tanggal>=timezone('Asia/Jakarta',now())::date
  ),'[]'::jsonb),
  'latest_weekly_finance',(
    SELECT jsonb_build_object('id',f.id,'period_end',f.periode_akhir,'two_pages',f.image_url IS NOT NULL AND f.image_url_page_2 IS NOT NULL,
      'approved_pages',(SELECT count(*) FROM public.tv_content c JOIN public.tv_playlist_items p ON p.content_id=c.id
        WHERE c.source_type='finance' AND c.source_id IN (f.id::text||':p1',f.id::text||':p2') AND c.status='published' AND p.active),
      'source_version_matches',(SELECT count(*) FROM public.tv_content c
        WHERE c.source_type='finance' AND c.source_id IN (f.id::text||':p1',f.id::text||':p2')
          AND f.periode_akhir::text=c.metadata#>>'{website_bridge,source_date}'
          AND to_jsonb(f.updated_at) IS NOT DISTINCT FROM c.metadata#>'{website_bridge,source_updated_at}'
          AND (CASE WHEN c.source_id LIKE '%:p1' THEN f.image_url ELSE f.image_url_page_2 END)=c.metadata#>>'{website_bridge,source_url}'))
    FROM public.keuangan f WHERE f.status='publish' AND f.periode_akhir-f.periode_awal=6 AND f.periode_akhir<=timezone('Asia/Jakarta',now())::date
    ORDER BY f.periode_akhir DESC,f.tanggal_publish DESC NULLS LAST,f.id DESC LIMIT 1
  ),
  'builder_backup_available',to_regprocedure('public.tv_m2b33b_build_snapshot_internal()') IS NOT NULL,
  'b2_already_installed',to_regprocedure('public.tv_admin_m2b33b2_website_approve(text,bigint,date,timestamptz,jsonb)') IS NOT NULL
)) AS mjhk_b2_preflight;
