import { sha256Hex } from './auth'

/**
 * Fixed-window limiter backed by D1.
 *
 * Pairing codes are short and registration is open, so both need a ceiling.
 * Buckets hold a hash of the client address: the database never stores raw
 * IP addresses.
 */
export interface RateRule {
  limit: number
  windowSeconds: number
}

export async function limitBucket(request: Request, scope: string): Promise<string> {
  const ip = request.headers.get('cf-connecting-ip')?.trim() || 'unknown'
  return `${scope}:${await sha256Hex(ip)}`
}

export async function hitLimit(
  db: D1Database,
  bucket: string,
  rule: RateRule,
  now = Date.now()
): Promise<{ allowed: boolean; retryAfter: number }> {
  const windowMs = rule.windowSeconds * 1000
  // Aligned windows keep the upsert a single statement: the window start is
  // the comparison key, so no clock read happens inside SQLite.
  const windowStart = now - (now % windowMs)
  const row = await db
    .prepare(
      `INSERT INTO rate_limits (bucket, window_start, hits) VALUES (?, ?, 1)
       ON CONFLICT(bucket) DO UPDATE SET
         hits = CASE WHEN rate_limits.window_start = excluded.window_start
           THEN rate_limits.hits + 1 ELSE 1 END,
         window_start = excluded.window_start
       RETURNING hits, window_start`
    )
    .bind(bucket, windowStart)
    .first<{ hits: number; window_start: number }>()
  // Old windows are dead weight; one day is far past the longest rule.
  await db
    .prepare('DELETE FROM rate_limits WHERE window_start < ?')
    .bind(windowStart - 86_400_000)
    .run()
  const hits = row?.hits ?? 1
  return {
    allowed: hits <= rule.limit,
    retryAfter: Math.max(1, Math.ceil((windowStart + windowMs - now) / 1000))
  }
}
