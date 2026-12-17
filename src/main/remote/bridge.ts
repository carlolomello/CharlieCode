import { hostname } from 'node:os'
import { resolve } from 'node:path'
import { loadConfig } from '../../engine/config'
import { listSessions, readSession } from '../../engine/sessions'
import type { Session } from '../../engine/session-types'
import type { Platform } from '../../engine/platform'
import {
  isRemoteChatStart,
  parseRelayMessage,
  serializeRelayMessage,
  type RelayMessage,
  type RemoteChatStart,
  type RemoteDevice,
  type RemotePairingStart,
  type RemoteProject,
  type RemoteSession,
  type RemoteSessionSummary,
  type RemoteSettingsPatch,
  type RemoteStatus
} from '../../shared/remote'
import { respondPermission, startChat, stopChat, type ChatOrigin } from '../ipc/chat'
import {
  loadRemoteConfig,
  normalizeRelayUrl,
  projectIdForPath,
  projectsFromPaths,
  readToken,
  saveRemoteConfig,
  storeToken,
  type StoredRemoteConfig
} from './config'

interface RelaySocket {
  readyState: number
  send(data: string): void
  close(): void
  addEventListener(type: string, listener: (event: unknown) => void): void
}

type SocketCtor = new (url: string) => RelaySocket

const OPEN = 1

export interface RemoteBridgeOptions {
  platform: Platform
  /** Called whenever the status changes, so the settings drawer can redraw. */
  onStatus?: (status: RemoteStatus) => void
  /** Local title for the desktop registration shown to paired phones. */
  desktopName?: string
}

/**
 * The desktop end of the remote relay.
 *
 * Everything travels over an outbound WebSocket opened by this process: no
 * listening port, no tunnel daemon and no inbound connection to the computer.
 * The bridge never touches provider keys; it only exposes the same session and
 * turn service the local renderer uses.
 */
export class RemoteBridge {
  private config: StoredRemoteConfig = {
    enabled: false,
    allowWrites: false,
    relayUrl: '',
    enabledProjectIds: []
  }
  private socket: RelaySocket | undefined
  private reconnectTimer: ReturnType<typeof setTimeout> | undefined
  private heartbeatTimer: ReturnType<typeof setInterval> | undefined
  private reconnectAttempt = 0
  private stopped = false
  private connected = false
  private lastError: string | undefined
  private pairingCode: string | undefined
  private pairingExpiresAt: string | undefined
  private devices: RemoteDevice[] = []
  private ready: Promise<void> | undefined

  constructor(private readonly options: RemoteBridgeOptions) {}

  async init(): Promise<void> {
    this.config = await loadRemoteConfig(this.options.platform)
    if (this.config.enabled && this.config.relayUrl) {
      this.ready = this.ensureConnected().catch((error) => {
        this.lastError = error instanceof Error ? error.message : String(error)
        this.emit()
      })
    }
  }

  async stop(): Promise<void> {
    this.stopped = true
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer)
    if (this.heartbeatTimer) clearInterval(this.heartbeatTimer)
    this.socket?.close()
    this.socket = undefined
    this.connected = false
  }

  async status(): Promise<RemoteStatus> {
    await this.ready?.catch(() => undefined)
    if (this.config.enabled && this.config.relayUrl && readToken(this.config)) {
      await this.refreshDevices().catch(() => undefined)
    }
    return this.snapshot()
  }

  async updateSettings(patch: RemoteSettingsPatch): Promise<RemoteStatus> {
    const previous = this.config
    const next: StoredRemoteConfig = { ...previous }
    if (typeof patch.enabled === 'boolean') next.enabled = patch.enabled
    if (typeof patch.allowWrites === 'boolean') next.allowWrites = patch.allowWrites
    if (typeof patch.relayUrl === 'string') {
      const normalized = normalizeRelayUrl(patch.relayUrl)
      if (patch.relayUrl.trim() && !normalized) {
        throw new Error('URL del relay non valido: usa https://…')
      }
      next.relayUrl = normalized
    }
    if (Array.isArray(patch.enabledProjectIds)) {
      const valid = new Set(this.allProjects().map((project) => project.id))
      next.enabledProjectIds = [
        ...new Set(patch.enabledProjectIds.filter((id) => typeof id === 'string' && valid.has(id)))
      ]
    }

    const relayChanged = next.relayUrl !== previous.relayUrl
    if (relayChanged) {
      delete next.desktopId
      delete next.token
      this.devices = []
      this.pairingCode = undefined
      this.pairingExpiresAt = undefined
    }
    this.config = next
    await saveRemoteConfig(this.options.platform, next)

    if (!next.enabled) {
      this.closeSocket()
      this.lastError = undefined
      this.emit()
      return this.snapshot()
    }
    if (relayChanged || !this.socket) {
      this.reconnectAttempt = 0
      this.ready = this.ensureConnected().catch((error) => {
        this.lastError = error instanceof Error ? error.message : String(error)
        this.emit()
      })
      await this.ready.catch(() => undefined)
    } else {
      this.sendWorkspaces()
      this.emit()
    }
    return this.snapshot()
  }

  async startPairing(): Promise<RemotePairingStart> {
    if (!this.config.enabled || !this.config.relayUrl) {
      throw new Error('Attiva prima il lavoro remoto e imposta l’URL del relay.')
    }
    if (this.config.enabledProjectIds.length === 0) {
      throw new Error('Abilita almeno un progetto prima di generare il codice.')
    }
    const result = await this.request<RemotePairingStart>('/api/pair/start', { method: 'POST' })
    this.pairingCode = result.code
    this.pairingExpiresAt = result.expiresAt
    this.emit()
    return result
  }

  async refreshDevices(): Promise<RemoteDevice[]> {
    if (!this.config.relayUrl || !readToken(this.config)) {
      this.devices = []
      return this.devices
    }
    const result = await this.request<{ devices: RemoteDevice[] }>('/api/devices', { method: 'GET' })
    this.devices = result.devices
    this.emit()
    return this.devices
  }

  async revokeDevice(id: string): Promise<RemoteStatus> {
    await this.request(`/api/devices/${encodeURIComponent(id)}`, { method: 'DELETE' })
    await this.refreshDevices().catch(() => undefined)
    this.emit()
    return this.snapshot()
  }

  private desktopName(): string {
    return this.options.desktopName ?? `${hostname()} · CharlieCode`
  }

  private allProjects(): RemoteProject[] {
    const paths: string[] = []
    // The bridge is configured through the same recent workspace list the
    // renderer already trusts. The list is refreshed with the config on each
    // status read by the IPC layer.
    for (const path of this.workspacePaths) paths.push(path)
    return projectsFromPaths(paths)
  }

  /** Latest workspace paths the IPC layer told us about. */
  private workspacePaths: string[] = []

  setWorkspaces(paths: string[]): void {
    this.workspacePaths = paths.filter((path) => typeof path === 'string' && path.trim())
    if (this.connected) this.sendWorkspaces()
  }

  private enabledProjects(): RemoteProject[] {
    const enabled = new Set(this.config.enabledProjectIds)
    return this.allProjects().filter((project) => enabled.has(project.id))
  }

  private resolveProject(projectId: string | undefined): string | undefined {
    if (!projectId) return undefined
    const project = this.enabledProjects().find((entry) => entry.id === projectId)
    if (!project) return undefined
    const match = this.workspacePaths.find((path) => projectIdForPath(path) === project.id)
    return match ? resolve(match) : undefined
  }

  private projectForPath(path: string | undefined): RemoteProject | undefined {
    if (!path) return undefined
    const id = projectIdForPath(path)
    return this.enabledProjects().find((project) => project.id === id)
  }

  private snapshot(): RemoteStatus {
    const pairUrl =
      this.config.relayUrl && this.pairingCode
        ? `${this.config.relayUrl}/app/?pair=${this.pairingCode}`
        : undefined
    return {
      enabled: this.config.enabled,
      allowWrites: this.config.allowWrites,
      relayUrl: this.config.relayUrl,
      ...(this.config.desktopId ? { desktopId: this.config.desktopId } : {}),
      connected: this.connected,
      ...(this.lastError ? { error: this.lastError } : {}),
      ...(this.pairingCode ? { pairingCode: this.pairingCode } : {}),
      ...(this.pairingExpiresAt ? { pairingExpiresAt: this.pairingExpiresAt } : {}),
      ...(pairUrl ? { pairUrl } : {}),
      projects: this.allProjects(),
      enabledProjectIds: this.config.enabledProjectIds,
      devices: this.devices
    }
  }

  private emit(): void {
    this.options.onStatus?.(this.snapshot())
  }

  private async ensureConnected(): Promise<void> {
    if (!this.config.relayUrl) return
    if (!readToken(this.config) || !this.config.desktopId) {
      await this.register()
    }
    this.connectSocket()
  }

  private async register(): Promise<void> {
    const result = await this.request<{ desktopId: string; token: string }>(
      '/api/desktop/register',
      {
        method: 'POST',
        body: JSON.stringify({ name: this.desktopName() }),
        skipAuth: true
      }
    )
    this.config = storeToken(
      { ...this.config, desktopId: result.desktopId },
      result.token
    )
    await saveRemoteConfig(this.options.platform, this.config)
  }

  private async request<T>(
    path: string,
    options: RequestInit & { skipAuth?: boolean } = {}
  ): Promise<T> {
    if (!this.config.relayUrl) throw new Error('URL del relay mancante.')
    const headers = new Headers(options.headers)
    const token = readToken(this.config)
    if (!options.skipAuth && token) headers.set('authorization', `Bearer ${token}`)
    if (options.body && !headers.has('content-type')) {
      headers.set('content-type', 'application/json')
    }
    const response = await fetch(`${this.config.relayUrl}${path}`, { ...options, headers })
    const data = (await response.json().catch(() => ({}))) as { error?: string } & T
    if (!response.ok) throw new Error(data.error ?? `Relay: HTTP ${response.status}`)
    return data
  }

  private async connectSocket(): Promise<void> {
    if (this.stopped || !this.config.enabled) return
    const token = readToken(this.config)
    if (!token) throw new Error('Desktop non registrato.')
    const ticket = await this.request<{ ticket: string }>('/api/ws-ticket', { method: 'POST' })
    const wsUrl = `${this.config.relayUrl.replace(/^http/i, 'ws')}/ws?ticket=${encodeURIComponent(ticket.ticket)}`
    const Ctor = (globalThis as unknown as { WebSocket?: SocketCtor }).WebSocket
    if (!Ctor) throw new Error('WebSocket non disponibile in questa versione di Electron.')
    this.closeSocket()
    const socket = new Ctor(wsUrl)
    this.socket = socket
    socket.addEventListener('open', () => {
      if (this.socket !== socket) return
      this.connected = true
      this.lastError = undefined
      this.reconnectAttempt = 0
      this.sendWorkspaces()
      this.startHeartbeat()
      this.emit()
    })
    socket.addEventListener('message', (event) => {
      if (this.socket !== socket) return
      const raw = (event as { data?: unknown }).data
      if (typeof raw !== 'string') return
      const message = parseRelayMessage(raw)
      if (message) void this.handleMessage(message)
    })
    socket.addEventListener('close', () => {
      if (this.socket !== socket) return
      this.connected = false
      this.socket = undefined
      if (this.heartbeatTimer) clearInterval(this.heartbeatTimer)
      this.emit()
      this.scheduleReconnect()
    })
    socket.addEventListener('error', () => {
      if (this.socket !== socket) return
      this.lastError = 'Connessione al relay non riuscita.'
      this.emit()
    })
  }

  private closeSocket(): void {
    if (this.heartbeatTimer) clearInterval(this.heartbeatTimer)
    this.heartbeatTimer = undefined
    const socket = this.socket
    this.socket = undefined
    this.connected = false
    socket?.close()
  }

  private scheduleReconnect(): void {
    if (this.stopped || !this.config.enabled) return
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer)
    const delay = Math.min(30_000, 1_000 * 2 ** this.reconnectAttempt)
    this.reconnectAttempt += 1
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = undefined
      this.ensureConnected().catch((error) => {
        this.lastError = error instanceof Error ? error.message : String(error)
        this.emit()
        this.scheduleReconnect()
      })
    }, delay)
  }

  private startHeartbeat(): void {
    if (this.heartbeatTimer) clearInterval(this.heartbeatTimer)
    this.heartbeatTimer = setInterval(() => {
      this.send({ v: 1, type: 'ping' })
    }, 25_000)
  }

  private send(message: RelayMessage): void {
    const socket = this.socket
    if (!socket || socket.readyState !== OPEN) return
    try {
      socket.send(serializeRelayMessage(message))
    } catch {
      // The close handler reconnects.
    }
  }

  private sendWorkspaces(): void {
    this.send({
      v: 1,
      type: 'workspaces',
      projects: this.enabledProjects(),
      allowWrites: this.config.allowWrites
    })
  }

  private async handleMessage(message: RelayMessage): Promise<void> {
    switch (message.type) {
      case 'sessions.list':
        this.send({ v: 1, type: 'sessions', sessions: await this.remoteSessions() })
        break
      case 'session.load':
        await this.handleSessionLoad(message.sessionId)
        break
      case 'chat.start':
        await this.handleChatStart(message.payload)
        break
      case 'chat.stop':
        await stopChat(message.requestId)
        break
      case 'permission.decision':
        // Remote clients can allow a single action or deny; "allow always"
        // stays a desktop-only decision.
        respondPermission(message.permissionId, message.decision === 'allow' ? 'allow' : 'deny')
        break
      case 'ping':
        this.send({ v: 1, type: 'pong' })
        // The relay pings the desktop when a new phone joins: resend the
        // project allow-list so the phone sees it without reconnecting.
        this.sendWorkspaces()
        break
      default:
        break
    }
  }

  private async remoteSessions(): Promise<RemoteSessionSummary[]> {
    const sessions = await listSessions(this.options.platform)
    const result: RemoteSessionSummary[] = []
    for (const session of sessions) {
      if (!session.chatOnly) {
        const project = this.projectForPath(session.workspacePath)
        if (!project) continue
        result.push({
          id: session.id,
          title: session.title,
          createdAt: session.createdAt,
          updatedAt: session.updatedAt,
          projectId: project.id,
          projectLabel: project.label,
          effort: session.effort,
          ...(session.modelKey ? { modelKey: session.modelKey } : {}),
          messageCount: session.messageCount,
          preview: session.preview
        })
      } else {
        result.push({
          id: session.id,
          title: session.title,
          createdAt: session.createdAt,
          updatedAt: session.updatedAt,
          chatOnly: true,
          effort: session.effort,
          ...(session.modelKey ? { modelKey: session.modelKey } : {}),
          messageCount: session.messageCount,
          preview: session.preview
        })
      }
    }
    return result
  }

  private canAccessSession(session: Session): boolean {
    if (session.chatOnly) return true
    return Boolean(this.projectForPath(session.workspacePath))
  }

  private toRemoteSession(session: Session): RemoteSession {
    const project = this.projectForPath(session.workspacePath)
    return {
      id: session.id,
      title: session.title,
      createdAt: session.createdAt,
      updatedAt: session.updatedAt,
      ...(project ? { projectId: project.id } : {}),
      ...(session.chatOnly ? { chatOnly: true } : {}),
      effort: session.effort,
      ...(session.modelKey ? { modelKey: session.modelKey } : {}),
      messages: session.messages
    }
  }

  private async handleSessionLoad(sessionId: string): Promise<void> {
    const session = await readSession(this.options.platform, sessionId)
    if (!session || !this.canAccessSession(session)) {
      this.send({ v: 1, type: 'error', message: 'Sessione non disponibile da remoto.' })
      return
    }
    this.send({ v: 1, type: 'session', session: this.toRemoteSession(session) })
  }

  private async handleChatStart(rawPayload: unknown): Promise<void> {
    if (!isRemoteChatStart(rawPayload)) {
      const maybe = rawPayload as { requestId?: unknown } | undefined
      const requestId = typeof maybe?.requestId === 'string' ? maybe.requestId : ''
      this.send({ v: 1, type: 'chat.started', requestId, error: 'Richiesta non valida.' })
      return
    }
    const payload: RemoteChatStart = rawPayload
    const existing = payload.sessionId
      ? await readSession(this.options.platform, payload.sessionId)
      : undefined
    if (payload.sessionId && (!existing || !this.canAccessSession(existing))) {
      this.send({
        v: 1,
        type: 'chat.started',
        requestId: payload.requestId,
        error: 'Sessione non disponibile da remoto.'
      })
      return
    }

    const projectPath = payload.projectId
      ? this.resolveProject(payload.projectId)
      : existing?.workspacePath
    if (!payload.projectId && !existing?.chatOnly && !projectPath) {
      this.send({
        v: 1,
        type: 'chat.started',
        requestId: payload.requestId,
        error: 'Progetto non abilitato per il lavoro remoto.'
      })
      return
    }
    if (payload.projectId && !projectPath) {
      this.send({
        v: 1,
        type: 'chat.started',
        requestId: payload.requestId,
        error: 'Progetto non abilitato per il lavoro remoto.'
      })
      return
    }

    const { config } = await loadConfig(this.options.platform)
    const origin: ChatOrigin = {
      remote: {
        onEvent: (envelope) =>
          this.send({
            v: 1,
            type: 'chat.event',
            requestId: envelope.requestId,
            event: envelope.event
          }),
        onSession: (envelope) =>
          this.send({
            v: 1,
            type: 'chat.session',
            requestId: envelope.requestId,
            sessionId: envelope.sessionId,
            title: envelope.title,
            updatedAt: envelope.updatedAt
          }),
        onPermission: (envelope) =>
          this.send({
            v: 1,
            type: 'permission.request',
            requestId: envelope.requestId,
            request: envelope.request
          }),
        onPermissionResolved: (permissionId) =>
          this.send({ v: 1, type: 'permission.resolved', permissionId })
      }
    }
    const result = await startChat(
      {
        requestId: payload.requestId,
        ...(payload.sessionId ? { sessionId: payload.sessionId } : {}),
        userMessageId: payload.userMessageId,
        assistantMessageId: payload.assistantMessageId,
        modelKey: existing?.modelKey ?? config.defaultModel ?? '',
        text: payload.text,
        effort: config.effort,
        ...(payload.team ? { team: true } : {}),
        // Without the explicit write switch a remote prompt can only explore
        // and plan. The local permission gate stays authoritative either way.
        mode: this.config.allowWrites ? payload.mode ?? 'plan' : 'plan',
        ...(existing?.chatOnly || !projectPath ? { chatOnly: true } : { workspacePath: projectPath })
      },
      origin
    )
    this.send({
      v: 1,
      type: 'chat.started',
      requestId: payload.requestId,
      ...(result.sessionId ? { sessionId: result.sessionId } : {}),
      ...(result.error ? { error: result.error } : {})
    })
  }
}
