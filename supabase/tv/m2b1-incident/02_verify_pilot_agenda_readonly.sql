-- M2-B1 audit. Run after installing and again after activation/publish.
SELECT jsonb_build_object(
  'mode','READ_ONLY',
  'activation_rpc_installed',to_regprocedure('public.tv_admin_bridge_pilot_activate_agenda(uuid,text)') IS NOT NULL,
  'projected_empty_guard_installed',COALESCE(pg_get_functiondef(
    to_regprocedure('public.tv_admin_publish_pilot_config(text,text,boolean,jsonb)'))
    LIKE '%M2B1_PROJECTED_PLAYLIST_GUARD%',false),
  'global_active_revision_id',(SELECT active_revision_id FROM public.tv_publication_state LIMIT 1),
  'devices',(SELECT jsonb_agg(jsonb_build_object('name',d.name,'desired',d.desired_revision_id,
    'applied',d.applied_revision_id,'revision_number',r.revision_number,
    'playlist_count',jsonb_array_length(COALESCE(r.snapshot->'playlist_items','[]'::jsonb)),
    'playlist',r.snapshot->'playlist_items'))
    FROM public.tv_devices d LEFT JOIN public.tv_config_revisions r ON r.id=d.desired_revision_id
    WHERE d.device_code IN ('MJHK-6A1CCCFD7F842D6F','MJHK-634C6740AFF203D0')),
  'latest_completed_finance',(SELECT jsonb_build_object('id',k.id,'period_end',k.periode_akhir)
    FROM public.keuangan k WHERE k.status='publish' AND k.periode_awal IS NOT NULL
      AND k.periode_akhir IS NOT NULL AND k.periode_akhir-k.periode_awal=6
      AND k.periode_akhir<=(timezone('Asia/Jakarta',now()))::date
    ORDER BY k.periode_akhir DESC,k.tanggal_publish DESC NULLS LAST,k.id DESC LIMIT 1),
  'agenda',(SELECT COALESCE(jsonb_agg(jsonb_build_object('title',c.title,'content_id',c.id,
    'source_date',c.metadata#>>'{website_bridge,source_date}','status',c.status,
    'decision',c.metadata#>>'{website_bridge,decision}','active',pi.active,
    'duration_seconds',pi.duration_seconds,'ends_at',pi.ends_at,'device_scope',pi.device_scope,
    'pilot_only',(SELECT count(*)=1 AND bool_and(d.device_code='MJHK-6A1CCCFD7F842D6F')
      FROM public.tv_playlist_item_devices rel JOIN public.tv_devices d ON d.id=rel.device_id
      WHERE rel.playlist_item_id=pi.id)))
    ,'[]'::jsonb) FROM public.tv_content c LEFT JOIN public.tv_playlist_items pi ON pi.content_id=c.id
    WHERE c.source_type='agenda')
) AS mjhk_m2b1_verification;
