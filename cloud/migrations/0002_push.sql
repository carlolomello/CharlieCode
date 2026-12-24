-- Push subscriptions: one row per phone. Only the encrypted endpoint is stored;
-- notifications carry no text, so no chat content ever reaches this table.
CREATE TABLE IF NOT EXISTS push_subscriptions (
  fingerprint TEXT PRIMARY KEY,
  desktop_id TEXT NOT NULL,
  device_id TEXT NOT NULL,
  endpoint_iv TEXT NOT NULL,
  endpoint_ciphertext TEXT NOT NULL,
  public_key TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_push_desktop ON push_subscriptions(desktop_id);
CREATE INDEX IF NOT EXISTS idx_push_device ON push_subscriptions(device_id);
