-- Up Migration
-- Least-privilege role for the worker. NOLOGIN by default; enable with:
--   ALTER ROLE sbi_worker LOGIN PASSWORD '<secret>';
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sbi_worker') THEN
    CREATE ROLE sbi_worker NOLOGIN;
  END IF;
END
$$;

GRANT SELECT, UPDATE ON content_items TO sbi_worker;
GRANT SELECT, UPDATE ON processing_jobs TO sbi_worker;

-- Down Migration
-- The role is cluster-wide and may be used by other databases; only revoke here.
REVOKE ALL ON content_items FROM sbi_worker;
REVOKE ALL ON processing_jobs FROM sbi_worker;
