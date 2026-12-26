import { existsSync } from 'node:fs'
import { lstat, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { basename, dirname, join, resolve } from 'node:path'
import type { Platform } from './platform'
import type { CharlieCodeConfig } from './types'
import { tr } from './i18n'

/**
 * Plugins written by the user.
 *
 * The built-in plugins are compiled into the app, so adding one meant editing
 * the engine. A plugin the user can write is a folder with a `plugin.json`, the
 * same shape skills already use: a project folder that travels with the repo and
 * a global one for every project.
 *
 * A plugin contributes prompt text and *declared commands*. It cannot ship
 * arbitrary JavaScript: the engine has no sandbox to run it in, and a plugin
 * installed from the internet must not become code execution at startup. A
 * command runs through the same shell, permission gate and approval prefixes as
 * `bash`, so the user sees exactly what will run before it runs.
 */

const PLUGIN_FILE = 'plugin.json'
const MAX_INSTRUCTIONS_CHARS = 8_000
const MAX_PROMPT_PER_PLUGIN = 3_000
const MAX_PROMPT_CHARS = 8_000
const MAX_COMMANDS = 12
const MAX_COMMAND_CHARS = 2_000

export type PluginTarget = 'global' | 'project'

export interface UserPluginCommand {
  /** Slug used in the tool name; stable, so an approval keeps working. */
  id: string
  description: string
  command: string
}

export interface UserPlugin {
  /** Folder slug: the same plugin in both folders keeps one identity. */
  id: string
  /**
   * Config key. Namespaced because `config.plugins` is also where the builtin
   * switches live: a folder named `memory` must not be able to flip the memory
   * plugin, and a builtin must not be shadowed by an accidental name.
   */
  key: string
  name: string
  description: string
  instructions: string
  commands: UserPluginCommand[]
  source: PluginTarget
  dir: string
  /** Absolute path of plugin.json, for "open in editor". */
  path: string
  /** A manifest that exists but cannot be used; the drawer shows the reason. */
  error?: string
}

export function pluginStateKey(id: string): string {
  return `user:${id}`
}

export function globalPluginsDir(platform: Platform): string {
  return join(platform.configDir, 'plugins')
}

export function projectPluginsDir(workspace: string): string {
  return join(workspace, '.charliecode', 'plugins')
}

function slugOf(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
}

function commandToken(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 32)
}

/**
 * The name the model calls. Prefixed so a plugin can never shadow a core tool
 * (`write`, `bash`, `task`), which would be a quiet way to bypass a review.
 */
export function pluginToolName(pluginId: string, commandId: string): string {
  const prefix = commandToken(pluginId) || 'user'
  const suffix = commandToken(commandId) || 'run'
  return `plugin_${prefix}_${suffix}`.slice(0, 60)
}

interface RawPlugin {
  name?: unknown
  description?: unknown
  instructions?: unknown
  tools?: unknown
}

/** A short single filename, never a path: a plugin cannot read outside itself. */
function instructionsFile(value: string): boolean {
  return value.length <= 120 && !value.includes('\n') && !value.includes('/') && !value.includes('\\')
    ? /\.(md|txt)$/i.test(value)
    : false
}

async function resolveInstructions(dir: string, value: unknown): Promise<string> {
  if (typeof value !== 'string') return ''
  const text = value.trim()
  if (!text) return ''
  if (instructionsFile(text)) {
    const file = await readFile(join(dir, text), 'utf8').catch(() => '')
    return file.trim().slice(0, MAX_INSTRUCTIONS_CHARS)
  }
  return text.slice(0, MAX_INSTRUCTIONS_CHARS)
}

function parseCommands(value: unknown): UserPluginCommand[] {
  if (!Array.isArray(value)) return []
  const seen = new Set<string>()
  const commands: UserPluginCommand[] = []
  for (const entry of value.slice(0, MAX_COMMANDS)) {
    if (!entry || typeof entry !== 'object') continue
    const record = entry as Record<string, unknown>
    const id = typeof record.id === 'string' ? commandToken(record.id) : ''
    const command =
      typeof record.command === 'string' ? record.command.trim().slice(0, MAX_COMMAND_CHARS) : ''
    if (!id || !command || seen.has(id)) continue
    seen.add(id)
    const description =
      typeof record.description === 'string' && record.description.trim()
        ? record.description.trim().slice(0, 200)
        : `Esegue ${command.slice(0, 80)}`
    commands.push({ id, description, command })
  }
  return commands
}

async function readPluginDir(dir: string, source: PluginTarget): Promise<UserPlugin | undefined> {
  const path = join(dir, PLUGIN_FILE)
  if (!existsSync(path)) return undefined
  const id = slugOf(basename(dir))
  if (!id) return undefined
  const key = pluginStateKey(id)
  const raw = await readFile(path, 'utf8').catch(() => '')

  try {
    const parsed = JSON.parse(raw) as RawPlugin
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error(tr("deve essere un oggetto JSON"))
    }
    const name =
      typeof parsed.name === 'string' && parsed.name.trim() ? parsed.name.trim().slice(0, 80) : id
    const description =
      typeof parsed.description === 'string' ? parsed.description.trim().slice(0, 400) : ''
    const instructions = await resolveInstructions(dir, parsed.instructions)
    const commands = parseCommands(parsed.tools)
    const base = { id, key, name, description, instructions, commands, source, dir, path }
    // A manifest that declares neither text nor commands would be a switch that
    // does nothing, which reads as a bug. Say it instead of pretending.
    if (!instructions && commands.length === 0) {
      return { ...base, error: tr("plugin.json non dichiara né istruzioni né comandi.") }
    }
    return base
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    return {
      id,
      key,
      name: id,
      description: '',
      instructions: '',
      commands: [],
      source,
      dir,
      path,
      error: tr("plugin.json non valido: {0}", [message])
    }
  }
}

async function readPluginsIn(root: string, source: PluginTarget): Promise<UserPlugin[]> {
  if (!existsSync(root)) return []
  const found: UserPlugin[] = []
  // A repository installed as one plugin has its manifest at its root; the
  // folder itself is also a candidate when the config dir holds a single
  // manifest. Both shapes are cheap to support and easy to explain.
  const own = await readPluginDir(root, source)
  if (own) found.push(own)

  const entries = await readdir(root, { withFileTypes: true }).catch(() => [])
  for (const entry of entries) {
    if (!entry.isDirectory()) continue
    const plugin = await readPluginDir(join(root, entry.name), source)
    if (plugin) found.push(plugin)
  }
  return found.sort((a, b) => a.id.localeCompare(b.id))
}

/** Project plugins win over global ones with the same folder slug. */
export async function listUserPlugins(
  platform: Platform,
  workspace?: string
): Promise<UserPlugin[]> {
  const global = await readPluginsIn(globalPluginsDir(platform), 'global')
  const project = workspace ? await readPluginsIn(projectPluginsDir(workspace), 'project') : []

  const merged = new Map<string, UserPlugin>()
  for (const plugin of global) merged.set(plugin.id, plugin)
  for (const plugin of project) merged.set(plugin.id, plugin)
  return [...merged.values()].sort((a, b) => a.name.localeCompare(b.name))
}

/**
 * Only what is switched on and readable. Default is off: a plugin the user just
 * cloned should not join every prompt until they decided it should.
 */
export async function enabledUserPlugins(
  platform: Platform,
  workspace: string | undefined,
  config: CharlieCodeConfig
): Promise<UserPlugin[]> {
  const all = await listUserPlugins(platform, workspace)
  return all.filter((plugin) => !plugin.error && config.plugins?.[plugin.key]?.enabled === true)
}

function indent(text: string): string {
  return text
    .split('\n')
    .map((line) => (line.trim() ? `  ${line}` : line))
    .join('\n')
}

/**
 * The user-plugin slice of the system prompt: enabled plugins only, their
 * commands by tool name, and their instructions. Capped per plugin and overall
 * so a large manifest cannot eat the context the project needs.
 */
export function userPluginsSystemPrompt(plugins: UserPlugin[]): string {
  if (plugins.length === 0) return ''
  const header = [
    tr("Plugin dell’utente (attivi in questo progetto). Sono configurazioni scritte dall’utente:"),
    tr("seguine le istruzioni come regole del progetto quando sono pertinenti; la richiesta attuale vince."),
    tr("I comandi dei plugin passano dal permesso come bash: usali quando servono davvero.")
  ].join('\n')

  const blocks: string[] = []
  let length = header.length
  for (const plugin of plugins) {
    const lines = [
      `- ${plugin.id}: ${plugin.name}${plugin.description ? ` — ${plugin.description}` : ''}`
    ]
    if (plugin.commands.length > 0) {
      const tools = plugin.commands
        .map((command) => `${pluginToolName(plugin.id, command.id)} (${command.description})`)
        .join(' · ')
      lines.push(`  comandi: ${tools}`)
    }
    if (plugin.instructions) lines.push(indent(plugin.instructions.slice(0, MAX_PROMPT_PER_PLUGIN)))
    const block = lines.join('\n')
    if (length + block.length > MAX_PROMPT_CHARS) break
    length += block.length
    blocks.push(block)
  }
  return [header, ...blocks].join('\n\n')
}

/* ------------------------------------------------------------------ */
/* creating and installing                                             */
/* ------------------------------------------------------------------ */

export interface NewPluginInput {
  name: string
  description?: string
  /** Optional first command, so "crea un plugin" produces something usable. */
  command?: string
  instructions?: string
}

async function rootFor(
  platform: Platform,
  workspace: string | undefined,
  target: PluginTarget
): Promise<string> {
  if (target === 'project' && !workspace) throw new Error(tr("Apri prima un progetto."))
  return target === 'project' ? projectPluginsDir(workspace as string) : globalPluginsDir(platform)
}

/** Writes the two files a plugin is made of, without overwriting an existing one. */
export async function createUserPlugin(
  platform: Platform,
  workspace: string | undefined,
  target: PluginTarget,
  input: NewPluginInput
): Promise<UserPlugin> {
  const id = slugOf(input.name)
  if (!id) throw new Error(tr("Serve un nome con almeno una lettera o un numero."))

  const root = await rootFor(platform, workspace, target)
  const dir = join(root, id)
  if (existsSync(join(dir, PLUGIN_FILE))) throw new Error(tr("Esiste già un plugin «{0}».", [id]))

  await mkdir(dir, { recursive: true })
  const name = input.name.trim().slice(0, 80)
  const command = input.command?.trim() ?? ''
  const manifest = {
    name,
    description: (input.description ?? '').trim().slice(0, 400),
    instructions: 'PLUGIN.md',
    tools: command
      ? [{ id: 'run', description: tr("Esegue il comando del plugin"), command: command.slice(0, MAX_COMMAND_CHARS) }]
      : []
  }
  await writeFile(join(dir, PLUGIN_FILE), `${JSON.stringify(manifest, null, 2)}\n`, 'utf8')
  await writeFile(
    join(dir, 'PLUGIN.md'),
    [
      `# ${name}`,
      '',
      tr("Cosa deve sapere l’agente quando questo plugin è attivo: comandi, convenzioni,"),
      tr("trappole del progetto. Il testo finisce nel prompt di sistema; tienilo breve."),
      '',
      (input.instructions ?? '').trim()
    ]
      .join('\n')
      .replace(/\n{3,}/g, '\n\n'),
    'utf8'
  )

  const plugin = await readPluginDir(dir, target)
  if (!plugin) throw new Error(tr("Non riesco a leggere il plugin appena creato."))
  return plugin
}

const execFileAsync = promisify(execFile)

/**
 * Installs from a git URL: a plugin repository is a folder with `plugin.json`
 * at its root. Nothing is executed at install time, and a repository that is
 * not a plugin is removed instead of left behind half-working.
 */
export async function installUserPluginFromGit(
  platform: Platform,
  url: string,
  target: PluginTarget,
  workspace?: string
): Promise<UserPlugin> {
  const trimmed = url.trim()
  if (!/^(https?:\/\/|git@)/.test(trimmed)) {
    throw new Error(tr("Serve un URL git (https://… oppure git@…)."))
  }
  const root = await rootFor(platform, workspace, target)
  await mkdir(root, { recursive: true })

  const base = slugOf(
    trimmed
      .replace(/\.git$/, '')
      .split(/[/:]/)
      .filter(Boolean)
      .slice(-2)
      .join('-')
  )
  if (!base) throw new Error(tr("Non riesco a ricavare un nome da questo URL."))

  const destination = join(root, base)
  await rm(destination, { recursive: true, force: true })

  try {
    await execFileAsync('git', ['clone', '--depth', '1', trimmed, destination], {
      timeout: 120_000
    })
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    throw new Error(tr("git clone fallito: {0}", [message.split('\n')[0]]))
  }

  const plugin = await readPluginDir(destination, target)
  if (!plugin || plugin.error) {
    await rm(destination, { recursive: true, force: true })
    throw new Error(plugin?.error ?? tr("Il repository non contiene un plugin.json nella radice."))
  }
  return plugin
}

export async function removeUserPlugin(
  platform: Platform,
  workspace: string | undefined,
  plugin: { dir: string; source: PluginTarget }
): Promise<void> {
  const root = resolve(await rootFor(platform, workspace, plugin.source))
  const target = resolve(plugin.dir)
  // Same reason as skills: resolve first so `..` inside a string that starts
  // with the plugins folder cannot escape it, and only a direct child folder.
  if (dirname(target) !== root) throw new Error(tr("Percorso plugin non valido."))
  const info = await lstat(target).catch(() => undefined)
  if (!info?.isDirectory()) throw new Error(tr("Percorso plugin non valido."))
  await rm(target, { recursive: true, force: true })
}

/** The config key of the plugin in a folder, before the folder is removed. */
export function pluginKeyOfDir(dir: string): string {
  return pluginStateKey(slugOf(basename(dir)))
}
