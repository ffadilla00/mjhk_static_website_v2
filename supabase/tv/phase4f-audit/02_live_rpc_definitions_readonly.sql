-- Phase 4F-A: Exact DEPLOYED function definitions. READ ONLY.
-- Use when comparing local SQL with live Supabase. Returns 3 definition rows.
-- Avoid sharing outputs publicly without reviewing for sensitive literals.
select
  p.oid::regprocedure::text as signature,
  pg_get_functiondef(p.oid) as deployed_definition
from pg_proc p
join pg_namespace n on n.oid=p.pronamespace
where n.nspname='public'
  and p.proname in
    ('tv_admin_publish_config','tv_device_get_revision','tv_device_ack_revision')
order by p.proname;
