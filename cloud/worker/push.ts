import { base64Url } from './auth'

/**
 * Payload-less Web Push from the relay.
 *
 * A phone that is not connected gets a signature-less wake-up: the service
 * worker shows a fixed line, never a prompt, an answer or a diff. The push
 * endpoint is stored encrypted with a key that lives only in Wrangler secrets.
 * Without PUSH_ENABLED and its keys this module stays inert.
 */

const encoder = new TextEncoder()
const decoder = new TextDecoder()

export interface PushEnv {
  DB: D1Database
  PUSH_ENABLED?: string
  PUSH_VAPID_PUBLIC_KEY?: string
  PUSH_VAPID_PRIVATE_JWK?: string
  PUSH_VAULT_KEY?: string
  PUSH_SUBJECT?: string
}

export interface PushConfig {
  publicKey: string
  privateKey: CryptoKey
  vault: CryptoKey
  subject: string
}

function un64(value: string): Uint8Array | null {
  if (!/^[A-Za-z0-9_-]+$/.test(value)) return null
  try {
    const padded = value.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(value.length / 4) * 4, '=')
    const binary = atob(padded)
    const bytes = new Uint8Array(binary.length)
    for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index)
    return bytes
  } catch {
    return null
  }
}

/**
 * Only the browser push services we know are accepted: an arbitrary URL in the
 * database would turn the relay into an SSRF client.
 */
export function pushEndpoint(raw: unknown): URL | null {
  if (typeof raw !== 'string' || raw.length > 2048 || /[\s\\]/.test(raw)) return null
  try {
    const url = new URL(raw)
    if (url.protocol !== 'https:' || url.port || url.username || url.password || url.search || url.hash) {
      return null
    }
    const path = url.pathname
    if (url.hostname === 'fcm.googleapis.com' && /^\/fcm\/send\/[A-Za-z0-9_:.%~-]+$/.test(path)) return url
    if (url.hostname === 'updates.push.services.mozilla.com' && /^\/wpush\/v[12]\/[A-Za-z0-9_:.%~-]+$/.test(path)) {
      return url
    }
    if (/^(?:[a-z0-9-]+\.)+push\.apple\.com$/.test(url.hostname) && /^\/[A-Za-z0-9_:.%~-]+$/.test(path)) {
      return url
    }
    if (/^(?:[a-z0-9-]+\.)+notify\.windows\.com$/.test(url.hostname) && /^\/[A-Za-z0-9_:.%~-]+$/.test(path)) {
      return url
    }
  } catch {
    // Not a URL.
  }
  return null
}

export async function endpointFingerprint(endpoint: URL): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(endpoint.href))
  return base64Url(new Uint8Array(digest))
}

export async function pushConfig(env: PushEnv): Promise<PushConfig | null> {
  if (env.PUSH_ENABLED !== 'true') return null
  const publicKey = (env.PUSH_VAPID_PUBLIC_KEY ?? '').trim()
  const point = un64(publicKey)
  const vaultBytes = un64((env.PUSH_VAULT_KEY ?? '').trim())
  const subject = (env.PUSH_SUBJECT ?? '').trim()
  if (!point || point.length !== 65 || point[0] !== 4) return null
  if (!vaultBytes || vaultBytes.length !== 32) return null
  if (!/^(mailto:\S+@\S+|https:\/\/\S+)$/.test(subject)) return null
  try {
    const jwk = JSON.parse(env.PUSH_VAPID_PRIVATE_JWK ?? '') as JsonWebKey
    if (
      jwk.kty !== 'EC' ||
      jwk.crv !== 'P-256' ||
      jwk.x !== base64Url(point.slice(1, 33)) ||
      jwk.y !== base64Url(point.slice(33)) ||
      typeof jwk.d !== 'string'
    ) {
      return null
    }
    const privateKey = await crypto.subtle.importKey(
      'jwk',
      jwk,
      { name: 'ECDSA', namedCurve: 'P-256' },
      false,
      ['sign']
    )
    const vault = await crypto.subtle.importKey('raw', vaultBytes, 'AES-GCM', false, [
      'encrypt',
      'decrypt'
    ])
    return { publicKey, privateKey, vault, subject }
  } catch {
    return null
  }
}

function aad(desktopId: string, deviceId: string, fingerprint: string, key: string): Uint8Array {
  return encoder.encode(JSON.stringify(['charliecode-push-v1', desktopId, deviceId, fingerprint, key]))
}

export async function sealEndpoint(
  config: PushConfig,
  desktopId: string,
  deviceId: string,
  endpoint: URL,
  fingerprint: string
): Promise<{ iv: string; ciphertext: string }> {
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const ciphertext = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: aad(desktopId, deviceId, fingerprint, config.publicKey) },
    config.vault,
    encoder.encode(endpoint.href)
  )
  return { iv: base64Url(iv), ciphertext: base64Url(new Uint8Array(ciphertext)) }
}

export async function openEndpoint(
  config: PushConfig,
  desktopId: string,
  deviceId: string,
  row: { fingerprint: string; iv: string; ciphertext: string }
): Promise<URL | null> {
  try {
    const iv = un64(row.iv)
    const ciphertext = un64(row.ciphertext)
    if (!iv || !ciphertext) return null
    const clear = await crypto.subtle.decrypt(
      {
        name: 'AES-GCM',
        iv,
        additionalData: aad(desktopId, deviceId, row.fingerprint, config.publicKey)
      },
      config.vault,
      ciphertext
    )
    const endpoint = pushEndpoint(decoder.decode(clear))
    return endpoint && (await endpointFingerprint(endpoint)) === row.fingerprint ? endpoint : null
  } catch {
    return null
  }
}

export async function vapidAuthorization(
  config: PushConfig,
  endpoint: URL,
  now = Date.now()
): Promise<string> {
  const header = base64Url(encoder.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })))
  const payload = base64Url(
    encoder.encode(
      JSON.stringify({
        aud: endpoint.origin,
        exp: Math.floor(now / 1000) + 3600,
        sub: config.subject
      })
    )
  )
  const unsigned = `${header}.${payload}`
  const signature = await crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' },
    config.privateKey,
    encoder.encode(unsigned)
  )
  return `vapid t=${unsigned}.${base64Url(new Uint8Array(signature))}, k=${config.publicKey}`
}

interface SubscriptionRow {
  fingerprint: string
  device_id: string
  iv: string
  ciphertext: string
}

/**
 * Sends one wake-up to every live phone of a desktop. Called from the Durable
 * Object when the phone is not connected; never retried, because the next
 * event will send its own.
 */
export async function deliverPush(
  env: PushEnv,
  desktopId: string,
  request: typeof fetch = fetch
): Promise<number> {
  const config = await pushConfig(env)
  if (!config) return 0
  const rows = await env.DB.prepare(
    `SELECT p.fingerprint, p.device_id, p.iv, p.ciphertext
     FROM push_subscriptions p
     JOIN devices d ON d.id = p.device_id AND d.desktop_id = p.desktop_id
     WHERE p.desktop_id = ? AND p.public_key = ? AND d.revoked_at IS NULL
     ORDER BY p.created_at LIMIT 8`
  )
    .bind(desktopId, config.publicKey)
    .all<SubscriptionRow>()
  let sent = 0
  for (const row of rows.results ?? []) {
    try {
      const endpoint = await openEndpoint(config, desktopId, row.device_id, row)
      if (!endpoint) continue
      const authorization = await vapidAuthorization(config, endpoint)
      const abort = new AbortController()
      const timer = setTimeout(() => abort.abort(), 3000)
      try {
        const response = await request(endpoint.href, {
          method: 'POST',
          headers: { Authorization: authorization, TTL: '300', Urgency: 'normal' },
          redirect: 'manual',
          signal: abort.signal
        })
        if (response.ok || response.status === 201 || response.status === 202) sent += 1
        if (response.status === 404 || response.status === 410) {
          await env.DB.prepare('DELETE FROM push_subscriptions WHERE fingerprint = ?')
            .bind(row.fingerprint)
            .run()
        }
        await response.body?.cancel()
      } finally {
        clearTimeout(timer)
      }
    } catch {
      // No retry and no endpoint in logs.
    }
  }
  return sent
}
