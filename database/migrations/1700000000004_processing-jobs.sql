-- Up Migration
CREATE TABLE processing_jobs (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  content_item_id uuid NOT NULL REFERENCES content_items(id) ON DELETE CASCADE,
  job_type        text NOT NULL CHECK (job_type IN (
                    'EXTRACT_CONTENT','GENERATE_SUMMARY','CLASSIFY',
                    'GENERATE_TAGS','GENERATE_EMBEDDING','FIND_RELATIONS')),
  status          text NOT NULL DEFAULT 'PENDING'
                  CHECK (status IN ('PENDING','RUNNING','COMPLETED','FAILED','RETRY')),
  priority        integer NOT NULL DEFAULT 0,
  retry_count     integer NOT NULL DEFAULT 0,
  error_message   text,
  run_after       timestamptz NOT NULL DEFAULT now(),
  locked_until    timestamptz,
  locked_by       text,
  started_at      timestamptz,
  completed_at    timestamptz,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);

-- At most one in-flight job per item and type (idempotent enqueue).
CREATE UNIQUE INDEX processing_jobs_active_key
  ON processing_jobs (content_item_id, job_type)
  WHERE status IN ('PENDING','RUNNING','RETRY');

CREATE INDEX processing_jobs_poll_idx
  ON processing_jobs (priority DESC, run_after, created_at)
  WHERE status IN ('PENDING','RETRY','RUNNING');

CREATE TRIGGER processing_jobs_updated_at BEFORE UPDATE ON processing_jobs
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- Down Migration
DROP TABLE IF EXISTS processing_jobs;
