-- M2-B3.3B.2-HF03
-- Finance Approval RPC Alias Fix
-- No data, queue or revision mutation during install.

BEGIN;

DO $hf03$
DECLARE
    v_fn regprocedure := to_regprocedure(
        'public.tv_admin_m2b33b2_website_approve(text,bigint,date,timestamptz,jsonb)'
    );

    v_def text;
    v_next text;

    v_old text := $old$FOR v_prior IN SELECT p.id,p.device_scope,c.metadata
       FROM public.tv_playlist_items p JOIN public.tv_content c ON c.id=p.content_id
       WHERE p.active AND c.source_type='finance' AND c.source_id NOT IN$old$;

    v_new text := $new$FOR v_prior IN SELECT p.id,p.device_scope,old_content.metadata
       FROM public.tv_playlist_items p JOIN public.tv_content old_content ON old_content.id=p.content_id
       WHERE p.active AND old_content.source_type='finance' AND old_content.source_id NOT IN$new$;

BEGIN
    PERFORM pg_advisory_xact_lock(41462,1);

    IF v_fn IS NULL THEN
        RAISE EXCEPTION 'HF03_RPC_NOT_FOUND';
    END IF;

    SELECT pg_get_functiondef(v_fn)
    INTO v_def;

    -- Verify audited database baseline.
    IF md5(v_def) IS DISTINCT FROM
        '775d240a3adaf362ff91ac770033634f'
    THEN
        RAISE EXCEPTION 'HF03_RPC_BASELINE_DRIFT';
    END IF;

    -- Preserve CRLF if present in the installed function.
    IF strpos(v_def,v_old)=0 THEN
        v_old := replace(v_old,chr(10),chr(13)||chr(10));
        v_new := replace(v_new,chr(10),chr(13)||chr(10));
    END IF;

    -- Require exactly one matching block.
    IF length(v_def)-length(replace(v_def,v_old,''))
        <> length(v_old)
    THEN
        RAISE EXCEPTION 'HF03_ALIAS_BLOCK_MISMATCH';
    END IF;

    -- Preserve pilot safety boundary.
    IF EXISTS (
        SELECT 1
        FROM public.tv_publication_state
        WHERE active_revision_id IS NOT NULL
    )
    OR NOT EXISTS (
        SELECT 1
        FROM public.tv_devices
        WHERE device_code='MJHK-634C6740AFF203D0'
          AND desired_revision_id IS NULL
          AND applied_revision_id IS NULL
    )
    OR NOT EXISTS (
        SELECT 1
        FROM public.tv_devices
        WHERE device_code='MJHK-6A1CCCFD7F842D6F'
          AND desired_revision_id IS NOT NULL
          AND desired_revision_id=applied_revision_id
    )
    THEN
        RAISE EXCEPTION 'HF03_PILOT_BOUNDARY_CHANGED';
    END IF;

    -- Replace only the conflicting alias block.
    v_next := replace(v_def,v_old,v_new);

    EXECUTE v_next;

    -- Verify the exact patched definition.
    IF pg_get_functiondef(v_fn) IS DISTINCT FROM v_next
    THEN
        RAISE EXCEPTION 'HF03_PATCH_VERIFICATION_FAILED';
    END IF;

    -- Verify authorization remains unchanged.
    IF has_function_privilege('anon',v_fn,'EXECUTE')
       OR has_function_privilege(
           'service_role',v_fn,'EXECUTE'
       )
       OR NOT has_function_privilege(
           'authenticated',v_fn,'EXECUTE'
       )
       OR NOT EXISTS (
           SELECT 1
           FROM pg_proc
           WHERE oid=v_fn AND prosecdef
       )
    THEN
        RAISE EXCEPTION 'HF03_RPC_PRIVILEGE_DRIFT';
    END IF;

    RAISE NOTICE 'HF03_FINANCE_APPROVAL_FIX_PASS';

END;
$hf03$;

COMMIT;