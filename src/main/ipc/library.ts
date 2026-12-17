import { mkdir } from 'node:fs/promises'
import { ipcMain, shell } from 'electron'
import { suggestSetup } from '../../engine/advisor'
import { loadConfig, saveConfig } from '../../engine/config'
import {
  applyOnboarding,
  inspectProject,
  planOnboarding,
  skipOnboarding
} from '../../engine/onboarding'
import { ensureProjectMemory, resolvePlugins } from '../../engine/plugins'
import {
  createUserPlugin,
  globalPluginsDir,
  installUserPluginFromGit,
  listUserPlugins,
  pluginKeyOfDir,
  pluginToolName,
  projectPluginsDir,
  removeUserPlugin
} from '../../engine/user-plugins'
import {
  globalSkillsDir,
  installSkillFromGit,
  listSkills,
  projectSkillsDir,
  removeSkill
} from '../../engine/skills'
import type { CharlieCodeConfig } from '../../engine/types'
import type {
  OnboardingAnswers,
  OnboardingApplyPayload,
  OnboardingFacts,
  OnboardingResult,
  PluginStatus
} from '../../shared/ipc'
import { assertWorkspace } from '../guards'
import { platform } from '../platform'
import { tr } from '../../engine/i18n'

/**
 * The knowledge side of the app: what an agent is allowed to do without
 * asking, the plugins it may use, the skills it can load and the wizard that
 * writes the first `AGENTS.md`.
 *
 * These handlers only edit config and files the user asked for; none of them
 * talks to a model.
 */
export function registerLibraryIpc(): void {
  /** The list of tools and bash prefixes that never ask the user. */
  ipcMain.handle('charliecode:agents:auto-approve', async () => {
    const { config } = await loadConfig(platform)
    return {
      tools: [...config.agents.autoApprove].sort(),
      commands: [...config.agents.autoApproveCommands].sort()
    }
  })

  ipcMain.handle(
    'charliecode:agents:auto-approve:set',
    async (
      _event,
      payload: { tool?: string; command?: string; remove?: boolean }
    ): Promise<{ tools: string[]; commands: string[] }> => {
      const { config } = await loadConfig(platform)
      const next: CharlieCodeConfig = structuredClone(config)
      const list = payload.command ? next.agents.autoApproveCommands : next.agents.autoApprove
      const entry = (payload.command ?? payload.tool ?? '').trim()

      if (payload.remove) {
        const index = list.indexOf(entry)
        if (index > -1) list.splice(index, 1)
      } else if (entry) {
        if (!list.includes(entry)) list.push(entry)
      }

      await saveConfig(platform, next)
      return {
        tools: [...next.agents.autoApprove].sort(),
        commands: [...next.agents.autoApproveCommands].sort()
      }
    }
  )

  /**
   * Built-in switches first, then the plugins the user wrote. To the drawer they
   * are one list: the difference is only where the plugin comes from.
   */
  const pluginsFor = async (): Promise<PluginStatus[]> => {
    const { config } = await loadConfig(platform)
    const builtin: PluginStatus[] = resolvePlugins(config).map((plugin) => ({
      ...plugin,
      source: 'builtin' as const
    }))
    const user = await listUserPlugins(platform, config.workspace)
    return [
      ...builtin,
      ...user.map((plugin) => ({
        id: plugin.key,
        name: plugin.name,
        tagline: plugin.source === 'project' ? tr("Plugin del progetto") : tr("Plugin globale"),
        description: plugin.description || tr("Nessuna descrizione."),
        tools: plugin.commands.map((command) => pluginToolName(plugin.id, command.id)),
        enabled: config.plugins?.[plugin.key]?.enabled === true,
        source: plugin.source,
        dir: plugin.dir,
        ...(plugin.error ? { error: plugin.error } : {})
      }))
    ]
  }

  const setPluginSwitch = async (key: string): Promise<void> => {
    const { config } = await loadConfig(platform)
    await saveConfig(platform, {
      ...config,
      plugins: { ...(config.plugins ?? {}), [key]: { enabled: true } }
    })
  }

  ipcMain.handle('charliecode:plugins:list', async () => pluginsFor())

  ipcMain.handle('charliecode:plugins:set', async (_event, id: string, enabled: boolean) => {
    const { config } = await loadConfig(platform)
    const next: CharlieCodeConfig = {
      ...config,
      plugins: { ...(config.plugins ?? {}), [id]: { enabled } }
    }
    await saveConfig(platform, next)
    return pluginsFor()
  })

  /** A plugin the user just installed is on: the install was the decision. */
  ipcMain.handle(
    'charliecode:plugins:install',
    async (_event, payload: { url: string; target: 'global' | 'project' }) => {
      const { config } = await loadConfig(platform)
      const plugin = await installUserPluginFromGit(
        platform,
        payload.url,
        payload.target,
        config.workspace
      )
      await setPluginSwitch(plugin.key)
      return pluginsFor()
    }
  )

  ipcMain.handle(
    'charliecode:plugins:create',
    async (
      _event,
      payload: {
        name: string
        description?: string
        command?: string
        target: 'global' | 'project'
      }
    ) => {
      const { config } = await loadConfig(platform)
      const plugin = await createUserPlugin(platform, config.workspace, payload.target, {
        name: payload.name,
        ...(payload.description ? { description: payload.description } : {}),
        ...(payload.command ? { command: payload.command } : {})
      })
      await setPluginSwitch(plugin.key)
      return pluginsFor()
    }
  )

  ipcMain.handle(
    'charliecode:plugins:remove',
    async (_event, payload: { dir: string; source: 'project' | 'global' }) => {
      const { config } = await loadConfig(platform)
      const key = pluginKeyOfDir(payload.dir)
      await removeUserPlugin(platform, config.workspace, payload)
      const plugins = { ...(config.plugins ?? {}) }
      delete plugins[key]
      await saveConfig(platform, { ...config, plugins })
      return pluginsFor()
    }
  )

  ipcMain.handle('charliecode:plugins:open-dir', async (_event, target: 'global' | 'project') => {
    const { config } = await loadConfig(platform)
    if (target === 'project' && !config.workspace) throw new Error(tr("Apri prima un progetto."))
    const dir =
      target === 'project'
        ? projectPluginsDir(config.workspace as string)
        : globalPluginsDir(platform)
    await mkdir(dir, { recursive: true })
    await shell.openPath(dir)
  })

  /** Runs the setup advisor for the open project, outside the agent loop. */
  ipcMain.handle('charliecode:plugins:suggest-setup', async (): Promise<string> => {
    const { config } = await loadConfig(platform)
    if (!config.workspace) throw new Error(tr("Apri prima un progetto."))
    const report = await suggestSetup(config.workspace)
    return report.markdown
  })

  /**
   * Project memory lives in the project (`.charliecode/memory.md`) so it is
   * visible, editable and can be committed with the code.
   */
  ipcMain.handle('charliecode:plugins:open-memory', async (): Promise<string | null> => {
    const { config } = await loadConfig(platform)
    if (!config.workspace) return null
    const path = await ensureProjectMemory(config.workspace)
    await shell.openPath(path)
    return path
  })

  const skillsFor = async (): Promise<{
    workspace?: string
    skills: Awaited<ReturnType<typeof listSkills>>
  }> => {
    const { config } = await loadConfig(platform)
    return { workspace: config.workspace, skills: await listSkills(platform, config.workspace) }
  }

  ipcMain.handle(
    'charliecode:onboarding:facts',
    async (_event, workspace: string): Promise<OnboardingFacts> =>
      inspectProject(platform, await assertWorkspace(workspace))
  )

  ipcMain.handle(
    'charliecode:onboarding:preview',
    async (_event, payload: { workspace: string; answers: OnboardingAnswers }) =>
      planOnboarding(await assertWorkspace(payload.workspace), payload.answers)
  )

  ipcMain.handle(
    'charliecode:onboarding:apply',
    async (
      _event,
      payload: { workspace: string; apply: OnboardingApplyPayload }
    ): Promise<OnboardingResult> => {
      const result = await applyOnboarding(
        platform,
        await assertWorkspace(payload.workspace),
        payload.apply
      )
      if (result.autoApprove.length > 0) {
        const { config } = await loadConfig(platform)
        const merged = [...new Set([...config.agents.autoApproveCommands, ...result.autoApprove])]
        await saveConfig(platform, {
          ...config,
          agents: { ...config.agents, autoApproveCommands: merged }
        })
      }
      return result
    }
  )

  ipcMain.handle(
    'charliecode:onboarding:skip',
    async (_event, workspace: string): Promise<void> => {
      await skipOnboarding(await assertWorkspace(workspace))
    }
  )

  ipcMain.handle('charliecode:skills:list', async () => (await skillsFor()).skills)

  ipcMain.handle(
    'charliecode:skills:install',
    async (_event, payload: { url: string; target: 'global' | 'project' }) => {
      const { workspace } = await skillsFor()
      await installSkillFromGit(platform, payload.url, payload.target, workspace)
      return (await skillsFor()).skills
    }
  )

  ipcMain.handle(
    'charliecode:skills:remove',
    async (_event, payload: { dir: string; source: 'global' | 'project' }) => {
      const { workspace } = await skillsFor()
      await removeSkill(platform, payload, workspace)
      return (await skillsFor()).skills
    }
  )

  ipcMain.handle('charliecode:skills:open-dir', async (_event, target: 'global' | 'project') => {
    const { workspace } = await skillsFor()
    if (target === 'project' && !workspace) throw new Error(tr("Apri prima un progetto."))
    const dir =
      target === 'project' ? projectSkillsDir(workspace as string) : globalSkillsDir(platform)
    await mkdir(dir, { recursive: true })
    await shell.openPath(dir)
  })
}
