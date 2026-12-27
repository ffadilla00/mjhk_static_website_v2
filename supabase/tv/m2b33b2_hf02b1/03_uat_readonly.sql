-- HF02B1 UAT. Run before and after each scenario. No mutations.
SELECT state,generation,handled_generation,attempts,last_error,last_revision_id
FROM public.tv_auto_publication_pilot;

SELECT count(*) AS revision_count,max(revision_number) AS highest_revision
FROM public.tv_config_revisions;

SELECT d.name,d.device_code,d.desired_revision_id,dr.revision_number AS desired_number,
       d.applied_revision_id,ar.revision_number AS applied_number
FROM public.tv_devices d
LEFT JOIN public.tv_config_revisions dr ON dr.id=d.desired_revision_id
LEFT JOIN public.tv_config_revisions ar ON ar.id=d.applied_revision_id
WHERE d.device_code IN ('MJHK-6A1CCCFD7F842D6F','MJHK-634C6740AFF203D0');
SELECT active_revision_id FROM public.tv_publication_state;

SELECT c.id AS content_id,c.title,c.status,c.source_type,c.updated_at AS content_updated_at,
       c.content_type,c.metadata->>'duration_seconds' AS content_duration,
       c.metadata->>'always_show' AS always_show,
       c.metadata->>'starts_at' AS content_starts_at,c.metadata->>'ends_at' AS content_ends_at,
       p.id AS playlist_id,p.active,p.sort_order,p.duration_seconds,p.priority,p.device_scope,p.starts_at,p.ends_at,
       (SELECT count(*) FROM public.tv_playlist_item_devices l WHERE l.playlist_item_id=p.id) AS link_count,
       (SELECT count(*) FROM public.tv_playlist_item_devices l JOIN public.tv_devices d ON d.id=l.device_id
        WHERE l.playlist_item_id=p.id AND d.device_code='MJHK-6A1CCCFD7F842D6F') AS pilot_link_count
FROM public.tv_content c LEFT JOIN public.tv_playlist_items p ON p.content_id=c.id
WHERE c.source_type IS NULL OR c.source_type='manual'
ORDER BY c.title,c.id;
