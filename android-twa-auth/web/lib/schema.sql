-- Example-owned state only. Never apply this to the NamoID platform database.
CREATE TABLE IF NOT EXISTS example_transactions (
  key text PRIMARY KEY, payload text NOT NULL, expires_at bigint NOT NULL
);
CREATE TABLE IF NOT EXISTS example_grants (
  id text PRIMARY KEY, payload text NOT NULL,
  status text NOT NULL CHECK (status IN ('pending', 'active', 'revoking')),
  cleanup_at bigint NOT NULL
);
CREATE INDEX IF NOT EXISTS example_grants_cleanup ON example_grants(cleanup_at);
CREATE TABLE IF NOT EXISTS example_sessions (
  key text PRIMARY KEY, grant_id text UNIQUE NOT NULL REFERENCES example_grants(id),
  csrf text NOT NULL, expires_at bigint NOT NULL
);
CREATE TABLE IF NOT EXISTS example_dpop_replays (
  key text PRIMARY KEY, expires_at bigint NOT NULL
);
CREATE TABLE IF NOT EXISTS example_confirmations (
  key text PRIMARY KEY, previous_grant text NOT NULL, expires_at bigint NOT NULL
);
