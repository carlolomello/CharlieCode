import type { Session, SessionSummary, StoredMessage } from '../engine/session-types'
import type { EngineEvent, PermissionRequest } from '../engine/types'

/**
 * Wire contract for the remote relay.
 *
 * Pure data and pure checks only: the Electron main process and the Worker
 * import this file, so it must not pull in Node or browser APIs. The Worker
 * validates every message before forwarding it; the desktop validates again
 * because the relay is not trusted with what runs on the machine.
 */

export const REMOTE_PROTOCOL_VERSION = 1 as const

export type RemoteRole = 'desktop' | 'mobile'

export interface RemoteProject {
  /** Opaque id; the PWA never receives the absolute path of the project. */
  id: string
  label: string
}

export interface RemoteSessionSummary {
  id: string
  title: string
  createdAt: string
  updatedAt: string
  projectId?: string
  projectLabel?: string
  chatOnly?: boolean
  effort: SessionSummary['effort']
  modelKey?: string
  messageCount: number
  preview: string
}

export interface RemoteSession {
  id: string
  title: string
  createdAt: string
  updatedAt: string
  projectId?: string
  chatOnly?: boolean
  effort: Session['effort']
  modelKey?: string
  messages: StoredMessage[]
}

export interface RemoteChatStart {
  requestId: string
  sessionId?: string
  userMessageId: string
  assistantMessageId: string
  projectId?: string
  text: string
  mode?: 'plan' | 'build'
  team?: boolean
}

export type RemotePermissionDecision = 'allow' | 'deny'

export type RelayMessage =
  | { v: 1; type: 'presence'; desktopOnline: boolean }
  | { v: 1; type: 'workspaces'; projects: RemoteProject[]; allowWrites?: boolean }
  | { v: 1; type: 'sessions.list' }
  | { v: 1; type: 'sessions'; sessions: RemoteSessionSummary[] }
  | { v: 1; type: 'session.load'; sessionId: string }
  | { v: 1; type: 'session'; session: RemoteSession }
  | { v: 1; type: 'chat.start'; payload: RemoteChatStart }
  | { v: 1; type: 'chat.started'; requestId: string; sessionId?: string; error?: string }
  | { v: 1; type: 'chat.event'; requestId: string; event: EngineEvent }
  | {
      v: 1
      type: 'chat.session'
      requestId: string
      sessionId: string
      title: string
      updatedAt: string
    }
  | { v: 1; type: 'chat.stop'; requestId: string }
    | { v: 1; type: 'permission.request'; requestId: string; request: PermissionRequest }
  | { v: 1; type: 'permission.resolved'; permissionId: string }
  | {
    v: 1
    type: 'permission.decision'
      permissionId: string
      decision: RemotePermissionDecision
    }
  | { v: 1; type: 'error'; message: string }
  | { v: 1; type: 'desktop.offline' }
  | { v: 1; type: 'ping' }
  | { v: 1; type: 'pong' }

/** Messages a desktop is allowed to send to the relay. */
const DESKTOP_TYPES = new Set([
  'sessions',
  'session',
  'chat.started',
  'chat.event',
  'chat.session',
  'permission.request',
  'permission.resolved',
  'workspaces',
  'error',
  'ping',
  'pong'
])

/** Messages a phone is allowed to send to the relay. */
const MOBILE_TYPES = new Set([
  'sessions.list',
  'session.load',
  'chat.start',
  'chat.stop',
  'permission.decision',
  'error',
  'ping',
  'pong'
])

export function allowedForRole(role: RemoteRole, type: string): boolean {
  return (role === 'desktop' ? DESKTOP_TYPES : MOBILE_TYPES).has(type)
}

/**
 * Parses one frame from the WebSocket. Oversized frames are rejected before
 * JSON.parse: a phone or a buggy client must not make the Worker allocate a
 * huge object just to discard it.
 */
export function parseRelayMessage(raw: unknown, maxBytes = 512 * 1024): RelayMessage | undefined {
  if (typeof raw !== 'string' || raw.length > maxBytes) return undefined
  let value: unknown
  try {
    value = JSON.parse(raw)
  } catch {
    return undefined
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined
  const record = value as Record<string, unknown>
  if (record.v !== REMOTE_PROTOCOL_VERSION) return undefined
  if (typeof record.type !== 'string' || record.type.length === 0) return undefined
  return value as RelayMessage
}

export function serializeRelayMessage(message: RelayMessage): string {
  return JSON.stringify(message)
}

export function isRemoteProject(value: unknown): value is RemoteProject {
  if (typeof value !== 'object' || value === null) return false
  const record = value as Record<string, unknown>
  return typeof record.id === 'string' && typeof record.label === 'string'
}

export function isRemoteChatStart(value: unknown): value is RemoteChatStart {
  if (typeof value !== 'object' || value === null) return false
  const record = value as Record<string, unknown>
  return (
    typeof record.requestId === 'string' &&
    typeof record.userMessageId === 'string' &&
    typeof record.assistantMessageId === 'string' &&
    typeof record.text === 'string' &&
    record.text.length <= 100_000
  )
}

export interface RemoteDevice {
  id: string
  name: string
  createdAt: string
  lastSeenAt?: string
}

export interface RemoteStatus {
  enabled: boolean
  allowWrites: boolean
  relayUrl: string
  /** Empty until the app has registered itself with the relay. */
  desktopId?: string
  /** true only while the outbound WebSocket is open and authenticated. */
  connected: boolean
  /** Last connection error, if any; cleared on a successful reconnect. */
  error?: string
  pairingCode?: string
  pairingExpiresAt?: string
  /** Link to open on the phone; empty until a code exists. */
  pairUrl?: string
  projects: RemoteProject[]
  enabledProjectIds: string[]
  devices: RemoteDevice[]
}

export interface RemoteSettingsPatch {
  enabled?: boolean
  allowWrites?: boolean
  relayUrl?: string
  enabledProjectIds?: string[]
}

export interface RemotePairingStart {
  code: string
  expiresAt: string
}
