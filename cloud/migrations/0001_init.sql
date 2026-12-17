-- Only access metadata lives here. Chat transcripts, diffs and source code stay
-- on the desktop and pass through the Durable Object without being persisted.

CREATE TABLE IF NOT EXISTS desktops (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  secret_hash TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS devices (
  id TEXT PRIMARY KEY,
  desktop_id TEXT NOT NULL REFERENCES desktops(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  token_hash TEXT NOT NULL,
  created_at TEXT NOT NULL,
  last_seen_at TEXT,
  revoked_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_devices_desktop ON devices(desktop_id);
CREATE INDEX IF NOT EXISTS idx_devices_token ON devices(token_hash);

CREATE TABLE IF NOT EXISTS pairings (
  id TEXT PRIMARY KEY,
  desktop_id TEXT NOT NULL REFERENCES desktops(id) ON DELETE CASCADE,
  code_hash TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  claimed_at TEXT,
  claimed_device_id TEXT,
  revoked_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_pairings_hash ON pairings(code_hash);

CREATE TABLE IF NOT EXISTS ws_tickets (
  ticket_hash TEXT PRIMARY KEY,
  desktop_id TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('desktop', 'mobile')),
  device_id TEXT,
  expires_at TEXT NOT NULL,
  used_at TEXT
);

CREATE TABLE IF NOT EXISTS audit_log (
  id TEXT PRIMARY KEY,
  desktop_id TEXT NOT NULL,
  device_id TEXT,
  action TEXT NOT NULL,
  target TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_audit_desktop ON audit_log(desktop_id, created_at);
