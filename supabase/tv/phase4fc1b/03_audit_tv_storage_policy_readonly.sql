-- Phase 4F-C1B read-only Storage policy audit.
-- Existing CMS uploads use cms-slideshow/<authenticated_admin_uuid>/... paths.
SELECT schemaname,tablename,policyname,permissive,roles,cmd,qual,with_check
FROM pg_catalog.pg_policies
WHERE schemaname='storage' AND tablename='objects'
ORDER BY policyname;
