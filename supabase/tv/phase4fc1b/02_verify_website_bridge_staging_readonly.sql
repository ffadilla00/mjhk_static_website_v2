-- Phase 4F-C1B: install + stored candidate boundary verifier (READ-ONLY).
-- Safe before staging; re-run after staging and review. No changes.
WITH bridge AS (
  SELECT c.id,c.source_type,c.source_id,c.status,c.storage_bucket,c.storage_path,
         c.metadata,p.id AS playlist_id,p.active,p.device_scope,p.duration_seconds,p.sort_order
    FROM public.tv_content c
    LEFT JOIN public.tv_playlist_items p ON p.content_id=c.id
   WHERE c.source_type IN ('agenda','finance')
), pilot AS (
  SELECT id,name,device_code,desired_revision_id,applied_revision_id
  FROM public.tv_devices WHERE device_code='MJHK-6A1CCCFD7F842D6F'
), mosque AS (
  SELECT id,name,device_code,desired_revision_id,applied_revision_id
  FROM public.tv_devices WHERE device_code='MJHK-634C6740AFF203D0'
)
SELECT pg_catalog.jsonb_pretty(pg_catalog.jsonb_build_object(
  'phase','4F-C1B', 'read_only',true,
  'stage_rpc_installed',pg_catalog.to_regprocedure('public.tv_admin_bridge_stage_draft(text,bigint,smallint,text,text)') IS NOT NULL,
  'review_rpc_installed',pg_catalog.to_regprocedure('public.tv_admin_bridge_review_draft(uuid,text,integer,integer)') IS NOT NULL,
  'stage_security_definer',COALESCE((SELECT p.prosecdef FROM pg_catalog.pg_proc p
    WHERE p.oid=pg_catalog.to_regprocedure('public.tv_admin_bridge_stage_draft(text,bigint,smallint,text,text)')),false),
  'review_security_definer',COALESCE((SELECT p.prosecdef FROM pg_catalog.pg_proc p
    WHERE p.oid=pg_catalog.to_regprocedure('public.tv_admin_bridge_review_draft(uuid,text,integer,integer)')),false),
  'staged_content_count',(SELECT pg_catalog.count(*) FROM bridge),
  'staged_approved_count',(SELECT pg_catalog.count(*) FROM bridge WHERE metadata->'website_bridge'->>'decision'='approved'),
  'unsafe_active_playlist_count',(SELECT pg_catalog.count(*) FROM bridge WHERE active IS TRUE),
  'unsafe_scope_count',(SELECT pg_catalog.count(*) FROM bridge WHERE device_scope IS DISTINCT FROM 'selected'),
  'non_draft_bridge_count',(SELECT pg_catalog.count(*) FROM bridge WHERE status IS DISTINCT FROM 'draft'),
  'missing_pilot_relation_count',(SELECT pg_catalog.count(*) FROM bridge b WHERE b.playlist_id IS NOT NULL AND
    NOT EXISTS(SELECT 1 FROM public.tv_playlist_item_devices j JOIN pilot v ON v.id=j.device_id
               WHERE j.playlist_item_id=b.playlist_id)),
  'other_device_relation_count',(SELECT pg_catalog.count(*) FROM bridge b
    JOIN public.tv_playlist_item_devices j ON j.playlist_item_id=b.playlist_id
    WHERE j.device_id IS DISTINCT FROM (SELECT id FROM pilot LIMIT 1)),
  'pilot',(SELECT pg_catalog.jsonb_build_object('name',name,'desired',desired_revision_id,
               'applied',applied_revision_id) FROM pilot LIMIT 1),
  'tv_masjid',(SELECT pg_catalog.jsonb_build_object('name',name,'desired',desired_revision_id,
               'applied',applied_revision_id) FROM mosque LIMIT 1),
  'global_active_revision_id',(SELECT active_revision_id FROM public.tv_publication_state LIMIT 1)
)) AS phase4fc1b_staging_contract_readonly;
