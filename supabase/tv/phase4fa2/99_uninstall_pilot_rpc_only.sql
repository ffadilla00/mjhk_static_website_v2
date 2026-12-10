-- MJHK TV Phase 4F-A2 - uninstall RPCs ONLY.
-- Use ONLY before any pilot revision has been assigned.
-- Does not revert already-assigned revisions, if any.
BEGIN;
DROP FUNCTION IF EXISTS public.tv_admin_publish_pilot_config(text,text,boolean,jsonb);
DROP FUNCTION IF EXISTS public.tv_admin_pilot_preflight(text,boolean);
COMMIT;
