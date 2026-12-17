import { createHash } from 'node:crypto'
import { basename, resolve } from 'node:path'
import type { RemoteProject } from '../../shared/remote'

/** Trailing slashes and a typo in the scheme make every fetch fail; normalize once. */
export function normalizeRelayUrl(value: unknown): string {
  if (typeof value !== 'string') return ''
  const trimmed = value.trim().replace(/\/+$/, '')
  if (!trimmed) return ''
  try {
    const parsed = new URL(trimmed)
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return ''
    if (parsed.protocol === 'http:' && !['localhost', '127.0.0.1'].includes(parsed.hostname)) {
      return ''
    }
    return parsed.toString().replace(/\/+$/, '')
  } catch {
    return ''
  }
}

/** Stable, opaque id: the phone sees this and the label, never the absolute path. */
export function projectIdForPath(path: string): string {
  return createHash('sha256').update(resolve(path)).digest('hex').slice(0, 12)
}

export function projectsFromPaths(paths: string[]): RemoteProject[] {
  const seen = new Set<string>()
  const projects: RemoteProject[] = []
  for (const path of paths) {
    if (!path) continue
    const id = projectIdForPath(path)
    if (seen.has(id)) continue
    seen.add(id)
    projects.push({ id, label: basename(path) || path })
  }
  return projects
}
