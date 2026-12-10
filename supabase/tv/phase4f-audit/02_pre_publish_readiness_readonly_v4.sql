-- MJHK TV Phase 4F-A, pre-publish readiness audit V4
-- READ ONLY: SELECT statements only. Does not publish, ACK, or modify revision pointers.
-- Output: one JSON report column. Run in Supabase SQL Editor.
WITH
revision_counts AS (
  SELECT COALESCE(jsonb_object_agg(status, n), '{}'::jsonb) AS data
  FROM (
    SELECT status, count(*) AS n
    FROM public.tv_config_revisions
    GROUP BY status
  ) c
),
publication AS (
  SELECT jsonb_build_object(
    'rows', count(*),
    'active_revision_assigned', count(*) FILTER (WHERE active_revision_id IS NOT NULL)
  ) AS data
  FROM public.tv_publication_state
),
devices AS (
  SELECT jsonb_build_object(
    'total', count(*),
    'enabled', count(*) FILTER (WHERE enabled),
    'desired_set', count(*) FILTER (WHERE desired_revision_id IS NOT NULL),
    'applied_set', count(*) FILTER (WHERE applied_revision_id IS NOT NULL),
    'both_set_equal', count(*) FILTER (
      WHERE desired_revision_id IS NOT NULL AND applied_revision_id IS NOT NULL
        AND desired_revision_id = applied_revision_id
    ),
    'enabled_devices_targeted_if_published', count(*) FILTER (WHERE enabled)
  ) AS data
  FROM public.tv_devices
),
prayer AS (
  SELECT jsonb_build_object(
    'total', count(*),
    'enabled', count(*) FILTER (WHERE enabled),
    'codes', COALESCE(jsonb_agg(prayer_code ORDER BY prayer_code), '[]'::jsonb),
    'publisher_count_guard_pass', count(*) = 6
  ) AS data
  FROM public.tv_prayer_rules
),
config_inventory AS (
  SELECT jsonb_build_object(
    'schema_meta_rows', (SELECT count(*) FROM public.tv_schema_meta WHERE id = 1),
    'system_settings_rows', (SELECT count(*) FROM public.tv_system_settings WHERE id = 1),
    'display_profiles', (SELECT count(*) FROM public.tv_display_profiles),
    'audio_rules', (SELECT count(*) FROM public.tv_audio_rules),
    'state_definitions_total', (SELECT count(*) FROM public.tv_state_definitions),
    'state_definitions_enabled', (SELECT count(*) FROM public.tv_state_definitions WHERE enabled),
    'state_assets_total', (SELECT count(*) FROM public.tv_state_assets),
    'state_assets_enabled', (SELECT count(*) FROM public.tv_state_assets WHERE enabled),
    'content_total', (SELECT count(*) FROM public.tv_content),
    'content_in_snapshot_status_published', (SELECT count(*) FROM public.tv_content WHERE status = 'published'),
    'playlist_total', (SELECT count(*) FROM public.tv_playlist_items),
    'playlist_in_snapshot_active', (SELECT count(*) FROM public.tv_playlist_items WHERE active),
    'running_text_total', (SELECT count(*) FROM public.tv_running_text),
    'running_text_in_snapshot_active', (SELECT count(*) FROM public.tv_running_text WHERE active),
    'playlist_item_device_links', (SELECT count(*) FROM public.tv_playlist_item_devices),
    'running_text_device_links', (SELECT count(*) FROM public.tv_running_text_devices)
  ) AS data
),
column_list AS (
  SELECT COALESCE(jsonb_object_agg(table_name, cols), '{}'::jsonb) AS data
  FROM (
    SELECT table_name, jsonb_agg(column_name ORDER BY ordinal_position) AS cols
    FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name IN (
      'tv_system_settings','tv_display_profiles','tv_prayer_rules',
      'tv_audio_rules','tv_state_definitions','tv_state_assets',
      'tv_content','tv_playlist_items','tv_running_text'
    )
    GROUP BY table_name
  ) c
),
recent_revisions AS (
  SELECT COALESCE(jsonb_agg(to_jsonb(x) ORDER BY x.revision_number DESC), '[]'::jsonb) AS data
  FROM (
    SELECT revision_number, status, jsonb_typeof(snapshot) AS snapshot_type,
           (SELECT jsonb_agg(k ORDER BY k)
            FROM jsonb_object_keys(CASE WHEN jsonb_typeof(snapshot) = 'object'
                                      THEN snapshot ELSE '{}'::jsonb END) AS k) AS snapshot_keys
    FROM public.tv_config_revisions
    ORDER BY revision_number DESC LIMIT 5
  ) x
)
SELECT jsonb_pretty(jsonb_build_object(
  'phase', '4F-A prepublish V4',
  'mode', 'READ_ONLY',
  'revision_counts', (SELECT data FROM revision_counts),
  'publication', (SELECT data FROM publication),
  'devices', (SELECT data FROM devices),
  'prayer_rules', (SELECT data FROM prayer),
  'config_inventory', (SELECT data FROM config_inventory),
  'source_column_inventory', (SELECT data FROM column_list),
  'recent_revision_metadata', (SELECT data FROM recent_revisions),
  'readiness_notes', jsonb_build_array(
    'This report DOES NOT validate player parser compatibility.',
    'publisher includes only published tv_content, active playlist/running text, enabled state assets and rules.',
    'Publishing assigns every enabled device, not only paired devices.',
    'No publish/ACK/draft conversion is performed.'
  )
)) AS phase4fa_pre_publish_readiness_v4;
