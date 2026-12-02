import { execFile } from 'node:child_process'
import { accessSync, constants, readdirSync, statSync, type Dirent } from 'node:fs'
import { readdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, delimiter, extname, isAbsolute, join } from 'node:path'
import { promisify } from 'node:util'

const run = promisify(execFile)

/* ------------------------------ binaries -------------------------------- */

const WINDOWS_EXTENSIONS = ['.exe', '.cmd', '.bat', '.com']

function executableExtensions(): string[] {
  if (process.platform !== 'win32') return ['']
  const fromEnv = (process.env.PATHEXT ?? '')
    .split(';')
    .map((entry) => entry.trim().toLowerCase())
    .filter(Boolean)
  return fromEnv.length > 0 ? fromEnv : WINDOWS_EXTENSIONS
}

function isExecutable(path: string): boolean {
  try {
    if (!statSync(path).isFile()) return false
    if (process.platform !== 'win32') accessSync(path, constants.X_OK)
    return true
  } catch {
    return false
  }
}

/**
 * Candidate files for one command, most likely executable first.
 *
 * On Windows npm and pnpm install a CLI twice: a `.cmd` shim that `spawn` can
 * run through its JavaScript entry, and an extensionless POSIX shell script.
 * PATH often resolves the extensionless one, and Node's `spawn` cannot execute
 * it (`ENOENT`), so a working CLI looks missing and its model list stays empty.
 * The PATHEXT siblings therefore come first; the bare path stays as the last
 * resort for a real extensionless executable.
 */
export function candidatePathsFor(base: string, extensions: string[]): string[] {
  if (extensions.length === 1 && extensions[0] === '') return [base]
  // On Windows the extension may already be there (`tool.cmd`).
  if (extensions.some((extension) => base.toLowerCase().endsWith(extension))) return [base]
  return [...extensions.map((extension) => `${base}${extension}`), base]
}

function candidatePaths(base: string): string[] {
  return candidatePathsFor(base, executableExtensions())
}

function searchDirectories(home: string): string[] {
  const directories = new Set<string>(
    (process.env.PATH ?? '').split(delimiter).filter(Boolean)
  )

  // Finder/Explorer launches do not inherit the shell PATH. These are generic
  // tool-manager locations, not product presets: whatever the user installed
  // there is found by name like anything else.
  const fixed = [
    join(home, '.local', 'bin'),
    join(home, '.local', 'share', 'pnpm'),
    join(home, '.bun', 'bin'),
    join(home, '.cargo', 'bin'),
    join(home, '.deno', 'bin'),
    join(home, '.volta', 'bin'),
    join(home, '.asdf', 'shims'),
    join(home, 'Library', 'pnpm'),
    join(home, '.npm-global', 'bin'),
    '/opt/homebrew/bin',
    '/usr/local/bin',
    '/usr/bin',
    '/bin'
  ]
  for (const directory of fixed) directories.add(directory)

  for (const variable of ['PNPM_HOME', 'VOLTA_HOME', 'CARGO_HOME', 'DENO_INSTALL', 'NVM_BIN']) {
    const value = process.env[variable]
    if (!value) continue
    directories.add(variable === 'NVM_BIN' ? value : join(value, 'bin'))
  }

  if (process.platform === 'win32') {
    const appData = process.env.APPDATA
    const localAppData = process.env.LOCALAPPDATA
    if (appData) directories.add(join(appData, 'npm'))
    if (localAppData) directories.add(join(localAppData, 'Programs'))
  }

  // nvm keeps one bin directory per Node version; the shell PATH only points
  // at the active one, and the app usually starts with a different PATH.
  try {
    const versions = readdirSync(join(home, '.nvm', 'versions', 'node'), {
      withFileTypes: true
    })
    for (const version of versions) {
      if (version.isDirectory()) {
        directories.add(join(home, '.nvm', 'versions', 'node', version.name, 'bin'))
      }
    }
  } catch {
    // No nvm: nothing to add.
  }

  return [...directories]
}

/**
 * Resolves a command the way a shell would: an absolute path is used as is, a
 * relative one is resolved against the workspace, and a bare name is searched
 * in PATH plus the usual per-user install directories.
 */
export function findBinary(
  command: string,
  home = homedir(),
  workspace?: string
): string | undefined {
  const cleaned = command.trim()
  if (!cleaned) return undefined

  const absolute = cleaned.startsWith('~/')
    ? join(home, cleaned.slice(2))
    : isAbsolute(cleaned)
      ? cleaned
      : undefined

  if (absolute) {
    return candidatePaths(absolute).find(isExecutable)
  }

  if (cleaned.includes('/') || cleaned.includes('\\')) {
    const base = workspace ? join(workspace, cleaned) : cleaned
    return candidatePaths(base).find(isExecutable)
  }

  for (const directory of searchDirectories(home)) {
    for (const candidate of candidatePaths(join(directory, cleaned))) {
      if (isExecutable(candidate)) return candidate
    }
  }

  // Last resort: many installers keep the binary in `<home>/<tool>/bin` and add
  // that directory to the user's shell profile only. The app is usually started
  // from Finder/Explorer, so it never sees that PATH. The pattern is generic:
  // no product name is involved, and the scan happens only when the command was
  // not found anywhere else.
  for (const directory of nestedBinDirectories(home)) {
    for (const candidate of candidatePaths(join(directory, cleaned))) {
      if (isExecutable(candidate)) return candidate
    }
  }

  return undefined
}

const SAFE_COMMAND = /^[A-Za-z0-9._+@/\\:-]+$/

/** The shell the user actually logs in with, when this platform has one. */
function loginShell(): string {
  if (process.platform === 'win32') return ''
  const fromEnv = process.env.SHELL
  if (fromEnv && isAbsolute(fromEnv)) return fromEnv
  return process.platform === 'darwin' ? '/bin/zsh' : '/bin/bash'
}

/**
 * Resolves a command through the user's own shell.
 *
 * An app launched from Finder/Explorer inherits a minimal PATH, while the CLI
 * was installed by a line in `.zshrc`/`.bashrc`. `findBinary` covers the common
 * install directories; this covers everything else, using the shell the user
 * configured. The command is whitelisted before it reaches the shell, so the
 * prompt can never become a command line.
 */
export async function resolveBinaryViaShell(
  command: string,
  options: { home?: string; timeoutMs?: number } = {}
): Promise<string | undefined> {
  const cleaned = command.trim()
  if (!cleaned || !SAFE_COMMAND.test(cleaned)) return undefined
  const shell = loginShell()
  if (!shell) return undefined

  // `-l` loads the login profile; `-i` also loads the interactive rc, where
  // most installers append their PATH. Two attempts, each bounded.
  for (const flags of [['-lc'], ['-ilc']]) {
    const found = await new Promise<string | undefined>((resolve) => {
      execFile(
        shell,
        [...flags, `command -v ${cleaned}`],
        {
          timeout: options.timeoutMs ?? 5_000,
          killSignal: 'SIGKILL',
          windowsHide: true,
          maxBuffer: 64 * 1024,
          env: { ...process.env, ...(options.home ? { HOME: options.home } : {}) }
        },
        (_error, stdout) => {
          const line = String(stdout ?? '')
            .split('\n')
            .map((entry) => entry.trim())
            .find(Boolean)
          resolve(line && isAbsolute(line) && isExecutable(line) ? line : undefined)
        }
      )
    })
    if (found) return found
  }

  return undefined
}

/** `<home>/<name>/bin` for every folder directly under the home directory. */
function nestedBinDirectories(home: string): string[] {
  const directories: string[] = []
  try {
    for (const entry of readdirSync(home, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue
      const bin = join(home, entry.name, 'bin')
      try {
        if (statSync(bin).isDirectory()) directories.push(bin)
      } catch {
        // No bin folder: the usual case.
      }
    }
  } catch {
    // An unreadable home directory is not worth failing a lookup over.
  }
  return directories
}

/* ------------------------------- search --------------------------------- */

export interface BinaryMatch {
  /** Command name without the Windows extension. */
  name: string
  path: string
  /** `--version` first line, when the binary answered quickly. */
  version?: string
}

function displayName(name: string): string {
  if (process.platform !== 'win32') return name
  const extension = extname(name).toLowerCase()
  return executableExtensions().includes(extension) ? name.slice(0, -extension.length) : name
}

function hasRunnableExtension(name: string): boolean {
  if (process.platform !== 'win32') return true
  return executableExtensions().includes(extname(name).toLowerCase())
}

async function versionOf(path: string): Promise<string | undefined> {
  try {
    const { stdout } = await run(path, ['--version'], {
      timeout: 1_500,
      windowsHide: true,
      maxBuffer: 128 * 1024
    })
    return stdout.split('\n')[0]?.trim() || undefined
  } catch {
    // A CLI that cannot answer --version is still usable.
    return undefined
  }
}

/**
 * Finds commands by name while the user types.
 *
 * Exact names go through `findBinary` (fast, respects PATH order). A partial
 * query scans the same directories and returns the first match per command
 * name, capped: this is a picker, not a package manager. Versions are fetched
 * for the first few matches only, with a short timeout, so a slow binary never
 * blocks the panel.
 */
export async function searchBinaries(
  query: string,
  home = homedir(),
  workspace?: string
): Promise<BinaryMatch[]> {
  const cleaned = query.trim()
  if (!cleaned) return []

  const exact = findBinary(cleaned, home, workspace)
  if (exact) {
    const version = await versionOf(exact)
    return [
      {
        name: displayName(basename(exact)),
        path: exact,
        ...(version ? { version } : {})
      }
    ]
  }

  // Before scanning for partial names: the command may be installed on a PATH
  // that only the user's shell knows about.
  if (cleaned.length >= 3 && !cleaned.includes('/') && !cleaned.includes('\\')) {
    const viaShell = await resolveBinaryViaShell(cleaned, { home, timeoutMs: 800 })
    if (viaShell) {
      const version = await versionOf(viaShell)
      return [
        {
          name: displayName(basename(viaShell)),
          path: viaShell,
          ...(version ? { version } : {})
        }
      ]
    }
  }

  // One character would list half the machine; wait for a real query.
  if (cleaned.length < 2) return []

  const lower = cleaned.toLowerCase()
  const seen = new Set<string>()
  const matches: BinaryMatch[] = []

  for (const directory of searchDirectories(home)) {
    let entries: Dirent[]
    try {
      entries = await readdir(directory, { withFileTypes: true })
    } catch {
      continue
    }

    for (const entry of entries) {
      if (!entry.isFile() && !entry.isSymbolicLink()) continue
      if (!entry.name.toLowerCase().includes(lower)) continue
      if (!hasRunnableExtension(entry.name)) continue

      const name = displayName(entry.name)
      const key = process.platform === 'win32' ? name.toLowerCase() : name
      if (seen.has(key)) continue

      const path = join(directory, entry.name)
      if (!isExecutable(path)) continue

      seen.add(key)
      matches.push({ name, path })
      if (matches.length >= 40) break
    }
    if (matches.length >= 40) break
  }

  const score = (match: BinaryMatch): number => {
    const name = match.name.toLowerCase()
    if (name === lower) return 0
    if (name.startsWith(lower)) return 1
    return 2
  }
  matches.sort((a, b) => score(a) - score(b) || a.name.localeCompare(b.name))

  const top = matches.slice(0, 40)
  const versions = await Promise.all(top.slice(0, 6).map((match) => versionOf(match.path)))
  return top.map((match, index) => {
    const version = versions[index]
    return version ? { ...match, version } : match
  })
}
