-- Fixed-window counters for the relay's public endpoints. Buckets are hashes
-- of the client address or pairing code, so no raw IP is stored.
CREATE TABLE IF NOT EXISTS rate_limits (
  bucket TEXT PRIMARY KEY,
  window_start INTEGER NOT NULL,
  hits INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_rate_limits_window ON rate_limits(window_start);
