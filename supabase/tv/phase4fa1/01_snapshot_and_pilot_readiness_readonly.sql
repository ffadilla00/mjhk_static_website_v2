-- MJHK TV Phase 4F-A1 | READ-ONLY live readiness & pilot isolation
-- This is ONE SELECT statement. Export the result as CSV.
-- No publish, no writes, no credentials, no assignment, no ACK.
-- Requires schemas already observed in Phase 4F-A V3/V4/V5.
WITH
content_counts AS (
  SELECT
    count(*) AS total,
    count(*) FILTER (WHERE status = 'draft') AS draft,
    count(*) FILTER (WHERE status = 'published') AS published,
    count(*) FILTER (WHERE storage_path IS NOT NULL AND btrim(storage_path) <> '') AS with_storage_path,
    count(*) FILTER (WHERE status = 'published' AND storage_path IS NOT NULL AND btrim(storage_path) <> '') AS published_with_storage_path
  FROM public.tv_content
),
asset_counts AS (
  SELECT
    count(*) FILTER (WHERE a.enabled) AS enabled,
    count(*) FILTER (WHERE a.enabled AND a.content_id IS NULL) AS no_content_id,
    count(*) FILTER (WHERE a.enabled AND a.content_id IS NOT NULL AND c.id IS NULL) AS missing_content_row,
    count(*) FILTER (WHERE a.enabled AND c.status = 'draft') AS references_draft,
    count(*) FILTER (WHERE a.enabled AND c.status = 'published') AS references_published,
    count(*) FILTER (WHERE a.enabled AND c.id IS NOT NULL AND c.status IS DISTINCT FROM 'published') AS references_other_status,
    count(*) FILTER (WHERE a.enabled AND c.id IS NOT NULL AND c.status = 'published'
                       AND (c.storage_path IS NULL OR btrim(c.storage_path) = '')
                       AND (c.body_text IS NULL OR btrim(c.body_text) = '')) AS published_without_path_or_text
  FROM public.tv_state_assets a
  LEFT JOIN public.tv_content c ON c.id = a.content_id
),
asset_issues AS (
  SELECT coalesce(jsonb_agg(
      jsonb_build_object(
        'state_code', a.state_code,
        'issue', CASE
          WHEN a.content_id IS NULL THEN 'NO_CONTENT_ID_CHECK_IF_OPTIONAL'
          WHEN c.id IS NULL THEN 'MISSING_CONTENT_RECORD'
          WHEN c.status = 'draft' THEN 'REFERENCES_DRAFT_OMITTED_FROM_PUBLISHER_CONTENT'
          WHEN c.status IS DISTINCT FROM 'published' THEN 'REFERENCES_NON_PUBLISHED_CONTENT'
          ELSE 'UNCLASSIFIED'
        END
      ) ORDER BY a.state_code
    ), '[]'::jsonb) AS val
  FROM public.tv_state_assets a
  LEFT JOIN public.tv_content c ON c.id = a.content_id
  WHERE a.enabled
    AND (a.content_id IS NULL OR c.id IS NULL OR c.status IS DISTINCT FROM 'published')
),
playlist_counts AS (
  SELECT
    count(*) AS total,
    count(*) FILTER (WHERE pi.active) AS active,
    count(*) FILTER (WHERE pi.active AND c.id IS NULL) AS active_missing_content,
    count(*) FILTER (WHERE pi.active AND c.id IS NOT NULL
                       AND c.status IS DISTINCT FROM 'published') AS active_non_published_content,
    count(*) FILTER (WHERE pi.active AND c.status = 'published') AS active_published_content
  FROM public.tv_playlist_items pi
  LEFT JOIN public.tv_content c ON c.id = pi.content_id
),
rule_counts AS (
  SELECT count(*) AS total, count(*) FILTER (WHERE enabled) AS enabled
  FROM public.tv_prayer_rules
),
profile_counts AS (
  SELECT count(*) AS total, count(*) FILTER (WHERE is_default) AS defaults
  FROM public.tv_display_profiles
),
system_counts AS (
  SELECT count(*) AS total FROM public.tv_system_settings WHERE id = 1
),
schema_counts AS (
  SELECT count(*) AS total FROM public.tv_schema_meta WHERE id = 1
),
revision_counts AS (
  SELECT count(*) FILTER (WHERE status = 'draft') AS draft,
         count(*) FILTER (WHERE status = 'published') AS published,
         count(*) FILTER (WHERE status = 'superseded') AS superseded
  FROM public.tv_config_revisions
),
pub AS (
  SELECT count(*) AS rows,
         count(*) FILTER (WHERE active_revision_id IS NOT NULL) AS active_assigned
  FROM public.tv_publication_state WHERE id = 1
),
targets AS (
  SELECT
    count(*) AS total,
    count(*) FILTER (WHERE enabled) AS enabled,
    count(*) FILTER (WHERE enabled AND device_token_hash IS NOT NULL) AS enabled_with_token,
    count(*) FILTER (WHERE enabled AND paired_at IS NOT NULL) AS enabled_with_pairing,
    count(*) FILTER (WHERE enabled AND device_token_hash IS NULL) AS enabled_without_token,
    count(*) FILTER (WHERE enabled AND name = 'MJHK E2E TV A') AS pilot_named_enabled
  FROM public.tv_devices
),
target_preview AS (
  SELECT coalesce(jsonb_agg(
    jsonb_build_object(
      'name', d.name,
      'enabled', d.enabled,
      'paired', (d.device_token_hash IS NOT NULL AND d.paired_at IS NOT NULL),
      'network_status', d.network_status,
      'desired_set', d.desired_revision_id IS NOT NULL,
      'applied_set', d.applied_revision_id IS NOT NULL
    ) ORDER BY d.name
  ),'[]'::jsonb) AS val
  FROM public.tv_devices d
),
routine_checks AS (
  SELECT
    bool_or(p.proname = 'tv_admin_publish_config') AS has_publisher,
    bool_or(p.proname = 'tv_device_get_revision') AS has_revision_getter,
    bool_or(p.proname = 'tv_device_ack_revision') AS has_revision_ack,
    bool_or(p.proname = 'tv_device_bootstrap') AS has_bootstrap,
    bool_or(
      p.proname = 'tv_device_get_revision'
      AND position('ps.active_revision_id' IN lower(pg_get_functiondef(p.oid))) > 0
    ) AS get_revision_can_fallback_to_global_active,
    bool_or(
      p.proname = 'tv_admin_publish_config'
      AND position('update public.tv_devices' IN lower(pg_get_functiondef(p.oid))) > 0
    ) AS publisher_has_device_update
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname IN (
      'tv_admin_publish_config',
      'tv_device_get_revision',
      'tv_device_ack_revision',
      'tv_device_bootstrap'
    )
)
SELECT jsonb_pretty(jsonb_build_object(
  'phase', '4F-A1',
  'mode', 'READ_ONLY',
  'generated_at', now(),
  'snapshot_preflight', jsonb_build_object(
    'content', (SELECT to_jsonb(x) FROM content_counts x),
    'state_assets', (SELECT to_jsonb(x) FROM asset_counts x),
    'state_asset_issue_details', (SELECT val FROM asset_issues),
    'playlist', (SELECT to_jsonb(x) FROM playlist_counts x),
    'prayer_rules', (SELECT to_jsonb(x) FROM rule_counts x),
    'display_profiles', (SELECT to_jsonb(x) FROM profile_counts x),
    'system_settings', (SELECT to_jsonb(x) FROM system_counts x),
    'schema_meta', (SELECT to_jsonb(x) FROM schema_counts x)
  ),
  'publication_state', (SELECT to_jsonb(x) FROM pub x),
  'revisions', (SELECT to_jsonb(x) FROM revision_counts x),
  'pilot_isolation', jsonb_build_object(
    'target_counts', (SELECT to_jsonb(x) FROM targets x),
    'device_preview', (SELECT val FROM target_preview),
    'rpc_inventory', (SELECT to_jsonb(x) FROM routine_checks x),
    'global_rpc_is_not_pilot_safe', true
  ),
  'release_gate', jsonb_build_object(
    'prayer_rules_exactly_six',
      (SELECT total = 6 AND enabled = 6 FROM rule_counts),
    'settings_present', (SELECT total = 1 FROM system_counts),
    'schema_meta_present', (SELECT total = 1 FROM schema_counts),
    'single_default_profile', (SELECT defaults = 1 FROM profile_counts),
    'no_enabled_asset_with_missing_content',
      (SELECT no_content_id = 0 AND missing_content_row = 0 FROM asset_counts),
    'no_enabled_asset_refs_to_unpublished_content',
      (SELECT references_draft = 0 AND references_other_status = 0 FROM asset_counts),
    'active_playlist_has_only_published_content',
      (SELECT active_missing_content = 0 AND active_non_published_content = 0 FROM playlist_counts),
    'pilot_is_only_enabled_device',
      (SELECT enabled = 1 AND pilot_named_enabled = 1 FROM targets),
    'single_target_publisher_exists', false
  ),
  'notes', jsonb_build_array(
    'READ ONLY. This report does not prove playable media URLs or validate the player parser.',
    'MAINTENANCE can be optional, but must be explicitly classified before publish.',
    'Old tv_admin_publish_config updates all enabled devices and global active pointer.',
    'Do not disable other devices to fake pilot isolation.',
    'A pilot implementation must NOT change global active revision pointer.',
    'Do not call tv_admin_publish_config for single-device pilot.'
  )
)) AS phase4fa1_live_preflight;
