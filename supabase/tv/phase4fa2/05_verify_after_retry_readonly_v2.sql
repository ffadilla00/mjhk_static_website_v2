-- MJHK TV 4F-A2 V2: READ ONLY compare pilot + TV MASJID after retry
SELECT d.name, d.device_code, d.desired_revision_id, dr.revision_number AS desired_number,
       dr.status AS desired_status, d.applied_revision_id,
       ar.revision_number AS applied_number, d.network_status
FROM public.tv_devices d
LEFT JOIN public.tv_config_revisions dr ON dr.id=d.desired_revision_id
LEFT JOIN public.tv_config_revisions ar ON ar.id=d.applied_revision_id
WHERE d.name IN ('MJHK E2E TV A','TV MASJID') ORDER BY d.name;

SELECT id,revision_number,status,
       jsonb_array_length(coalesce(snapshot->'running_text','[]'::jsonb)) AS running_text_count,
       coalesce((SELECT bool_and(x ? 'text' AND x ? 'enabled' AND jsonb_typeof(x->'text')='string'
                              AND jsonb_typeof(x->'enabled')='boolean')
                 FROM jsonb_array_elements(snapshot->'running_text') AS x),true) AS canonical_running_text
FROM public.tv_config_revisions
WHERE revision_number>=6 ORDER BY revision_number;

SELECT active_revision_id FROM public.tv_publication_state WHERE id=1;
