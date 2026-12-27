import {
  authenticateDesktop,
  authenticateMobile,
  base64Url,
  expiredCookie,
  pairingCode,
  randomId,
  randomToken,
  sessionCookie,
  sha256Hex,
  writeAudit
} from './auth'
import { DeviceChannel } from './channel'
import { hitLimit, limitBucket } from './rate-limit'
import {
  endpointFingerprint,
  pushConfig,
  pushEndpoint,
  sealEndpoint,
  type PushEnv
} from './push'

export { DeviceChannel }

interface Env extends PushEnv {
  ASSETS: Fetcher
  CHANNEL: DurableObjectNamespace
  SESSION_SECRET: string
}

const JSON_HEADERS = {
  'content-type': 'application/json; charset=utf-8',
  'cache-control': 'no-store'
}

function json(value: unknown, init: ResponseInit = {}): Response {
  const headers = new Headers(init.headers)
  for (const [key, val] of Object.entries(JSON_HEADERS)) headers.set(key, val)
  return new Response(JSON.stringify(value), { ...init, headers })
}

function error(status: number, message: string): Response {
  return json({ error: message }, { status })
}

function rateLimited(retryAfter: number): Response {
  return json(
    { error: 'Troppi tentativi. Riprova più tardi.' },
    { status: 429, headers: { 'retry-after': String(retryAfter) } }
  )
}

async function readJson<T>(request: Request): Promise<T | undefined> {
  try {
    const text = await request.text()
    if (text.length > 64 * 1024) return undefined
    return JSON.parse(text) as T
  } catch {
    return undefined
  }
}

async function channelFor(env: Env, desktopId: string): Promise<DurableObjectStub> {
  return env.CHANNEL.get(env.CHANNEL.idFromName(desktopId))
}

async function registerDesktop(request: Request, env: Env): Promise<Response> {
  const limit = await hitLimit(
    env.DB,
    await limitBucket(request, 'desktop-register'),
    { limit: 10, windowSeconds: 3600 }
  )
  if (!limit.allowed) return rateLimited(limit.retryAfter)
  const body = await readJson<{ name?: unknown }>(request)
  const name =
    typeof body?.name === 'string' && body.name.trim()
      ? body.name.trim().slice(0, 80)
      : 'CharlieCode desktop'
  const desktopId = randomId('desk')
  const secret = randomToken('sec', 32)
  const token = `ccd_${desktopId}.${secret}`
  await env.DB.prepare(
    'INSERT INTO desktops (id, name, secret_hash, created_at) VALUES (?, ?, ?, ?)'
  )
    .bind(desktopId, name, await sha256Hex(secret), new Date().toISOString())
    .run()
  await writeAudit(env.DB, { desktopId, action: 'desktop.register', target: name })
  return json({ desktopId, token, name })
}

async function startPairing(request: Request, env: Env): Promise<Response> {
  const desktop = await authenticateDesktop(env.DB, request)
  if (!desktop) return error(401, 'Desktop non autenticato.')
  const code = pairingCode()
  const now = new Date()
  const expiresAt = new Date(now.getTime() + 5 * 60 * 1000).toISOString()
  await env.DB.prepare(
    'INSERT INTO pairings (id, desktop_id, code_hash, expires_at, created_at) VALUES (?, ?, ?, ?, ?)'
  )
    .bind(randomId('pair'), desktop.id, await sha256Hex(code), expiresAt, now.toISOString())
    .run()
  await writeAudit(env.DB, { desktopId: desktop.id, action: 'pairing.start' })
  return json({ code, expiresAt })
}

async function claimPairing(request: Request, env: Env): Promise<Response> {
  const clientLimit = await hitLimit(
    env.DB,
    await limitBucket(request, 'pair-claim'),
    { limit: 10, windowSeconds: 300 }
  )
  if (!clientLimit.allowed) return rateLimited(clientLimit.retryAfter)
  const body = await readJson<{ code?: unknown; name?: unknown }>(request)
  const code = typeof body?.code === 'string' ? body.code.replace(/\D/g, '') : ''
  if (code.length !== 6) return error(400, 'Codice non valido.')
  const name =
    typeof body?.name === 'string' && body.name.trim()
      ? body.name.trim().slice(0, 60)
      : 'Telefono'
  const hash = await sha256Hex(code)
  // Six digits are easy to guess: the code itself also has a ceiling, so many
  // addresses cannot split the guessing between them.
  const codeLimit = await hitLimit(env.DB, `pair-code:${hash}`, { limit: 5, windowSeconds: 300 })
  if (!codeLimit.allowed) return rateLimited(codeLimit.retryAfter)
  const now = new Date().toISOString()
  const pairing = await env.DB.prepare(
    `SELECT id, desktop_id, expires_at FROM pairings
     WHERE code_hash = ? AND claimed_at IS NULL AND revoked_at IS NULL AND expires_at > ?
     ORDER BY created_at DESC LIMIT 1`
  )
    .bind(hash, now)
    .first<{ id: string; desktop_id: string; expires_at: string }>()
  if (!pairing) return error(404, 'Codice scaduto o già usato.')

  const deviceId = randomId('dev')
  const secret = randomToken('sec', 32)
  const token = `ccm_${deviceId}.${secret}`
  const tokenHash = await sha256Hex(secret)
  const changed = await env.DB.batch([
    env.DB.prepare(
      `UPDATE pairings SET claimed_at = ?, claimed_device_id = ?
       WHERE id = ? AND claimed_at IS NULL`
    ).bind(now, deviceId, pairing.id),
    env.DB.prepare(
      `INSERT INTO devices (id, desktop_id, name, token_hash, created_at, last_seen_at)
       SELECT ?, ?, ?, ?, ?, ? WHERE EXISTS (
         SELECT 1 FROM pairings WHERE id = ? AND claimed_at = ? AND claimed_device_id = ?
       )`
    ).bind(deviceId, pairing.desktop_id, name, tokenHash, now, now, pairing.id, now, deviceId)
  ])
  // A race between two phones with the same code: only the one whose UPDATE
  // changed the row gets a device inserted.
  if (!changed[0]?.meta.changes) return error(409, 'Codice già usato.')

  await writeAudit(env.DB, {
    desktopId: pairing.desktop_id,
    deviceId,
    action: 'pairing.claim',
    target: name
  })
  return json(
    { device: { id: deviceId, name }, desktop: { id: pairing.desktop_id } },
    { headers: { 'set-cookie': await sessionCookie(token, env.SESSION_SECRET) } }
  )
}

async function me(request: Request, env: Env): Promise<Response> {
  const mobile = await authenticateMobile(env.DB, request, env.SESSION_SECRET)
  if (!mobile) return error(401, 'Sessione non valida.')
  await env.DB.prepare('UPDATE devices SET last_seen_at = ? WHERE id = ?')
    .bind(new Date().toISOString(), mobile.deviceId)
    .run()
  const desktop = await env.DB.prepare('SELECT name FROM desktops WHERE id = ?')
    .bind(mobile.desktopId)
    .first<{ name: string }>()
  return json({
    device: { id: mobile.deviceId, name: mobile.name },
    desktop: { id: mobile.desktopId, name: desktop?.name ?? 'CharlieCode' }
  })
}

async function logout(request: Request, env: Env): Promise<Response> {
  const mobile = await authenticateMobile(env.DB, request, env.SESSION_SECRET)
  if (mobile) {
    await writeAudit(env.DB, {
      desktopId: mobile.desktopId,
      deviceId: mobile.deviceId,
      action: 'mobile.logout'
    })
  }
  return json({ ok: true }, { headers: { 'set-cookie': expiredCookie() } })
}

async function listDevices(request: Request, env: Env): Promise<Response> {
  const desktop = await authenticateDesktop(env.DB, request)
  if (!desktop) return error(401, 'Desktop non autenticato.')
  const rows = await env.DB.prepare(
    `SELECT id, name, created_at, last_seen_at FROM devices
     WHERE desktop_id = ? AND revoked_at IS NULL ORDER BY created_at DESC`
  )
    .bind(desktop.id)
    .all<{ id: string; name: string; created_at: string; last_seen_at: string | null }>()
  return json({
    devices: (rows.results ?? []).map((row) => ({
      id: row.id,
      name: row.name,
      createdAt: row.created_at,
      ...(row.last_seen_at ? { lastSeenAt: row.last_seen_at } : {})
    }))
  })
}

async function revokeDevice(request: Request, env: Env, deviceId: string): Promise<Response> {
  const desktop = await authenticateDesktop(env.DB, request)
  if (!desktop) return error(401, 'Desktop non autenticato.')
  const result = await env.DB.prepare(
    'UPDATE devices SET revoked_at = ? WHERE id = ? AND desktop_id = ? AND revoked_at IS NULL'
  )
    .bind(new Date().toISOString(), deviceId, desktop.id)
    .run()
  if (!result.meta.changes) return error(404, 'Dispositivo non trovato.')
  await env.DB.prepare('DELETE FROM push_subscriptions WHERE device_id = ?').bind(deviceId).run()
  await writeAudit(env.DB, {
    desktopId: desktop.id,
    deviceId,
    action: 'device.revoke'
  })
  const stub = await channelFor(env, desktop.id)
  await stub
    .fetch(
      new Request('https://channel/revoke', {
        method: 'POST',
        headers: { 'x-remote-device': deviceId }
      })
    )
    .catch(() => undefined)
  return json({ ok: true })
}

async function issueTicket(request: Request, env: Env): Promise<Response> {
  const desktop = await authenticateDesktop(env.DB, request)
  let role: 'desktop' | 'mobile'
  let desktopId: string
  let deviceId: string | undefined
  if (desktop) {
    role = 'desktop'
    desktopId = desktop.id
  } else {
    const mobile = await authenticateMobile(env.DB, request, env.SESSION_SECRET)
    if (!mobile) return error(401, 'Non autenticato.')
    role = 'mobile'
    desktopId = mobile.desktopId
    deviceId = mobile.deviceId
  }
  const ticket = randomToken('cct', 24)
  const expiresAt = new Date(Date.now() + 60 * 1000).toISOString()
  await env.DB.prepare(
    'INSERT INTO ws_tickets (ticket_hash, desktop_id, role, device_id, expires_at) VALUES (?, ?, ?, ?, ?)'
  )
    .bind(await sha256Hex(ticket), desktopId, role, deviceId ?? null, expiresAt)
    .run()
  return json({ ticket, role, expiresAt })
}

async function upgradeWebSocket(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url)
  const ticket = url.searchParams.get('ticket')
  if (!ticket) return error(401, 'Ticket mancante.')
  const hash = await sha256Hex(ticket)
  const now = new Date().toISOString()
  const row = await env.DB.prepare(
    `SELECT desktop_id, role, device_id, expires_at FROM ws_tickets
     WHERE ticket_hash = ? AND used_at IS NULL AND expires_at > ?`
  )
    .bind(hash, now)
    .first<{
      desktop_id: string
      role: 'desktop' | 'mobile'
      device_id: string | null
      expires_at: string
    }>()
  if (!row) return error(401, 'Ticket scaduto o già usato.')
  const consumed = await env.DB.prepare(
    'UPDATE ws_tickets SET used_at = ? WHERE ticket_hash = ? AND used_at IS NULL'
  )
    .bind(now, hash)
    .run()
  if (!consumed.meta.changes) return error(401, 'Ticket già usato.')

  if (row.role === 'mobile') {
    const device = await env.DB.prepare(
      'SELECT revoked_at FROM devices WHERE id = ?'
    )
      .bind(row.device_id)
      .first<{ revoked_at: string | null }>()
    if (!device || device.revoked_at) return error(401, 'Dispositivo revocato.')
  }

  const headers = new Headers()
  headers.set('upgrade', request.headers.get('upgrade') ?? 'websocket')
  headers.set('connection', request.headers.get('connection') ?? 'Upgrade')
  headers.set('x-remote-role', row.role)
  if (row.device_id) headers.set('x-remote-device', row.device_id)
  headers.set('x-remote-desktop', row.desktop_id)
  const stub = await channelFor(env, row.desktop_id)
  return stub.fetch(new Request('https://channel/ws', { method: 'GET', headers }))
}

async function pushKeyResponse(env: Env): Promise<Response> {
  const config = await pushConfig(env)
  return json(config ? { enabled: true, publicKey: config.publicKey } : { enabled: false })
}

async function subscribePush(request: Request, env: Env): Promise<Response> {
  const mobile = await authenticateMobile(env.DB, request, env.SESSION_SECRET)
  if (!mobile) return error(401, 'Sessione non valida.')
  const config = await pushConfig(env)
  if (!config) return error(503, 'Avvisi push non configurati sul relay.')
  const body = await readJson<{ subscription?: { endpoint?: unknown } }>(request)
  const endpoint = pushEndpoint(body?.subscription?.endpoint)
  if (!endpoint) return error(400, 'Abbonamento push non valido.')
  const fingerprint = await endpointFingerprint(endpoint)
  const sealed = await sealEndpoint(config, mobile.desktopId, mobile.deviceId, endpoint, fingerprint)
  const now = new Date().toISOString()
  await env.DB.batch([
    env.DB.prepare('DELETE FROM push_subscriptions WHERE device_id = ?').bind(mobile.deviceId),
    env.DB.prepare(
      `INSERT OR REPLACE INTO push_subscriptions
       (fingerprint, desktop_id, device_id, endpoint_iv, endpoint_ciphertext, public_key, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).bind(
      fingerprint,
      mobile.desktopId,
      mobile.deviceId,
      sealed.iv,
      sealed.ciphertext,
      config.publicKey,
      now
    )
  ])
  await writeAudit(env.DB, {
    desktopId: mobile.desktopId,
    deviceId: mobile.deviceId,
    action: 'push.subscribe'
  })
  return json({ ok: true })
}

async function unsubscribePush(request: Request, env: Env): Promise<Response> {
  const mobile = await authenticateMobile(env.DB, request, env.SESSION_SECRET)
  if (!mobile) return error(401, 'Sessione non valida.')
  await env.DB.prepare('DELETE FROM push_subscriptions WHERE device_id = ?')
    .bind(mobile.deviceId)
    .run()
  await writeAudit(env.DB, {
    desktopId: mobile.desktopId,
    deviceId: mobile.deviceId,
    action: 'push.unsubscribe'
  })
  return json({ ok: true })
}

/**
 * The site and the PWA get a strict policy from the Worker: the PWA talks only
 * to its own origin (plus the WebSocket on the same host), the site also reads
 * the GitHub API for the download buttons.
 */
function contentSecurityPolicy(pathname: string, origin: string): string {
  const app = pathname === '/app' || pathname.startsWith('/app/')
  const connect = app
    ? `'self' ${origin.replace(/^http/, 'ws')}`
    : "'self' https://api.github.com"
  return [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self'",
    "img-src 'self' data:",
    `connect-src ${connect}`,
    "manifest-src 'self'",
    app ? "worker-src 'self'" : "worker-src 'none'",
    "object-src 'none'",
    "base-uri 'self'",
    app ? "form-action 'self'" : "form-action 'none'",
    "frame-ancestors 'none'"
  ].join('; ')
}

function withSecurityHeaders(response: Response, request: Request): Response {
  const url = new URL(request.url)
  const headers = new Headers(response.headers)
  headers.set('x-content-type-options', 'nosniff')
  headers.set('referrer-policy', 'strict-origin-when-cross-origin')
  headers.set('x-frame-options', 'DENY')
  headers.set('content-security-policy', contentSecurityPolicy(url.pathname, url.origin))
  headers.set('permissions-policy', 'camera=(), microphone=(), geolocation=(), payment=()')
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
    ...(response.webSocket ? { webSocket: response.webSocket } : {})
  })
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url)
    let response: Response
    try {
      if (url.pathname === '/api/desktop/register' && request.method === 'POST') {
        response = await registerDesktop(request, env)
      } else if (url.pathname === '/api/pair/start' && request.method === 'POST') {
        response = await startPairing(request, env)
      } else if (url.pathname === '/api/pair/claim' && request.method === 'POST') {
        response = await claimPairing(request, env)
      } else if (url.pathname === '/api/me' && request.method === 'GET') {
        response = await me(request, env)
      } else if (url.pathname === '/api/logout' && request.method === 'POST') {
        response = await logout(request, env)
      } else if (url.pathname === '/api/devices' && request.method === 'GET') {
        response = await listDevices(request, env)
      } else if (url.pathname.startsWith('/api/devices/') && request.method === 'DELETE') {
        response = await revokeDevice(
          request,
          env,
          decodeURIComponent(url.pathname.slice('/api/devices/'.length))
        )
      } else if (url.pathname === '/api/ws-ticket' && request.method === 'POST') {
        response = await issueTicket(request, env)
      } else if (url.pathname === '/api/push/key' && request.method === 'GET') {
        response = await pushKeyResponse(env)
      } else if (url.pathname === '/api/push/subscribe' && request.method === 'POST') {
        response = await subscribePush(request, env)
      } else if (url.pathname === '/api/push/unsubscribe' && request.method === 'POST') {
        response = await unsubscribePush(request, env)
      } else if (url.pathname === '/ws' && request.method === 'GET') {
        response = await upgradeWebSocket(request, env)
      } else {
        response = await env.ASSETS.fetch(request)
      }
    } catch (cause) {
      console.error('[charliecode-cloud]', cause)
      response = error(500, 'Errore interno del relay.')
    }
    return withSecurityHeaders(response, request)
  }
}

// Keeps the unused helper referenced so future signed links can reuse it
// without another dependency.
void base64Url
