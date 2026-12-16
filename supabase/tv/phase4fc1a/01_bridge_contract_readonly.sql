-- MJHK TV 4F-C1A | READ ONLY | Run in Supabase SQL Editor.
-- Inspects constraints and permissions before implementing C1B approved import.
-- No INSERT, UPDATE, DELETE, CREATE, DROP, or RPC calls.
WITH table_info AS (
  SELECT t.table_name, c.relrowsecurity AS rls_enabled,
         array_agg(DISTINCT con.conname || ': ' || pg_get_constraintdef(con.oid))
           FILTER (WHERE con.oid IS NOT NULL) AS constraints
  FROM (VALUES ('kajian'),('keuangan'),('tv_content'),('tv_playlist_items')) t(table_name)
  LEFT JOIN pg_class c ON c.oid = to_regclass('public.' || t.table_name)
  LEFT JOIN pg_constraint con ON con.conrelid = c.oid
  GROUP BY t.table_name,c.relrowsecurity
), bucket_info AS (
  SELECT id, public, file_size_limit, allowed_mime_types
  FROM storage.buckets WHERE id IN ('poster-kajian','laporan-keuangan','tv-content')
), source_counts AS (
  SELECT
    (SELECT count(*) FROM public.kajian WHERE status='publish' AND tanggal >= (now() AT TIME ZONE 'Asia/Jakarta')::date) upcoming_agenda_publish,
    (SELECT count(*) FROM public.keuangan WHERE status='publish' AND periode_akhir <= (now() AT TIME ZONE 'Asia/Jakarta')::date AND (periode_akhir - periode_awal) = 6) completed_weekly_reports_publish,
    (SELECT count(*) FROM public.tv_content WHERE source_type IS NULL OR source_type='manual') manual_tv_content,
    (SELECT count(*) FROM public.tv_playlist_items WHERE active) active_playlist
)
SELECT pg_catalog.jsonb_pretty(pg_catalog.jsonb_build_object(
  'phase','4F-C1A', 'mode','READ_ONLY',
  'table_contracts',(SELECT jsonb_agg(to_jsonb(t) ORDER BY table_name) FROM table_info t),
  'buckets',(SELECT coalesce(jsonb_agg(to_jsonb(b) ORDER BY id),'[]'::jsonb) FROM bucket_info b),
  'counts',(SELECT to_jsonb(s) FROM source_counts s),
  'policies',(SELECT coalesce(jsonb_agg(jsonb_build_object('table',tablename,'policy',policyname,'cmd',cmd,'roles',roles) ORDER BY tablename,policyname),'[]'::jsonb)
              FROM pg_policies WHERE schemaname='public' AND tablename IN ('kajian','keuangan','tv_content','tv_playlist_items'))
)) AS phase4fc1a_bridge_contract_readonly;
