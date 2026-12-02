import { isAbsolute, normalize, relative, resolve, sep } from 'node:path'
import type { ToolRuntime } from './tools'

export interface ResolvedPath {
  abs: string
  rel: string
  outside: boolean
}

export function resolveWorkspacePath(runtime: ToolRuntime, input: string): ResolvedPath {
  const raw = input.trim()
  if (!raw) throw new Error('Percorso mancante.')
  const abs = normalize(isAbsolute(raw) ? raw : resolve(runtime.workspace, raw))
  const rel = relative(runtime.workspace, abs) || '.'
  const outside = rel.startsWith('..') || isAbsolute(rel)
  return { abs, rel: outside ? abs : rel.split(sep).join('/'), outside }
}

