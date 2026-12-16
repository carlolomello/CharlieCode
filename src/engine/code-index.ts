import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { join, relative, sep } from 'node:path'
import type { Platform } from './platform'
import { tr } from './i18n'

/**
 * A local index of the project: files, symbols and term counts.
 *
 * A coding agent on a big repository cannot grep its way around: a regex either
 * returns 200 hits or nothing, and a whole-tree walk costs a second per call.
 * This is the smallest thing that behaves like RAG without a network call, an
 * embedding model or a key: one pass over the text files, an on-disk cache, and
 * BM25 ranking over identifiers (camelCase is split, so `saveSession` is found
 * by "session"). It never leaves the machine and never invents a path: the
 * result is always `file:line` plus a snippet the model can then `read`.
 */

/** Dependency and build directories: never indexed, never searched. */
export const SKIP_DIRS = new Set([
  'node_modules',
  '.git',
  '.hg',
  '.svn',
  'dist',
  'out',
  'build',
  'release',
  '.next',
  '.nuxt',
  '.turbo',
  '.cache',
  'coverage',
  '.venv',
  'venv',
  '__pycache__',
  'target',
  '.idea',
  '.vscode',
  'vendor',
  'Pods',
  '.gradle',
  '.m2'
])

/** Extensions worth indexing: code, docs, config. Everything else is skipped. */
const TEXT_EXTENSIONS = new Set([
  'ts', 'tsx', 'js', 'jsx', 'mjs', 'cjs', 'vue', 'svelte',
  'py', 'go', 'rs', 'java', 'kt', 'kts', 'scala', 'cs', 'fs', 'vb',
  'c', 'h', 'cc', 'cpp', 'cxx', 'hpp', 'hh', 'm', 'mm', 'swift',
  'rb', 'php', 'pl', 'lua', 'r', 'dart', 'ex', 'exs', 'clj', 'hs',
  'sh', 'bash', 'zsh', 'fish', 'ps1', 'bat',
  'sql', 'graphql', 'gql', 'proto', 'tf',
  'md', 'mdx', 'txt', 'rst', 'adoc',
  'json', 'jsonc', 'yaml', 'yml', 'toml', 'ini', 'conf', 'env.example',
  'css', 'scss', 'less', 'html', 'htm', 'xml', 'svg'
])

const MAX_FILES = 12_000
const MAX_FILE_BYTES = 400_000
const MAX_TERMS_PER_FILE = 800
const MAX_DEPTH = 12
const INDEX_VERSION = 4
const INDEX_TTL_MS = 5 * 60 * 1000

/**
 * Words that say nothing about the code. Both languages the UI speaks, so a
 * question phrased the way the user typed it still ranks the right file.
 */
const STOPWORDS = new Set([
  'the', 'and', 'for', 'with', 'from', 'that', 'this', 'these', 'those', 'into',
  'over', 'under', 'then', 'than', 'when', 'where', 'which', 'while', 'have',
  'has', 'had', 'was', 'were', 'are', 'you', 'your', 'our', 'their', 'its',
  'not', 'but', 'all', 'any', 'can', 'will', 'would', 'should', 'could',
  'about', 'after', 'before', 'also', 'more', 'most', 'some', 'such', 'only',
  'just', 'very', 'how', 'why', 'what', 'does', 'did', 'per', 'con', 'che',
  'chi', 'cui', 'dei', 'del', 'della', 'delle', 'degli', 'dello', 'una', 'uno',
  'gli', 'le', 'lo', 'la', 'il', 'un', 'di', 'da', 'in', 'su', 'tra', 'fra',
  'non', 'più', 'anche', 'come', 'dove', 'quando', 'cosa', 'quale', 'quali',
  'questo', 'questa', 'questi', 'queste', 'sono', 'essere', 'fare', 'fatto',
  'tutto', 'tutti', 'senza', 'dopo', 'prima', 'solo', 'molto', 'può', 'deve',
  'viene', 'vengono', 'usa', 'usare', 'serve', 'devo', 'vorrei'
])

export interface SymbolEntry {
  name: string
  kind: string
  line: number
}

export interface IndexedFile {
  path: string
  size: number
  mtimeMs: number
  symbols: SymbolEntry[]
  terms: Record<string, number>
  length: number
}

export interface ProjectIndex {
  version: number
  root: string
  builtAt: number
  files: IndexedFile[]
  /** Document frequency per term, for BM25. */
  df: Record<string, number>
  averageLength: number
  truncated: boolean
}

/* ------------------------------- symbols -------------------------------- */

interface SymbolRule {
  re: RegExp
  kind: string
}

/** One table per language family: what a definition looks like in that syntax. */
const SYMBOL_RULES: { exts: Set<string>; rules: SymbolRule[] }[] = [
  {
    exts: new Set(['ts', 'tsx', 'js', 'jsx', 'mjs', 'cjs', 'vue', 'svelte']),
    rules: [
      {
        re: /^\s{0,4}(?:export\s+)?(?:default\s+)?(?:declare\s+)?(?:abstract\s+)?(?:async\s+)?function\s*\*?\s*([A-Za-z_$][\w$]*)/,
        kind: 'function'
      },
      {
        re: /^\s{0,4}(?:export\s+)?(?:default\s+)?(?:abstract\s+)?class\s+([A-Za-z_$][\w$]*)/,
        kind: 'class'
      },
      { re: /^\s{0,4}(?:export\s+)?interface\s+([A-Za-z_$][\w$]*)/, kind: 'interface' },
      { re: /^\s{0,4}(?:export\s+)?type\s+([A-Za-z_$][\w$]*)\s*=/, kind: 'type' },
      { re: /^\s{0,4}(?:export\s+)?enum\s+([A-Za-z_$][\w$]*)/, kind: 'enum' },
      {
        re: /^\s{0,4}(?:export\s+)?const\s+([A-Za-z_$][\w$]*)\s*(?::[^=]+)?=\s*(?:async\s*)?(?:\([^)]*\)|[A-Za-z_$][\w$]*)\s*=>/,
        kind: 'function'
      }
    ]
  },
  {
    exts: new Set(['py']),
    rules: [
      { re: /^\s*(?:async\s+)?def\s+([A-Za-z_]\w*)/, kind: 'function' },
      { re: /^\s*class\s+([A-Za-z_]\w*)/, kind: 'class' }
    ]
  },
  {
    exts: new Set(['go']),
    rules: [
      { re: /^func\s+(?:\([^)]*\)\s*)?([A-Za-z_]\w*)/, kind: 'function' },
      { re: /^type\s+([A-Za-z_]\w*)/, kind: 'type' }
    ]
  },
  {
    exts: new Set(['rs']),
    rules: [
      {
        re: /^\s*(?:pub(?:\([^)]*\))?\s+)?(?:async\s+)?(?:unsafe\s+)?fn\s+([A-Za-z_]\w*)/,
        kind: 'function'
      },
      { re: /^\s*(?:pub(?:\([^)]*\))?\s+)?(?:struct|enum|trait|union)\s+([A-Za-z_]\w*)/, kind: 'type' },
      { re: /^\s*impl(?:<[^>]*>)?\s+(?:[\w:<>]+\s+for\s+)?([A-Za-z_]\w*)/, kind: 'impl' },
      { re: /^\s*(?:pub(?:\([^)]*\))?\s+)?mod\s+([A-Za-z_]\w*)/, kind: 'module' }
    ]
  },
  {
    exts: new Set(['java', 'kt', 'kts', 'scala', 'cs', 'fs', 'swift', 'dart']),
    rules: [
      {
        re: /^\s*(?:(?:public|private|protected|internal|static|final|abstract|sealed|data|open)\s+)*(?:class|interface|enum|record|struct|object|trait)\s+([A-Za-z_]\w*)/,
        kind: 'type'
      },
      {
        re: /^\s*(?:(?:public|private|protected|internal|static|final|abstract|override|suspend)\s+)*(?:fun|void|def)\s+([A-Za-z_]\w*)/,
        kind: 'function'
      }
    ]
  },
  {
    exts: new Set(['rb']),
    rules: [
      { re: /^\s*def\s+(?:self\.)?([A-Za-z_]\w*[?!]?)/, kind: 'function' },
      { re: /^\s*(?:class|module)\s+([A-Z]\w*)/, kind: 'class' }
    ]
  },
  {
    exts: new Set(['php']),
    rules: [
      { re: /^\s*(?:(?:public|private|protected|static|final|abstract)\s+)*function\s+([A-Za-z_]\w*)/, kind: 'function' },
      { re: /^\s*(?:abstract\s+|final\s+)?(?:class|interface|trait|enum)\s+([A-Za-z_]\w*)/, kind: 'class' }
    ]
  },
  {
    exts: new Set(['c', 'h', 'cc', 'cpp', 'cxx', 'hpp', 'hh', 'm', 'mm']),
    rules: [
      { re: /^\s*(?:template\s*<[^>]*>\s*)?(?:class|struct|enum(?:\s+class)?)\s+([A-Za-z_]\w*)/, kind: 'type' },
      { re: /^\s*[A-Za-z_][\w:<>,*&\s]*\s+\**([A-Za-z_]\w*)\s*\([^;]*$/, kind: 'function' }
    ]
  },
  {
    exts: new Set(['sh', 'bash', 'zsh', 'fish', 'ps1']),
    rules: [{ re: /^\s*(?:function\s+)?([A-Za-z_][\w-]*)\s*\(\)\s*\{?/, kind: 'function' }]
  }
]

const RULES_BY_EXT = new Map<string, SymbolRule[]>()
for (const family of SYMBOL_RULES) {
  for (const ext of family.exts) RULES_BY_EXT.set(ext, family.rules)
}

export function extensionOf(path: string): string {
  const base = path.split('/').pop() ?? path
  const dot = base.lastIndexOf('.')
  return dot > 0 ? base.slice(dot + 1).toLowerCase() : ''
}

/** Definitions a file declares, in order, with their line. */
export function extractSymbols(path: string, content: string): SymbolEntry[] {
  const rules = RULES_BY_EXT.get(extensionOf(path))
  if (!rules) return []
  const symbols: SymbolEntry[] = []
  const lines = content.split('\n')
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] ?? ''
    if (line.length > 400) continue
    for (const rule of rules) {
      const match = rule.re.exec(line)
      const name = match?.[1]
      // A keyword matched as a name (`class` alone) is not a definition.
      if (!name || name.length < 2) continue
      symbols.push({ name, kind: rule.kind, line: index + 1 })
      break
    }
  }
  return symbols
}

/* ------------------------------- tokens --------------------------------- */

/** `saveSession` → `save`, `session`; `MAX_WALK_FILES` → `walk`, `files`. */
export function splitIdentifier(word: string): string[] {
  return word
    .split(/(?<=[a-z0-9])(?=[A-Z])|(?<=[A-Z])(?=[A-Z][a-z])|_/)
    .map((part) => part.toLowerCase())
    .filter(Boolean)
}

/**
 * Suffixes that carry no meaning for retrieval, longest first.
 *
 * The index has to bridge the two vocabularies: the user asks "dove viene
 * salvata la sessione", the code says `saveSession`. English plurals and
 * Italian inflections are stripped on both sides, so the question and the
 * identifier meet on the same stem.
 */
const SUFFIXES = [
  'azioni', 'azione', 'amenti', 'amento', 'mente', 'zione', 'zioni', 'atore',
  'atrice', 'ando', 'endo', 'ista', 'isti', 'ata', 'ate', 'ati', 'ato',
  'are', 'ere', 'ire', 'ing', 'ers', 's', 'e', 'i', 'o', 'a'
]

export function stem(term: string): string {
  for (const suffix of SUFFIXES) {
    if (term.length - suffix.length >= 4 && term.endsWith(suffix)) {
      return term.slice(0, -suffix.length)
    }
  }
  return term
}

export function tokenize(text: string): string[] {
  const out: string[] = []
  // One scan for identifiers instead of splitting the whole text on every
  // punctuation mark: on a 400 KB file the split produced hundreds of thousands
  // of empty strings and was the whole cost of building the index.
  const pattern = /[A-Za-z_$][A-Za-z0-9_$]*/g
  let match: RegExpExecArray | null
  while ((match = pattern.exec(text)) !== null) {
    for (const part of splitIdentifier(match[0])) {
      if (part.length < 3 || part.length > 40) continue
      if (STOPWORDS.has(part)) continue
      out.push(stem(part))
    }
  }
  return out
}

/* -------------------------------- index --------------------------------- */

function isTextFile(path: string): boolean {
  return TEXT_EXTENSIONS.has(extensionOf(path))
}

async function walkTextFiles(
  root: string,
  onFile: (abs: string, rel: string) => Promise<void>
): Promise<{ scanned: number; truncated: boolean }> {
  let scanned = 0
  let truncated = false
  const queue: { dir: string; depth: number }[] = [{ dir: root, depth: 0 }]

  while (queue.length > 0) {
    const { dir, depth } = queue.shift()!
    if (depth > MAX_DEPTH) continue
    let entries
    try {
      entries = await readdir(dir, { withFileTypes: true })
    } catch {
      continue
    }
    for (const entry of entries) {
      if (scanned >= MAX_FILES) {
        truncated = true
        break
      }
      const abs = join(dir, entry.name)
      if (entry.isDirectory()) {
        if (SKIP_DIRS.has(entry.name) || entry.name.startsWith('.')) continue
        queue.push({ dir: abs, depth: depth + 1 })
        continue
      }
      if (!entry.isFile()) continue
      const rel = relative(root, abs).split(sep).join('/')
      if (!isTextFile(rel)) continue
      scanned += 1
      await onFile(abs, rel)
    }
    if (truncated) break
  }

  return { scanned, truncated }
}

export async function buildIndex(root: string): Promise<ProjectIndex> {
  const files: IndexedFile[] = []
  const df: Record<string, number> = {}
  let totalLength = 0

  const { truncated } = await walkTextFiles(root, async (abs, rel) => {
    const info = await stat(abs).catch(() => undefined)
    if (!info?.isFile() || info.size > MAX_FILE_BYTES) return
    // A binary that slipped past the extension list is not text.
    const content = await readFile(abs, 'utf8').catch(() => '')
    if (!content || content.includes('\u0000')) return

    const terms: Record<string, number> = {}
    let length = 0
    let unique = 0
    for (const token of tokenize(content)) {
      length += 1
      if (terms[token] === undefined) {
        // A counter, not `Object.keys(terms).length`: that allocated an array
        // for every single token of the file.
        if (unique >= MAX_TERMS_PER_FILE) continue
        unique += 1
        terms[token] = 0
      }
      terms[token] += 1
    }

    for (const term of Object.keys(terms)) df[term] = (df[term] ?? 0) + 1
    totalLength += length
    files.push({
      path: rel,
      size: info.size,
      mtimeMs: info.mtimeMs,
      symbols: extractSymbols(rel, content),
      terms,
      length
    })
  })

  return {
    version: INDEX_VERSION,
    root,
    builtAt: Date.now(),
    files,
    df,
    averageLength: files.length > 0 ? totalLength / files.length : 0,
    truncated
  }
}

function cachePath(platform: Platform, root: string): string {
  const digest = createHash('sha1').update(root).digest('hex').slice(0, 16)
  return platform.configPath('index', `${digest}.json`)
}

async function readCache(
  platform: Platform,
  root: string,
  maxAgeMs: number
): Promise<ProjectIndex | undefined> {
  const path = cachePath(platform, root)
  if (!existsSync(path)) return undefined
  try {
    const parsed = JSON.parse(await readFile(path, 'utf8')) as ProjectIndex
    if (parsed.version !== INDEX_VERSION || parsed.root !== root) return undefined
    if (Date.now() - parsed.builtAt > maxAgeMs) return undefined
    return parsed
  } catch {
    return undefined
  }
}

/**
 * The index of this project, from the cache when it is fresh.
 *
 * The cache is keyed by the project path, so two open projects never share an
 * index. A write through the tools invalidates it: a search right after an edit
 * must see the file as it is now, not as it was when the index was built.
 */
export async function loadIndex(
  platform: Platform,
  root: string,
  options: { rebuild?: boolean; maxAgeMs?: number } = {}
): Promise<ProjectIndex> {
  if (!options.rebuild) {
    const cached = await readCache(platform, root, options.maxAgeMs ?? INDEX_TTL_MS)
    if (cached) return cached
  }

  const built = await buildIndex(root)
  await mkdir(platform.configPath('index'), { recursive: true }).catch(() => undefined)
  await writeFile(cachePath(platform, root), JSON.stringify(built), 'utf8').catch(() => undefined)
  return built
}

/** Drops the cached index: the next search rebuilds it. */
export async function invalidateIndex(platform: Platform, root: string): Promise<void> {
  await rm(cachePath(platform, root), { force: true }).catch(() => undefined)
}

/* -------------------------------- search -------------------------------- */

export interface SearchHit {
  path: string
  line: number
  snippet: string
  score: number
  /** Definitions in that file whose name matches the query. */
  symbols: string[]
}

const BM25_K1 = 1.2
const BM25_B = 0.75

/**
 * Test files repeat the vocabulary of the code they test.
 *
 * Left with the same weight, a question about the session store ranked
 * `sessions.test.ts` above `sessions.ts` — the test names the word twenty times
 * — and the model then read the wrong file. They stay searchable, they just do
 * not outrank the implementation.
 */
const TEST_PATH = /(^|\/)(tests?|__tests__|__mocks__|fixtures|mocks?)\//i
const TEST_FILE = /(?:^|[.-])(test|spec)\.(?:[cm]?[jt]sx?|py|rb|go|rs|java|kt|cs|php|swift)$/i

function pathWeight(path: string): number {
  return TEST_PATH.test(path) || TEST_FILE.test(path.split('/').pop() ?? path) ? 0.45 : 1
}

function idf(index: ProjectIndex, term: string): number {
  const df = index.df[term] ?? 0
  const total = index.files.length
  return Math.log(1 + (total - df + 0.5) / (df + 0.5))
}

/**
 * Ranks files against a free-text query: BM25 over identifier terms, plus a
 * boost when the term is in the path or in a declared name. A query typed the
 * way the user asked ("dove salvo la sessione") therefore points at
 * `sessions.ts › saveSession`, which is what `grep` cannot do.
 */
export function rankFiles(index: ProjectIndex, query: string, limit: number): { file: IndexedFile; score: number; terms: string[] }[] {
  const queryTerms = [...new Set(tokenize(query))]
  if (queryTerms.length === 0) return []

  const scored: { file: IndexedFile; score: number; terms: string[] }[] = []
  for (const file of index.files) {
    const pathTerms = new Set(tokenize(file.path))
    const nameTerms = new Set(
      file.symbols.flatMap((symbol) => splitIdentifier(symbol.name).map(stem))
    )
    let score = 0
    const matched: string[] = []

    for (const term of queryTerms) {
      const tf = file.terms[term] ?? 0
      if (tf === 0 && !pathTerms.has(term) && !nameTerms.has(term)) continue
      matched.push(term)
      const weight = idf(index, term)
      if (tf > 0) {
        const norm = 1 - BM25_B + BM25_B * (file.length / (index.averageLength || 1))
        score += weight * ((tf * (BM25_K1 + 1)) / (tf + BM25_K1 * norm))
      }
      // A file called `sessions.ts` is about sessions even if the word is rare
      // in its body; a declared `saveSession` is the answer more often than a
      // comment that mentions it.
      // A declared `saveSession` is the answer more often than a paragraph that
      // mentions sessions, and a file called `sessions.ts` is about sessions
      // even when the word is rare in its body.
      if (nameTerms.has(term)) score += weight * 2.2
      if (pathTerms.has(term)) score += weight * 1.8
    }

    if (matched.length > 0 && score > 0) scored.push({ file, score: score * pathWeight(file.path), terms: matched })
  }

  return scored.sort((a, b) => b.score - a.score).slice(0, Math.max(1, limit))
}

function lineWithTerms(lines: string[], terms: string[], fallback: number): { line: number; text: string } {
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] ?? ''
    const lower = line.toLowerCase()
    if (terms.some((term) => lower.includes(term))) return { line: index + 1, text: line }
  }
  const text = lines[fallback - 1] ?? lines.find((line) => line.trim()) ?? ''
  return { line: fallback, text }
}

export async function searchIndex(
  index: ProjectIndex,
  query: string,
  limit: number
): Promise<SearchHit[]> {
  const ranked = rankFiles(index, query, limit)
  const hits: SearchHit[] = []

  for (const entry of ranked) {
    const content = await readFile(join(index.root, entry.file.path), 'utf8').catch(() => '')
    const lines = content ? content.split('\n') : []
    const symbols = entry.file.symbols
      .filter((symbol) =>
        splitIdentifier(symbol.name).map(stem).some((part) => entry.terms.includes(part))
      )
      .slice(0, 4)
      .map((symbol) => `${symbol.name} (${symbol.kind}, riga ${symbol.line})`)
    const found = lines.length > 0 ? lineWithTerms(lines, entry.terms, 1) : { line: 1, text: '' }
    hits.push({
      path: entry.file.path,
      line: found.line,
      snippet: found.text.trim().slice(0, 200),
      score: Math.round(entry.score * 100) / 100,
      symbols
    })
  }

  return hits
}

/* -------------------------------- outline ------------------------------- */

/** Symbols a file declares, or undefined when the file is not in the index. */
export function outlineOf(index: ProjectIndex, path: string): IndexedFile | undefined {
  const wanted = path.replace(/\\/g, '/').replace(/^\.\//, '')
  return (
    index.files.find((file) => file.path === wanted) ??
    index.files.find((file) => file.path.endsWith(`/${wanted}`))
  )
}

/** The project's definitions, file by file, capped for the transcript. */
export function projectOutline(index: ProjectIndex, limit: number): string[] {
  const lines: string[] = []
  for (const file of [...index.files].sort((a, b) => a.path.localeCompare(b.path))) {
    for (const symbol of file.symbols) {
      if (lines.length >= limit) return lines
      lines.push(`${file.path}:${symbol.line} ${symbol.name} (${symbol.kind})`)
    }
  }
  return lines
}

export function indexSummary(index: ProjectIndex): string {
  const symbols = index.files.reduce((total, file) => total + file.symbols.length, 0)
  return tr("{0} file indicizzati, {1} simboli{2}", [index.files.length, symbols, index.truncated ? ' (indice troncato: progetto oltre il limite di file)' : ''])
}
