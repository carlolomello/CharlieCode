/// <reference types="@cloudflare/vitest-pool-workers/types" />
import { env, SELF } from 'cloudflare:test'
import { describe, expect, it } from 'vitest'
import { serializeRelayMessage, type RelayMessage } from '../../src/shared/remote'
import { constantTimeEqual } from '../worker/auth'
import {
  endpointFingerprint,
  openEndpoint,
  pushConfig,
  pushEndpoint,
  sealEndpoint,
  vapidAuthorization
} from '../worker/push'

const BASE = 'https://example.com'

async function register(name = 'Test desktop'): Promise<{ desktopId: string; token: string }> {
  const response = await SELF.fetch(`${BASE}/api/desktop/register`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name })
  })
  expect(response.status).toBe(200)
  return (await response.json()) as { desktopId: string; token: string }
}

async function pair(desktopToken: string, name = 'iPhone'): Promise<{ cookie: string; deviceId: string }> {
  const start = await SELF.fetch(`${BASE}/api/pair/start`, {
    method: 'POST',
    headers: { authorization: `Bearer ${desktopToken}` }
  })
  expect(start.status).toBe(200)
  const { code } = (await start.json()) as { code: string }
  const claim = await SELF.fetch(`${BASE}/api/pair/claim`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ code, name })
  })
  expect(claim.status).toBe(200)
  const cookie = claim.headers.get('set-cookie') ?? ''
  expect(cookie).toContain('HttpOnly')
  expect(cookie).toContain('SameSite=Strict')
  const body = (await claim.json()) as { device: { id: string } }
  return { cookie: cookie.split(';')[0] ?? '', deviceId: body.device.id }
}

async function ticket(auth: { token: string } | { cookie: string }): Promise<string> {
  const headers: Record<string, string> =
    'token' in auth ? { authorization: `Bearer ${auth.token}` } : { cookie: auth.cookie }
  const response = await SELF.fetch(`${BASE}/api/ws-ticket`, { method: 'POST', headers })
  expect(response.status).toBe(200)
  return ((await response.json()) as { ticket: string }).ticket
}

async function connect(ticketValue: string): Promise<WebSocket> {
  const response = await SELF.fetch(`${BASE}/ws?ticket=${encodeURIComponent(ticketValue)}`, {
    headers: { upgrade: 'websocket', connection: 'Upgrade' }
  })
  expect(response.status).toBe(101)
  const socket = response.webSocket
  expect(socket).toBeDefined()
  const ws = socket as WebSocket
  ws.accept()
  return ws
}

function waitForMessage(
  ws: WebSocket,
  predicate: (message: RelayMessage) => boolean,
  timeoutMs = 4000
): Promise<RelayMessage> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      ws.removeEventListener('message', listener)
      reject(new Error('timeout waiting for relay message'))
    }, timeoutMs)
    const listener = (event: MessageEvent): void => {
      const parsed = typeof event.data === 'string' ? (JSON.parse(event.data) as RelayMessage) : undefined
      if (parsed && predicate(parsed)) {
        clearTimeout(timer)
        ws.removeEventListener('message', listener)
        resolve(parsed)
      }
    }
    ws.addEventListener('message', listener)
  })
}

describe('Cloudflare relay', () => {
  it('registers a desktop, pairs a phone and keeps only hashes in D1', async () => {
    const desktop = await register('Mac di Carlo')
    expect(desktop.token.startsWith('ccd_')).toBe(true)
    const db = (env as unknown as { DB: D1Database }).DB
    const row = await db.prepare('SELECT secret_hash FROM desktops WHERE id = ?')
      .bind(desktop.desktopId)
      .first<{ secret_hash: string }>()
    expect(row?.secret_hash).toBeTruthy()
    expect(desktop.token).not.toContain(row?.secret_hash ?? '__missing__')
    expect(row?.secret_hash).toHaveLength(64)

    const { cookie, deviceId } = await pair(desktop.token, 'Pixel')
    const me = await SELF.fetch(`${BASE}/api/me`, { headers: { cookie } })
    expect(me.status).toBe(200)
    const profile = (await me.json()) as { desktop: { name: string }; device: { name: string } }
    expect(profile.desktop.name).toBe('Mac di Carlo')
    expect(profile.device.name).toBe('Pixel')

    const list = await SELF.fetch(`${BASE}/api/devices`, {
      headers: { authorization: `Bearer ${desktop.token}` }
    })
    expect(list.status).toBe(200)
    const payload = (await list.json()) as { devices: { id: string; name: string }[] }
    expect(payload.devices.some((device) => device.id === deviceId)).toBe(true)

    const revoke = await SELF.fetch(`${BASE}/api/devices/${deviceId}`, {
      method: 'DELETE',
      headers: { authorization: `Bearer ${desktop.token}` }
    })
    expect(revoke.status).toBe(200)
    const after = await SELF.fetch(`${BASE}/api/me`, { headers: { cookie } })
    expect(after.status).toBe(401)
  })

  it('rejects a pairing code after its first use', async () => {
    const desktop = await register()
    const start = await SELF.fetch(`${BASE}/api/pair/start`, {
      method: 'POST',
      headers: { authorization: `Bearer ${desktop.token}` }
    })
    const { code } = (await start.json()) as { code: string }
    const body = JSON.stringify({ code, name: 'Telefono' })
    const first = await SELF.fetch(`${BASE}/api/pair/claim`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body
    })
    expect(first.status).toBe(200)
    const second = await SELF.fetch(`${BASE}/api/pair/claim`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body
    })
    expect(second.status).toBe(404)
  })

  it('compares hashes and signatures in constant time', () => {
    expect(constantTimeEqual('abc123', 'abc123')).toBe(true)
    expect(constantTimeEqual('abc123', 'abc124')).toBe(false)
    expect(constantTimeEqual('abc', 'abcd')).toBe(false)
    expect(constantTimeEqual('', '')).toBe(true)
  })

  it('limits pairing claims and desktop registrations per client', async () => {
    const registerIp = { 'cf-connecting-ip': '203.0.113.9' }
    for (let index = 0; index < 10; index += 1) {
      const response = await SELF.fetch(`${BASE}/api/desktop/register`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...registerIp },
        body: JSON.stringify({ name: `Desktop ${index}` })
      })
      expect(response.status).toBe(200)
    }
    const blockedRegister = await SELF.fetch(`${BASE}/api/desktop/register`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...registerIp },
      body: JSON.stringify({ name: 'Troppi' })
    })
    expect(blockedRegister.status).toBe(429)
    expect(Number(blockedRegister.headers.get('retry-after'))).toBeGreaterThan(0)
    expect(((await blockedRegister.json()) as { error: string }).error).toContain('Troppi tentativi')

    // The same wrong code gets five tries, then the code itself is blocked even
    // from another address than the ones already counted.
    const codeStatuses: number[] = []
    for (let index = 0; index < 6; index += 1) {
      const claim = await SELF.fetch(`${BASE}/api/pair/claim`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'cf-connecting-ip': '203.0.113.10' },
        body: JSON.stringify({ code: '000001', name: 'Telefono' })
      })
      codeStatuses.push(claim.status)
    }
    expect(codeStatuses).toEqual([404, 404, 404, 404, 404, 429])

    // One client that keeps guessing hits its own ceiling, even with a valid
    // code in hand.
    const desktop = await register('Limiti pairing')
    const start = await SELF.fetch(`${BASE}/api/pair/start`, {
      method: 'POST',
      headers: { authorization: `Bearer ${desktop.token}` }
    })
    const { code } = (await start.json()) as { code: string }
    const guessIp = { 'cf-connecting-ip': '203.0.113.11' }
    for (let index = 0; index < 10; index += 1) {
      const guess = await SELF.fetch(`${BASE}/api/pair/claim`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...guessIp },
        body: JSON.stringify({ code: String(200000 + index), name: 'Telefono' })
      })
      expect(guess.status).toBe(404)
    }
    const blockedClaim = await SELF.fetch(`${BASE}/api/pair/claim`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...guessIp },
      body: JSON.stringify({ code, name: 'Telefono' })
    })
    expect(blockedClaim.status).toBe(429)
    expect(blockedClaim.headers.get('retry-after')).toBeTruthy()
  })

  it('sends a strict content security policy', async () => {
    const site = await SELF.fetch(`${BASE}/`)
    const sitePolicy = site.headers.get('content-security-policy') ?? ''
    expect(sitePolicy).toContain("script-src 'self'")
    expect(sitePolicy).toContain('https://api.github.com')
    expect(sitePolicy).not.toContain('unsafe-inline')
    const app = await SELF.fetch(`${BASE}/app/`)
    const appPolicy = app.headers.get('content-security-policy') ?? ''
    expect(appPolicy).toContain("script-src 'self'")
    expect(appPolicy).toContain('wss://example.com')
    expect(appPolicy).not.toContain('https://api.github.com')
  })

  it('rejects API calls without valid credentials', async () => {
    const devices = await SELF.fetch(`${BASE}/api/devices`)
    expect(devices.status).toBe(401)
    const ticketResponse = await SELF.fetch(`${BASE}/api/ws-ticket`, { method: 'POST' })
    expect(ticketResponse.status).toBe(401)
    const code = await SELF.fetch(`${BASE}/api/pair/start`, {
      method: 'POST',
      headers: { authorization: 'Bearer ccd_fake.secret' }
    })
    expect(code.status).toBe(401)
  })

  it('relays messages between desktop and paired phone through the Durable Object', async () => {
    const desktop = await register('Relay desktop')
    const { cookie } = await pair(desktop.token, 'Phone')
    const desktopWs = await connect(await ticket({ token: desktop.token }))
    const mobileWs = await connect(await ticket({ cookie }))

    const online = await waitForMessage(mobileWs, (message) => message.type === 'presence')
    expect(online).toEqual({ v: 1, type: 'presence', desktopOnline: true })

    desktopWs.send(serializeRelayMessage({ v: 1, type: 'sessions', sessions: [] }))
    const sessions = await waitForMessage(mobileWs, (message) => message.type === 'sessions')
    expect(sessions).toEqual({ v: 1, type: 'sessions', sessions: [] })

    mobileWs.send(serializeRelayMessage({ v: 1, type: 'sessions.list' }))
    const request = await waitForMessage(desktopWs, (message) => message.type === 'sessions.list')
    expect(request.type).toBe('sessions.list')

    // A phone cannot forge desktop-only events: the channel rejects them.
    mobileWs.send(serializeRelayMessage({ v: 1, type: 'chat.event', requestId: 'x', event: { type: 'done', modelKey: '', ms: 0, ttftMs: 0 } } as never))
    const error = await waitForMessage(mobileWs, (message) => message.type === 'error')
    expect(error.type).toBe('error')

    desktopWs.close()
    mobileWs.close()
  })
})

describe('push notifications', () => {
  it('stays disabled and protected when push keys are not configured', async () => {
    const key = await SELF.fetch(`${BASE}/api/push/key`)
    expect(key.status).toBe(200)
    expect(await key.json()).toEqual({ enabled: false })

    const desktop = await register('Push desktop')
    const { cookie } = await pair(desktop.token, 'Phone')
    const body = JSON.stringify({
      subscription: { endpoint: 'https://fcm.googleapis.com/fcm/send/abc123' }
    })
    const unauth = await SELF.fetch(`${BASE}/api/push/subscribe`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body
    })
    expect(unauth.status).toBe(401)
    const disabled = await SELF.fetch(`${BASE}/api/push/subscribe`, {
      method: 'POST',
      headers: { cookie, 'content-type': 'application/json' },
      body
    })
    expect(disabled.status).toBe(503)
  })

  it('accepts only known push endpoints', () => {
    expect(pushEndpoint('https://fcm.googleapis.com/fcm/send/abc:123')).not.toBeNull()
    expect(pushEndpoint('https://updates.push.services.mozilla.com/wpush/v2/token')).not.toBeNull()
    expect(pushEndpoint('https://web.push.apple.com/token')).not.toBeNull()
    expect(pushEndpoint('http://fcm.googleapis.com/fcm/send/abc')).toBeNull()
    expect(pushEndpoint('https://evil.example/fcm/send/abc')).toBeNull()
    expect(pushEndpoint('https://fcm.googleapis.com/fcm/send/abc?x=1')).toBeNull()
    expect(pushEndpoint('https://fcm.googleapis.com/fcm/send/abc/def')).toBeNull()
    expect(pushEndpoint(null)).toBeNull()
  })

  it('seals the endpoint and builds a VAPID header', async () => {
    const pair = (await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, [
      'sign',
      'verify'
    ])) as CryptoKeyPair
    const raw = new Uint8Array((await crypto.subtle.exportKey('raw', pair.publicKey)) as ArrayBuffer)
    const jwk = await crypto.subtle.exportKey('jwk', pair.privateKey)
    const b64u = (bytes: Uint8Array): string => {
      let binary = ''
      for (const byte of bytes) binary += String.fromCharCode(byte)
      return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '')
    }
    const vault = crypto.getRandomValues(new Uint8Array(32))
    const baseEnv = (env as unknown as { DB: D1Database }).DB
    const pushEnv = {
      DB: baseEnv,
      PUSH_ENABLED: 'true',
      PUSH_VAPID_PUBLIC_KEY: b64u(raw),
      PUSH_VAPID_PRIVATE_JWK: JSON.stringify(jwk),
      PUSH_VAULT_KEY: b64u(vault),
      PUSH_SUBJECT: 'mailto:test@example.com'
    }
    expect(await pushConfig({ DB: baseEnv })).toBeNull()
    expect(await pushConfig({ ...pushEnv, PUSH_ENABLED: 'false' })).toBeNull()
    const config = await pushConfig(pushEnv)
    expect(config).not.toBeNull()
    if (!config) return

    const endpoint = pushEndpoint('https://fcm.googleapis.com/fcm/send/abc:123')
    expect(endpoint).not.toBeNull()
    if (!endpoint) return
    const fingerprint = await endpointFingerprint(endpoint)
    const sealed = await sealEndpoint(config, 'desk_1', 'dev_1', endpoint, fingerprint)
    expect(sealed.ciphertext).not.toContain('fcm.googleapis.com')

    const opened = await openEndpoint(config, 'desk_1', 'dev_1', { fingerprint, ...sealed })
    expect(opened?.href).toBe(endpoint.href)
    // A row moved to another device does not decrypt: the AAD binds it.
    expect(await openEndpoint(config, 'desk_1', 'dev_2', { fingerprint, ...sealed })).toBeNull()
    expect(await openEndpoint(config, 'desk_1', 'dev_1', { fingerprint: 'other', ...sealed })).toBeNull()

    const authorization = await vapidAuthorization(config, endpoint, 1_700_000_000_000)
    expect(authorization.startsWith('vapid t=')).toBe(true)
    expect(authorization).toContain(', k=' + pushEnv.PUSH_VAPID_PUBLIC_KEY)
  })
})
