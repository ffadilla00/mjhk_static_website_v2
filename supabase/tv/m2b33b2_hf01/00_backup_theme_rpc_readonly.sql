-- Read only. Save returned B2 function definition before running HF01 install.
SELECT pg_get_functiondef(to_regprocedure('public.tv_admin_m2b33b2_theme(uuid,jsonb,jsonb)')) AS b2_theme_rpc_backup;
