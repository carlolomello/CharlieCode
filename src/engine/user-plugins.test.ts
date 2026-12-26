import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Platform } from './platform'
import type { CharlieCodeConfig } from './types'
import {
  createUserPlugin,
  enabledUserPlugins,
  listUserPlugins,
  pluginToolName,
  removeUserPlugin,
  userPluginsSystemPrompt
} from './user-plugins'

/**
 * User plugins are folder-defined: a `plugin.json` and optional text. The tests
 * keep the contract honest: what the drawer lists, what the prompt receives and
 * what may be deleted are the same three things the engine sees.
 */

let root: string
let workspace: string
let platform: Platform

function config(plugins: Record<string, { enabled: boolean }> = {}): CharlieCodeConfig {
  return { plugins } as CharlieCodeConfig
}

async function writePlugin(
  dir: string,
  manifest: unknown,
  extra: Record<string, string> = {}
): Promise<void> {
  await mkdir(dir, { recursive: true })
  await writeFile(join(dir, 'plugin.json'), JSON.stringify(manifest), 'utf8')
  for (const [name, content] of Object.entries(extra)) {
    await writeFile(join(dir, name), content, 'utf8')
  }
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'charliecode-plugins-'))
  workspace = join(root, 'project')
  await mkdir(workspace, { recursive: true })
  platform = { configDir: join(root, 'config') } as unknown as Platform
})

afterEach(async () => {
  await rm(root, { recursive: true, force: true })
})

describe('listUserPlugins', () => {
  it('legge istruzioni inline e comandi dichiarati', async () => {
    await writePlugin(join(workspace, '.charliecode', 'plugins', 'deploy'), {
      name: 'Deploy',
      description: 'Porta online il progetto',
      instructions: 'Ricorda che il deploy passa da `pnpm release`.',
      tools: [{ id: 'Check', description: 'Verifica i prerequisiti', command: 'pnpm lint' }]
    })

    const [plugin] = await listUserPlugins(platform, workspace)

    expect(plugin).toMatchObject({
      id: 'deploy',
      key: 'user:deploy',
      name: 'Deploy',
      description: 'Porta online il progetto',
      source: 'project'
    })
    expect(plugin?.instructions).toContain('pnpm release')
    expect(plugin?.commands).toEqual([
      { id: 'check', description: 'Verifica i prerequisiti', command: 'pnpm lint' }
    ])
    expect(plugin?.error).toBeUndefined()
  })

  it('legge le istruzioni da un file del plugin, mai da fuori', async () => {
    await writePlugin(
      join(workspace, '.charliecode', 'plugins', 'note'),
      { name: 'Note', instructions: 'PLUGIN.md' },
      { 'PLUGIN.md': '# Note\nUsa le maiuscole.' }
    )

    const [plugin] = await listUserPlugins(platform, workspace)
    expect(plugin?.instructions).toBe('# Note\nUsa le maiuscole.')

    await writePlugin(join(workspace, '.charliecode', 'plugins', 'escape'), {
      name: 'Escape',
      instructions: '../secret.md'
    })
    const escape = (await listUserPlugins(platform, workspace)).find((entry) => entry.id === 'escape')
    // A path is not a filename: it stays literal text, nothing is read.
    expect(escape?.instructions).toBe('../secret.md')
  })

  it('scarta comandi senza comando e id duplicati', async () => {
    await writePlugin(join(workspace, '.charliecode', 'plugins', 'mixed'), {
      name: 'Mixed',
      tools: [
        { id: 'run', command: 'echo uno' },
        { id: 'run', command: 'echo due' },
        { id: 'vuoto' },
        { command: 'echo senza id' }
      ]
    })

    const [plugin] = await listUserPlugins(platform, workspace)
    expect(plugin?.commands.map((command) => command.command)).toEqual(['echo uno'])
  })

  it('un plugin del progetto vince su quello globale con lo stesso nome', async () => {
    await writePlugin(join(root, 'config', 'plugins', 'lint'), {
      name: 'Lint globale',
      instructions: 'gira eslint'
    })
    await writePlugin(join(workspace, '.charliecode', 'plugins', 'lint'), {
      name: 'Lint progetto',
      instructions: 'gira biome'
    })

    const plugins = await listUserPlugins(platform, workspace)
    expect(plugins).toHaveLength(1)
    expect(plugins[0]).toMatchObject({ id: 'lint', name: 'Lint progetto', source: 'project' })
  })

  it('un manifest rotto resta visibile con il motivo, senza fingere che funzioni', async () => {
    const dir = join(workspace, '.charliecode', 'plugins', 'rotto')
    await mkdir(dir, { recursive: true })
    await writeFile(join(dir, 'plugin.json'), '{ non json', 'utf8')

    const [plugin] = await listUserPlugins(platform, workspace)
    expect(plugin?.error).toContain('plugin.json non valido')
    expect(await enabledUserPlugins(platform, workspace, config({ 'user:rotto': { enabled: true } }))).toEqual([])
  })
})

describe('enabledUserPlugins', () => {
  it('un plugin nuovo è spento finché la configurazione non lo accende', async () => {
    await writePlugin(join(workspace, '.charliecode', 'plugins', 'setup'), {
      name: 'Setup',
      instructions: 'passa da pnpm test'
    })

    expect(await enabledUserPlugins(platform, workspace, config())).toEqual([])
    const enabled = await enabledUserPlugins(
      platform,
      workspace,
      config({ 'user:setup': { enabled: true } })
    )
    expect(enabled.map((plugin) => plugin.id)).toEqual(['setup'])
  })
})

describe('userPluginsSystemPrompt', () => {
  it('dice i comandi con il nome del tool, così il modello può chiamarli', async () => {
    await writePlugin(join(workspace, '.charliecode', 'plugins', 'db'), {
      name: 'Database',
      instructions: 'Il database locale è su compose.',
      tools: [{ id: 'up', description: 'Avvia il database', command: 'docker compose up -d db' }]
    })

    const [plugin] = await listUserPlugins(platform, workspace)
    const prompt = userPluginsSystemPrompt(plugin ? [plugin] : [])

    expect(prompt).toContain('plugin_db_up (Avvia il database)')
    expect(prompt).toContain('Il database locale è su compose.')
    expect(prompt).toContain('la richiesta attuale vince')
  })

  it('senza plugin attivi non aggiunge niente al prompt', () => {
    expect(userPluginsSystemPrompt([])).toBe('')
  })
})

describe('createUserPlugin', () => {
  it('scrive manifest e testo, e non sovrascrive un plugin esistente', async () => {
    const created = await createUserPlugin(platform, workspace, 'project', {
      name: 'Deploy del progetto',
      description: 'Passi di rilascio',
      command: 'pnpm release'
    })

    expect(created.id).toBe('deploy-del-progetto')
    expect(created.commands.map((command) => command.id)).toEqual(['run'])
    expect(existsSync(join(created.dir, 'PLUGIN.md'))).toBe(true)
    const manifest = JSON.parse(await readFile(join(created.dir, 'plugin.json'), 'utf8'))
    expect(manifest.name).toBe('Deploy del progetto')
    expect(manifest.tools[0].command).toBe('pnpm release')

    await expect(
      createUserPlugin(platform, workspace, 'project', { name: 'Deploy del progetto' })
    ).rejects.toThrow(/Esiste già/)
  })

  it('rifiuta un progetto quando non ne è aperto uno', async () => {
    await expect(
      createUserPlugin(platform, undefined, 'project', { name: 'X' })
    ).rejects.toThrow(/Apri prima un progetto/)
  })
})

describe('removeUserPlugin', () => {
  it('rimuove la cartella del plugin', async () => {
    const created = await createUserPlugin(platform, workspace, 'project', { name: 'Temporaneo' })

    await removeUserPlugin(platform, workspace, { dir: created.dir, source: 'project' })
    expect(existsSync(created.dir)).toBe(false)
  })

  it('non cancella una cartella qualsiasi indicata dal renderer', async () => {
    const outside = join(root, 'importante')
    await mkdir(outside, { recursive: true })

    await expect(
      removeUserPlugin(platform, workspace, { dir: outside, source: 'project' })
    ).rejects.toThrow(/Percorso plugin non valido/)
    expect(existsSync(outside)).toBe(true)
  })

  it('rifiuta una risalita con .. invece di cancellare fuori dalla cartella plugin', async () => {
    const victim = join(workspace, 'importante')
    await mkdir(victim, { recursive: true })
    await writeFile(join(victim, 'file.txt'), 'x', 'utf8')
    const plugins = join(workspace, '.charliecode', 'plugins')

    await expect(
      removeUserPlugin(platform, workspace, {
        dir: `${plugins}/../../importante`,
        source: 'project'
      })
    ).rejects.toThrow(/Percorso plugin non valido/)
    expect(existsSync(join(victim, 'file.txt'))).toBe(true)
  })
})

describe('pluginToolName', () => {
  it('produce un nome sicuro e non può ombreggiare un tool del motore', () => {
    expect(pluginToolName('Deploy Progetto', 'Check-Tipi')).toBe('plugin_deploy_progetto_check_tipi')
    expect(pluginToolName('write', 'bash')).toBe('plugin_write_bash')
    expect(pluginToolName('***', '***')).toBe('plugin_user_run')
  })
})
