-- Export result as CSV before running installer. No mutations.
SELECT p.proname AS function_name,pg_get_function_identity_arguments(p.oid) AS arguments,
       pg_get_functiondef(p.oid) AS definition,md5(replace(p.prosrc,chr(13),'')) AS body_hash,
       p.prosecdef AS security_definer,p.proacl::text AS acl
FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
WHERE n.nspname='public' AND p.proname IN (
'tv_admin_m2b33b2_dedicated','tv_admin_m2b33b2_manual_playlist','tv_admin_m2b33b2_manual_save','tv_admin_m2b33b2_prayer_global','tv_admin_m2b33b2_prayer_rules','tv_admin_m2b33b2_running_text','tv_admin_m2b33b2_set_home','tv_admin_m2b33b2_theme','tv_admin_m2b33b2_website_approve','tv_admin_m2b33b2_manual_draft_edit','tv_admin_m2b33b2_manual_order') ORDER BY p.proname;
