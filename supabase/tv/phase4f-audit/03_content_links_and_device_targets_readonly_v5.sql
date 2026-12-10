-- MJHK TV | Phase 4F-A V5 | Content Links & Device Target Preflight
-- READ ONLY. Does NOT publish, assign, acknowledge, or alter data.
-- Output: one row of JSON. Export to CSV and share the CSV.
WITH
  content_status_counts AS (
    SELECT COALESCE(
      jsonb_agg(jsonb_build_object('status', status, 'count', n) ORDER BY status),
      '[]'::jsonb
    ) AS val
    FROM (
      SELECT COALESCE(status::text, '(null)') AS status, count(*) AS n
      FROM public.tv_content
      GROUP BY 1
    ) t
  ),
  content_media_counts AS (
    SELECT jsonb_build_object(
      'total', count(*),
      'published', count(*) FILTER (WHERE status::text = 'published'),
      'with_storage_path', count(*) FILTER (WHERE nullif(btrim(storage_path), '') IS NOT NULL),
      'with_storage_url', count(*) FILTER (WHERE nullif(btrim(storage_url), '') IS NOT NULL),
      'with_body_text', count(*) FILTER (WHERE nullif(btrim(body_text), '') IS NOT NULL),
      'published_with_storage_path', count(*) FILTER (
        WHERE status::text = 'published' AND nullif(btrim(storage_path), '') IS NOT NULL
      )
    ) AS val
    FROM public.tv_content
  ),
  state_asset_counts AS (
    SELECT jsonb_build_object(
      'total', count(*),
      'enabled', count(*) FILTER (WHERE a.enabled IS TRUE),
      'enabled_missing_content', count(*) FILTER (WHERE a.enabled IS TRUE AND c.id IS NULL),
      'enabled_content_not_published', count(*) FILTER (
        WHERE a.enabled IS TRUE AND c.id IS NOT NULL AND c.status::text IS DISTINCT FROM 'published'
      ),
      'enabled_content_published', count(*) FILTER (
        WHERE a.enabled IS TRUE AND c.status::text = 'published'
      )
    ) AS val
    FROM public.tv_state_assets a
    LEFT JOIN public.tv_content c ON c.id = a.content_id
  ),
  state_asset_issues AS (
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
      'state_code', state_code,
      'content_found', content_found,
      'content_status', content_status
    ) ORDER BY state_code), '[]'::jsonb) AS val
    FROM (
      SELECT
        a.state_code,
        (c.id IS NOT NULL) AS content_found,
        c.status::text AS content_status
      FROM public.tv_state_assets a
      LEFT JOIN public.tv_content c ON c.id = a.content_id
      WHERE a.enabled IS TRUE
        AND (c.id IS NULL OR c.status::text IS DISTINCT FROM 'published')
      ORDER BY a.state_code
      LIMIT 30
    ) q
  ),
  playlist_counts AS (
    SELECT jsonb_build_object(
      'total', count(*),
      'active', count(*) FILTER (WHERE p.active IS TRUE),
      'active_missing_content', count(*) FILTER (WHERE p.active IS TRUE AND c.id IS NULL),
      'active_content_not_published', count(*) FILTER (
        WHERE p.active IS TRUE AND c.id IS NOT NULL AND c.status::text IS DISTINCT FROM 'published'
      ),
      'active_content_published', count(*) FILTER (
        WHERE p.active IS TRUE AND c.status::text = 'published'
      )
    ) AS val
    FROM public.tv_playlist_items p
    LEFT JOIN public.tv_content c ON c.id = p.content_id
  ),
  running_text_counts AS (
    SELECT jsonb_build_object(
      'total', count(*),
      'active', count(*) FILTER (WHERE active IS TRUE)
    ) AS val
    FROM public.tv_running_text
  ),
  device_target_counts AS (
    SELECT jsonb_build_object(
      'total', count(*),
      'enabled', count(*) FILTER (WHERE enabled IS TRUE),
      'enabled_paired_at_set', count(*) FILTER (WHERE enabled IS TRUE AND paired_at IS NOT NULL),
      'enabled_token_set', count(*) FILTER (WHERE enabled IS TRUE AND device_token_hash IS NOT NULL),
      'enabled_without_token', count(*) FILTER (WHERE enabled IS TRUE AND device_token_hash IS NULL),
      'enabled_without_pairing_date', count(*) FILTER (WHERE enabled IS TRUE AND paired_at IS NULL)
    ) AS val
    FROM public.tv_devices
  ),
  device_target_preview AS (
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
      'name', name,
      'enabled', enabled,
      'paired_at_set', paired_at IS NOT NULL,
      'token_set', device_token_hash IS NOT NULL,
      'network_status', network_status,
      'desired_set', desired_revision_id IS NOT NULL,
      'applied_set', applied_revision_id IS NOT NULL
    ) ORDER BY name), '[]'::jsonb) AS val
    FROM public.tv_devices
  ),
  profiles AS (
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
      'name', name,
      'is_default', is_default,
      'theme_type', jsonb_typeof(to_jsonb(theme)),
      'prayer_panel_side', prayer_panel_side
    ) ORDER BY name), '[]'::jsonb) AS val
    FROM public.tv_display_profiles
  ),
  publication AS (
    SELECT jsonb_build_object(
      'rows', count(*),
      'active_revision_assigned', count(*) FILTER (WHERE active_revision_id IS NOT NULL)
    ) AS val
    FROM public.tv_publication_state
  )
SELECT jsonb_pretty(jsonb_build_object(
  'phase', '4F-A content-links & target V5',
  'mode', 'READ_ONLY',
  'content_status_distribution', (SELECT val FROM content_status_counts),
  'content_media_metadata', (SELECT val FROM content_media_counts),
  'state_asset_links', (SELECT val FROM state_asset_counts),
  'state_asset_issues', (SELECT val FROM state_asset_issues),
  'playlist_links', (SELECT val FROM playlist_counts),
  'running_text', (SELECT val FROM running_text_counts),
  'device_target_counts', (SELECT val FROM device_target_counts),
  'device_target_preview', (SELECT val FROM device_target_preview),
  'display_profiles', (SELECT val FROM profiles),
  'publication', (SELECT val FROM publication),
  'notes', jsonb_build_array(
    'Checks only metadata and linked content status. Does NOT verify media file existence, URL access, or player parsing.',
    'Enabled-device targeting is a warning. Do not execute tv_admin_publish_config for this audit.',
    'Do not expose device tokens or secret hashes. None are selected in this query.'
  )
)) AS phase4fa_content_targets_v5;
