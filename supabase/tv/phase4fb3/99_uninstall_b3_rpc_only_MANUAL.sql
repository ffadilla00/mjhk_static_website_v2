-- OPTIONAL MANUAL ROLLBACK of Phase 4F-B3 queue RPC/trigger.
-- Does not delete commands, revisions, devices, or media.
-- Do NOT run in normal installation; only after reverting the 4F-B3 UI.
BEGIN;
REVOKE ALL ON FUNCTION public.tv_admin_queue_pilot_sync_now(text,uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.tv_admin_queue_pilot_sync_now(text,uuid) FROM authenticated;
DROP FUNCTION IF EXISTS public.tv_admin_queue_pilot_sync_now(text,uuid);
DROP TRIGGER IF EXISTS trg_tv_guard_active_sync_now_insert ON public.tv_device_commands;
DROP FUNCTION IF EXISTS public.tv_guard_active_sync_now_insert();
COMMIT;
