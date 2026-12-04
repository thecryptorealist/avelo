BEGIN;
CREATE SCHEMA IF NOT EXISTS letronna;
REVOKE ALL ON SCHEMA letronna FROM PUBLIC;
CREATE TABLE IF NOT EXISTS letronna.memory (
  id uuid PRIMARY KEY, note text NOT NULL, added bigint NOT NULL
);
CREATE TABLE IF NOT EXISTS letronna.runs (
  id uuid PRIMARY KEY, kind text NOT NULL, goal text NOT NULL, notes text NOT NULL,
  due bigint NOT NULL, created bigint NOT NULL, status text NOT NULL DEFAULT 'queued',
  lease bigint, token uuid, filename text, artifact text, error text,
  CHECK (status IN ('queued','running','completed','failed','cancelled'))
);
CREATE INDEX IF NOT EXISTS letronna_runs_ready ON letronna.runs (status,due,lease,created);
CREATE TABLE IF NOT EXISTS letronna.files (
  name text PRIMARY KEY, content text NOT NULL, updated bigint NOT NULL
);
CREATE TABLE IF NOT EXISTS letronna.schedules (
  id uuid PRIMARY KEY, kind text NOT NULL, goal text NOT NULL, notes text NOT NULL,
  interval_ms bigint NOT NULL CHECK (interval_ms > 0), next bigint NOT NULL
);
CREATE INDEX IF NOT EXISTS letronna_schedules_due ON letronna.schedules (next);
CREATE TABLE IF NOT EXISTS letronna.inbox (
  event_id text PRIMARY KEY, run_id uuid NOT NULL REFERENCES letronna.runs(id)
);
CREATE TABLE IF NOT EXISTS letronna.payment_tx (
  id uuid PRIMARY KEY REFERENCES letronna.runs(id), hash text NOT NULL UNIQUE,
  raw text NOT NULL, created bigint NOT NULL
);
CREATE TABLE IF NOT EXISTS letronna.runtime_state (
  name text PRIMARY KEY, value jsonb NOT NULL, updated bigint NOT NULL
);
CREATE TABLE IF NOT EXISTS letronna.logs (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, run_id uuid NOT NULL REFERENCES letronna.runs(id),
  stage text NOT NULL, logged bigint NOT NULL
);
CREATE INDEX IF NOT EXISTS letronna_log_run ON letronna.logs(run_id,id);
REVOKE ALL ON ALL TABLES IN SCHEMA letronna FROM PUBLIC;
COMMIT;
