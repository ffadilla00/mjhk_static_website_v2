-- Save the returned definition separately in a local backup. Does not change DB.
SELECT pg_get_functiondef('public.tv_m2b33b_build_snapshot_internal()'::regprocedure) AS b1_builder_definition;
