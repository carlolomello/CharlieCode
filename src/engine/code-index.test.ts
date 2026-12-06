import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  buildIndex,
  extractSymbols,
  invalidateIndex,
  loadIndex,
  outlineOf,
  projectOutline,
  searchIndex,
  tokenize
} from './code-index'
import { createPlatform } from './platform'

let root: string

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'charliecode-index-'))
})

afterEach(async () => {
  await rm(root, { recursive: true, force: true })
})

describe('tokenize', () => {
  it('spezza i nomi composti', () => {
    expect(tokenize('saveSession(userId)')).toEqual(['save', 'session', 'user'])
  })

  it('scarta le parole vuote nelle due lingue dell’interfaccia', () => {
    expect(tokenize('dove viene salvata la sessione')).toEqual(['salv', 'session'])
  })

  it('avvicina la domanda al nome: sessione → session', () => {
    expect(tokenize('sessione')).toEqual(tokenize('sessions'))
  })
})

describe('extractSymbols', () => {
  it('legge le definizioni TypeScript con il numero di riga', () => {
    const symbols = extractSymbols(
      'src/session.ts',
      [
        "import { readFile } from 'node:fs/promises'",
        'export interface Session {',
        '  id: string',
        '}',
        'export async function saveSession(id: string): Promise<void> {',
        '}',
        'export const loadSession = async (id: string) => id',
        'export class SessionStore {}'
      ].join('\n')
    )

    expect(symbols).toContainEqual({ name: 'Session', kind: 'interface', line: 2 })
    expect(symbols).toContainEqual({ name: 'saveSession', kind: 'function', line: 5 })
    expect(symbols).toContainEqual({ name: 'loadSession', kind: 'function', line: 7 })
    expect(symbols).toContainEqual({ name: 'SessionStore', kind: 'class', line: 8 })
  })

  it('non inventa simboli in una lingua che non conosce', () => {
    expect(extractSymbols('notes.md', '# Titolo\n\nTesto.')).toEqual([])
  })
})

describe('searchIndex', () => {
  it('trova il file giusto partendo dalla domanda in italiano', async () => {
    await mkdir(join(root, 'src'), { recursive: true })
    await writeFile(
      join(root, 'src', 'sessions.ts'),
      'export function saveSession(id: string) {\n  return id\n}\n'
    )
    await writeFile(
      join(root, 'src', 'billing.ts'),
      'export function chargeCard(amount: number) {\n  return amount\n}\n'
    )

    const index = await buildIndex(root)
    const hits = await searchIndex(index, 'dove viene salvata la sessione', 5)

    expect(hits[0]?.path).toBe('src/sessions.ts')
    expect(hits[0]?.symbols.join(' ')).toContain('saveSession')
    expect(hits[0]?.line).toBe(1)
  })

  it('non restituisce niente quando il progetto non parla di quello', async () => {
    await writeFile(join(root, 'notes.md'), '# Note\n\nNiente da vedere.\n')
    const index = await buildIndex(root)
    expect(await searchIndex(index, 'fatturazione elettronica', 5)).toEqual([])
  })
})

describe('outline', () => {
  it('dà la mappa di un file e quella del progetto', async () => {
    await mkdir(join(root, 'src'), { recursive: true })
    await writeFile(join(root, 'src', 'a.ts'), 'export function alpha() {}\nexport class Beta {}\n')

    const index = await buildIndex(root)
    expect(outlineOf(index, 'src/a.ts')?.symbols.map((symbol) => symbol.name)).toEqual([
      'alpha',
      'Beta'
    ])
    expect(projectOutline(index, 10)).toContain('src/a.ts:1 alpha (function)')
  })
})

describe('loadIndex', () => {
  it('usa la cache finché è fresca e la ricostruisce dopo l’invalidazione', async () => {
    const platform = createPlatform({ id: 'darwin', env: { HOME: root } })
    await writeFile(join(root, 'a.ts'), 'export const alpha = 1\n')

    const first = await loadIndex(platform, root)
    expect(first.files.map((file) => file.path)).toEqual(['a.ts'])

    await writeFile(join(root, 'b.ts'), 'export const beta = 2\n')
    const cached = await loadIndex(platform, root)
    expect(cached.builtAt).toBe(first.builtAt)

    // Una scrittura passa da qui: la ricerca dopo un edit deve vedere il file.
    await invalidateIndex(platform, root)
    const rebuilt = await loadIndex(platform, root)
    expect(rebuilt.files.map((file) => file.path).sort()).toEqual(['a.ts', 'b.ts'])
  })
})
