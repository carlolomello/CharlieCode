import {
  allowedForRole,
  parseRelayMessage,
  serializeRelayMessage,
  type RelayMessage,
  type RemoteRole
} from '../../src/shared/remote'
import { deliverPush, type PushEnv } from './push'

interface Attachment {
  role: RemoteRole
  deviceId?: string
  desktopId?: string
}

/**
 * One Durable Object per desktop: the live pipe between the desktop app and
 * its paired phones.
 *
 * Hibernation API keeps sockets alive while the object is evicted, so an idle
 * paired phone does not burn duration. Nothing said here is written to D1 or
 * to DO storage: code, prompts and diffs are forwarded, never stored.
 */
export class DeviceChannel implements DurableObject {
  private readonly ctx: DurableObjectState
  private readonly env: PushEnv

  constructor(ctx: DurableObjectState, env: PushEnv) {
    this.ctx = ctx
    this.env = env
  }

  async fetch(request: Request): Promise<Response> {
    if (request.headers.get('x-remote-device') && request.method === 'POST') {
      const deviceId = request.headers.get('x-remote-device') ?? ''
      for (const socket of this.mobileSockets(deviceId)) {
        try {
          socket.close(4001, 'revoked')
        } catch {
          // Already gone.
        }
      }
      return new Response(null, { status: 204 })
    }
    if (request.headers.get('upgrade')?.toLowerCase() !== 'websocket') {
      return new Response('upgrade required', { status: 426 })
    }
    const role = request.headers.get('x-remote-role')
    const deviceId = request.headers.get('x-remote-device') ?? undefined
    const desktopId = request.headers.get('x-remote-desktop') ?? undefined
    if (role !== 'desktop' && role !== 'mobile') {
      return new Response('forbidden', { status: 403 })
    }
    const pair = new WebSocketPair()
    const client = pair[0]!
    const server = pair[1]!
    // Tags let us find the desktop socket and each phone without waking the
    // object from storage.
    const tag = role === 'desktop' ? 'desktop' : `mobile:${deviceId ?? 'unknown'}`
    server.serializeAttachment({
      role,
      ...(deviceId ? { deviceId } : {}),
      ...(desktopId ? { desktopId } : {})
    } satisfies Attachment)
    this.ctx.acceptWebSocket(server, [tag])

    const online = this.hasDesktop()
    if (role === 'mobile') {
      this.send(server, { v: 1, type: 'presence', desktopOnline: online })
      if (online) this.send(this.desktopSocket(), { v: 1, type: 'ping' })
    } else {
      this.broadcast({ v: 1, type: 'presence', desktopOnline: true }, 'mobile')
    }
    return new Response(null, { status: 101, webSocket: client })
  }

  webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): void {
    if (typeof message !== 'string') return
    const attachment = ws.deserializeAttachment() as Attachment | null
    if (!attachment) return
    const parsed = parseRelayMessage(message)
    if (!parsed) {
      this.send(ws, { v: 1, type: 'error', message: 'Messaggio non valido.' })
      return
    }
    if (!allowedForRole(attachment.role, parsed.type)) {
      this.send(ws, { v: 1, type: 'error', message: 'Messaggio non consentito.' })
      return
    }

    if (attachment.role === 'desktop') {
      if (parsed.type === 'ping') {
        this.send(ws, { v: 1, type: 'pong' })
        return
      }
      if (parsed.type === 'pong') return
      this.broadcast(parsed, 'mobile')
      this.notify(attachment.desktopId, parsed)
      return
    }

    if (parsed.type === 'ping' || parsed.type === 'pong') {
      this.send(ws, { v: 1, type: 'pong' })
      return
    }
    const desktop = this.desktopSocket()
    if (!desktop) {
      this.send(ws, { v: 1, type: 'desktop.offline' })
      return
    }
    this.forward(desktop, parsed)
  }

  webSocketClose(ws: WebSocket): void {
    const attachment = ws.deserializeAttachment() as Attachment | null
    try {
      ws.close(1000, 'closed')
    } catch {
      // Already closed by the peer.
    }
    if (attachment?.role === 'desktop' && !this.hasDesktop()) {
      this.broadcast({ v: 1, type: 'presence', desktopOnline: false }, 'mobile')
    }
  }

  webSocketError(ws: WebSocket): void {
    this.webSocketClose(ws)
  }

  /**
   * Wakes the phones that are not connected. A turn that ends or a permission
   * request is worth a notification; the notification itself carries no text.
   * A phone with a live socket already received the event, so it is skipped.
   */
  private notify(desktopId: string | undefined, message: RelayMessage): void {
    if (!desktopId || this.mobileSockets().length > 0) return
    const relevant =
      message.type === 'permission.request' ||
      (message.type === 'chat.event' &&
        (message.event.type === 'done' || message.event.type === 'error'))
    if (!relevant) return
    void this.ctx.waitUntil(deliverPush(this.env, desktopId).catch(() => 0))
  }

  private desktopSocket(): WebSocket | undefined {
    return this.ctx.getWebSockets('desktop')[0]
  }

  private hasDesktop(): boolean {
    return this.ctx.getWebSockets('desktop').length > 0
  }

  private mobileSockets(deviceId?: string): WebSocket[] {
    return deviceId
      ? this.ctx.getWebSockets(`mobile:${deviceId}`)
      : this.ctx.getWebSockets().filter((ws) => {
          const attachment = ws.deserializeAttachment() as Attachment | null
          return attachment?.role === 'mobile'
        })
  }

  private send(ws: WebSocket | undefined, message: RelayMessage): void {
    if (!ws) return
    try {
      ws.send(serializeRelayMessage(message))
    } catch {
      // A dying socket is handled by webSocketClose.
    }
  }

  private forward(ws: WebSocket, message: RelayMessage): void {
    this.send(ws, message)
  }

  private broadcast(message: RelayMessage, role: RemoteRole, deviceId?: string): void {
    const targets = role === 'desktop' ? [this.desktopSocket()] : this.mobileSockets(deviceId)
    for (const target of targets) this.send(target, message)
  }
}
