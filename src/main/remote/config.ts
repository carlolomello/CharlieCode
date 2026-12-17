import { existsSync } from 'node:fs'
import { chmod, mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { safeStorage } from 'electron'
import type { Platform } from '../../engine/platform'
import { normalizeRelayUrl } from './projects'

export {
  normalizeRelayUrl,
  projectIdForPath,
  projectsFromPaths
} from './projects'

export const REMOTE_CONFIG_FILE = 'remote.json'

export interface StoredRemoteConfig {
  enabled: boolean
  allowWrites: boolean
  relayUrl: string
  desktopId?: string
  /** Encrypted desktop token; never written in plain text when safeStorage works. */
  token?: string
  enabledProjectIds: string[]
}

/** Relay published for CharlieCode; the settings field still accepts another URL. */
export const DEFAULT_RELAY_URL = 'https://charliecode-remote.carlo-lomello.workers.dev'

const DEFAULTS: StoredRemoteConfig = {
  enabled: false,
  allowWrites: false,
  relayUrl: DEFAULT_RELAY_URL,
  enabledProjectIds: []
}

function protect(token: string): string {
  if (safeStorage.isEncryptionAvailable()) {
    return `enc:${safeStorage.encryptString(token).toString('base64')}`
  }
  // Linux without a keyring has no encryption backend. Keeping the token
  // usable is better than a remote feature that never turns on; the file is
  // still mode 600 and the token only talks to the relay.
  return `plain:${Buffer.from(token, 'utf8').toString('base64')}`
}

function unprotect(value: string | undefined): string | undefined {
  if (!value) return undefined
  try {
    if (value.startsWith('enc:')) {
      return safeStorage.decryptString(Buffer.from(value.slice(4), 'base64'))
    }
    if (value.startsWith('plain:')) {
      return Buffer.from(value.slice(5), 'base64').toString('utf8')
    }
  } catch {
    return undefined
  }
  return undefined
}

export function configPath(platform: Platform): string {
  return platform.configPath(REMOTE_CONFIG_FILE)
}

export async function loadRemoteConfig(platform: Platform): Promise<StoredRemoteConfig> {
  const file = configPath(platform)
  if (!existsSync(file)) return { ...DEFAULTS, enabledProjectIds: [] }
  try {
    const raw = JSON.parse(await readFile(file, 'utf8')) as Partial<StoredRemoteConfig>
    return {
      enabled: raw.enabled === true,
      allowWrites: raw.allowWrites === true,
      relayUrl: normalizeRelayUrl(raw.relayUrl),
      ...(typeof raw.desktopId === 'string' ? { desktopId: raw.desktopId } : {}),
      ...(typeof raw.token === 'string' ? { token: raw.token } : {}),
      enabledProjectIds: Array.isArray(raw.enabledProjectIds)
        ? raw.enabledProjectIds.filter((id): id is string => typeof id === 'string')
        : []
    }
  } catch {
    return { ...DEFAULTS, enabledProjectIds: [] }
  }
}

export async function saveRemoteConfig(
  platform: Platform,
  config: StoredRemoteConfig
): Promise<void> {
  const file = configPath(platform)
  await mkdir(dirname(file), { recursive: true })
  await writeFile(file, `${JSON.stringify(config, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 })
  await chmod(file, 0o600).catch(() => undefined)
}

export function storeToken(config: StoredRemoteConfig, token: string): StoredRemoteConfig {
  return { ...config, token: protect(token) }
}

export function readToken(config: StoredRemoteConfig): string | undefined {
  return unprotect(config.token)
}
