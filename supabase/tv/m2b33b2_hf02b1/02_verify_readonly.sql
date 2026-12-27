-- Read-only. All 11 RPC rows must pass; inspect queue and device rows below.
WITH expected(signature,expected_body) AS (VALUES
    ('public.tv_admin_m2b33b2_dedicated(text,timestamp with time zone,uuid,text,text,boolean,text)','558efc6cecaee643be5c49f65d9caecc'),
    ('public.tv_admin_m2b33b2_manual_playlist(uuid,timestamp with time zone,boolean,integer,text)','4c62e54d1253499058d8815d07d3583d'),
    ('public.tv_admin_m2b33b2_manual_save(uuid,timestamp with time zone,jsonb,integer)','a7352b370b574424c1fb2d6a8223681e'),
    ('public.tv_admin_m2b33b2_prayer_global(timestamp with time zone,jsonb)','6f1a3e05b861f4c3322cbf4adb3376cb'),
    ('public.tv_admin_m2b33b2_prayer_rules(jsonb)','ddfd8c947bf99c3b8d48bf750b5e0225'),
    ('public.tv_admin_m2b33b2_running_text(uuid,timestamp with time zone,text,jsonb)','63edb381ad909c5c6fc43ffb7aa6b6f9'),
    ('public.tv_admin_m2b33b2_set_home(uuid,uuid,text,text,integer,text)','7ab0e2e5dfc5b58f8b23f5f3d4ca1a49'),
    ('public.tv_admin_m2b33b2_theme(uuid,jsonb,jsonb)','af30fc6d19f5f6cc1767466499a58036'),
    ('public.tv_admin_m2b33b2_website_approve(text,bigint,date,timestamp with time zone,jsonb)','7891bcdc6442b4ba4e0528d97c1cfd3f'),
    ('public.tv_admin_m2b33b2_manual_draft_edit(uuid,timestamp with time zone,jsonb)','40ef73623c43cda470b8427f605aa854'),
    ('public.tv_admin_m2b33b2_manual_order(uuid,timestamp with time zone,integer,text,uuid,integer)','5d3c6e380e406dff5a526f1d6f445a94')
)
SELECT e.signature,md5(replace(p.prosrc,chr(13),'')) AS body_hash,
       COALESCE(md5(replace(p.prosrc,chr(13),''))=e.expected_body AND p.prosecdef
         AND NOT has_function_privilege('anon',p.oid,'EXECUTE')
         AND NOT has_function_privilege('service_role',p.oid,'EXECUTE')
         AND has_function_privilege('authenticated',p.oid,'EXECUTE'),false) AS pass
FROM expected e LEFT JOIN pg_proc p ON p.oid=to_regprocedure(e.signature)
ORDER BY e.signature;

SELECT state,generation,handled_generation,attempts,last_error,last_revision_id FROM public.tv_auto_publication_pilot;
SELECT name,device_code,desired_revision_id,applied_revision_id FROM public.tv_devices
WHERE device_code IN ('MJHK-6A1CCCFD7F842D6F','MJHK-634C6740AFF203D0');
SELECT active_revision_id FROM public.tv_publication_state;
