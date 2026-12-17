/// <reference types="@cloudflare/vitest-pool-workers/types" />
import { env, SELF } from 'cloudflare:test'
import { describe, expect, it } from 'vitest'
import { serializeRelayMessage, type RelayMessage } from '../../src/shared/remote'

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
