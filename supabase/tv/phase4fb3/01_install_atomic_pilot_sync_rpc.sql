-- MJHK TV Phase 4F-B3: atomic pilot-only Sync Now queue integration.
-- INSTALL ONLY. This SQL creates guard functions/trigger; it does not enqueue commands,
-- publish revisions, or change any device revision pointer.
-- Use Supabase SQL Editor and execute the WHOLE FILE in one transaction.
BEGIN;

DO $preflight$
BEGIN
  IF to_regclass('public.tv_devices') IS NULL OR
     to_regclass('public.tv_device_commands') IS NULL OR
     to_regprocedure('public.is_mjhk_admin()') IS NULL THEN
    RAISE EXCEPTION 'PHASE4FB3_REQUIRED_CONTRACT_MISSING';
  END IF;
END
$preflight$;

-- This guard covers BOTH this RPC and legacy Phase 4E direct INSERTs.
-- A dynamic partial unique index cannot represent expires_at > now() safely,
-- so each sync_now INSERT is serialized by an advisory transaction lock.
CREATE OR REPLACE FUNCTION public.tv_guard_active_sync_now_insert()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $fn$
BEGIN
  IF NEW.command_type IS DISTINCT FROM 'sync_now' THEN
    RETURN NEW;
  END IF;

  -- Serialized per device and command type. Does not block reload_player.
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(NEW.device_id::text || ':sync_now', 0)
  );

  IF EXISTS (
    SELECT 1
    FROM public.tv_device_commands AS c
    WHERE c.device_id = NEW.device_id
      AND c.command_type = 'sync_now'
      AND c.status IN ('pending', 'delivered')
      AND c.expires_at > pg_catalog.now()
  ) THEN
    RAISE EXCEPTION USING
      ERRCODE = '23505',
      MESSAGE = 'SYNC_NOW_ALREADY_ACTIVE';
  END IF;
  RETURN NEW;
END;
$fn$;

-- Re-installation is idempotent and transactional.
DROP TRIGGER IF EXISTS trg_tv_guard_active_sync_now_insert ON public.tv_device_commands;
CREATE TRIGGER trg_tv_guard_active_sync_now_insert
BEFORE INSERT ON public.tv_device_commands
FOR EACH ROW
EXECUTE FUNCTION public.tv_guard_active_sync_now_insert();

REVOKE ALL ON FUNCTION public.tv_guard_active_sync_now_insert() FROM PUBLIC;

CREATE OR REPLACE FUNCTION public.tv_admin_queue_pilot_sync_now(
  p_device_code text,
  p_expected_revision_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE
  v_device public.tv_devices%ROWTYPE;
  v_existing public.tv_device_commands%ROWTYPE;
  v_inserted public.tv_device_commands%ROWTYPE;
BEGIN
  IF public.is_mjhk_admin() IS DISTINCT FROM TRUE THEN
    RAISE EXCEPTION 'ADMIN_REQUIRED';
  END IF;
  IF p_device_code IS DISTINCT FROM 'MJHK-6A1CCCFD7F842D6F'
      OR p_expected_revision_id IS NULL THEN
    RAISE EXCEPTION 'PILOT_TARGET_OR_REVISION_INVALID';
  END IF;

  -- Locks this pilot device row to serialize concurrent B3 RPC requests.
  SELECT d.* INTO v_device
  FROM public.tv_devices AS d
  WHERE d.device_code = p_device_code
  FOR UPDATE;

  IF NOT FOUND
    OR v_device.name IS DISTINCT FROM 'MJHK E2E TV A'
    OR v_device.enabled IS DISTINCT FROM TRUE
    OR v_device.paired_at IS NULL THEN
    RAISE EXCEPTION 'PILOT_DEVICE_NOT_ELIGIBLE';
  END IF;

  IF v_device.desired_revision_id IS DISTINCT FROM p_expected_revision_id THEN
    RAISE EXCEPTION 'PILOT_DESIRED_REVISION_CHANGED';
  END IF;

  IF v_device.applied_revision_id = p_expected_revision_id THEN
    RETURN pg_catalog.jsonb_build_object(
      'phase', '4F-B3',
      'queue_state', 'already_synced',
      'command_id', NULL,
      'target_device_code', v_device.device_code,
      'desired_revision_id', p_expected_revision_id,
      'global_active_unchanged', TRUE,
      'other_devices_unchanged', TRUE
    );
  END IF;

  SELECT c.* INTO v_existing
  FROM public.tv_device_commands AS c
  WHERE c.device_id = v_device.id
    AND c.command_type = 'sync_now'
    AND c.status IN ('pending','delivered')
    AND c.expires_at > pg_catalog.now()
  ORDER BY c.created_at ASC
  LIMIT 1;

  IF FOUND THEN
    RETURN pg_catalog.jsonb_build_object(
      'phase', '4F-B3',
      'queue_state', 'reused',
      'command_id', v_existing.id,
      'target_device_code', v_device.device_code,
      'desired_revision_id', p_expected_revision_id,
      'global_active_unchanged', TRUE,
      'other_devices_unchanged', TRUE
    );
  END IF;

  -- Trigger also serializes with the legacy Phase 4E direct INSERT path.
  -- Payload contains a nonsecret revision identifier only.
  BEGIN
    INSERT INTO public.tv_device_commands
      (device_id, command_type, payload)
    VALUES
      (v_device.id, 'sync_now',
       pg_catalog.jsonb_build_object(
         'source', 'cms_phase4fb3',
         'revision_id', p_expected_revision_id::text
       ))
    RETURNING * INTO v_inserted;
  EXCEPTION
    WHEN unique_violation THEN
      -- Can happen if legacy Phase 4E inserts between our read and insert.
      IF SQLERRM IS DISTINCT FROM 'SYNC_NOW_ALREADY_ACTIVE' THEN
        RAISE;
      END IF;
      SELECT c.* INTO v_existing
      FROM public.tv_device_commands AS c
      WHERE c.device_id = v_device.id
        AND c.command_type = 'sync_now'
        AND c.status IN ('pending','delivered')
        AND c.expires_at > pg_catalog.now()
      ORDER BY c.created_at ASC LIMIT 1;
      IF NOT FOUND THEN RAISE; END IF;
      RETURN pg_catalog.jsonb_build_object(
        'phase', '4F-B3',
        'queue_state', 'reused',
        'command_id', v_existing.id,
        'target_device_code', v_device.device_code,
        'desired_revision_id', p_expected_revision_id,
        'global_active_unchanged', TRUE,
        'other_devices_unchanged', TRUE
      );
  END;

  RETURN pg_catalog.jsonb_build_object(
    'phase', '4F-B3',
    'queue_state', 'queued',
    'command_id', v_inserted.id,
    'target_device_code', v_device.device_code,
    'desired_revision_id', p_expected_revision_id,
    'global_active_unchanged', TRUE,
    'other_devices_unchanged', TRUE
  );
END;
$fn$;

REVOKE ALL ON FUNCTION public.tv_admin_queue_pilot_sync_now(text,uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.tv_admin_queue_pilot_sync_now(text,uuid) FROM anon;
GRANT EXECUTE ON FUNCTION public.tv_admin_queue_pilot_sync_now(text,uuid) TO authenticated;

COMMIT;
