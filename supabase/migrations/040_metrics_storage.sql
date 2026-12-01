-- ============================================================
-- 040 — database size for the analytics storage banner (rconfig-firebase-parity / 07 T3).
-- The free tier caps the database at 500 MB and raw events are its fastest-growing table, so the
-- per-product analytics page warns past 350 MB. Returns one number; members of any app may read it.
-- ============================================================
CREATE OR REPLACE FUNCTION public.metrics_storage_bytes() RETURNS bigint
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
    SELECT pg_database_size(current_database())
$$;
REVOKE EXECUTE ON FUNCTION public.metrics_storage_bytes() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.metrics_storage_bytes() TO authenticated, service_role;
NOTIFY pgrst, 'reload schema';
