import { stat } from 'node:fs/promises'
import { resolve } from 'node:path'
import { loadConfig } from '../engine/config'
import { platform } from './platform'
import { tr } from '../engine/i18n'

/**
 * Path checks for everything that comes from the renderer.
 *
 * The renderer can send any string, so a path is a claim, not a fact:
 * `assertDirectory` proves it exists, `assertWorkspace` also proves the user
 * opened it (the workspace or one of the recent ones). Handlers used to trust
 * the payload; these two are the fix.
 */

async function existingDirectory(path: string, label: string): Promise<string> {
  const info = await stat(path).catch(() => undefined)
  if (!info?.isDirectory()) throw new Error(tr("La cartella del progetto non esiste: {0}", [label]))
  return path
}

export async function assertDirectory(path: unknown): Promise<string> {
  if (typeof path !== 'string' || !path.trim()) throw new Error(tr("Progetto mancante."))
  return existingDirectory(resolve(path), path)
}

export async function assertWorkspace(path: unknown): Promise<string> {
  if (typeof path !== 'string' || !path.trim()) throw new Error(tr("Progetto mancante."))
  const resolved = resolve(path)
  const { config } = await loadConfig(platform)
  const allowed = new Set(
    [config.workspace, ...config.recentWorkspaces]
      .filter((entry): entry is string => Boolean(entry))
      .map((entry) => resolve(entry))
  )
  if (!allowed.has(resolved)) throw new Error(tr("Progetto non valido o non aperto di recente."))
  return existingDirectory(resolved, path)
}
