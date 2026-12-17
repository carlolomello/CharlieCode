import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ipcMain, shell } from 'electron'
import {
  askModelCommand,
  connectCli,
  discoverModelCommand,
  ensureCliArgs
} from '../../engine/cli-connect'
import { introspectCli } from '../../engine/cli-introspect'
import {
  deleteCliProfile,
  listCliProfiles,
  readCliProfile,
  saveCliProfile,
  validateCliProfile
} from '../../engine/cli-profiles'
import { loadConfig, saveConfig } from '../../engine/config'
import {
  buildCliArgs,
  findBinary,
  formatCommand,
  profileModels,
  promptOnStdin,
  resolveBinaryViaShell,
  runExternalAgent,
  searchBinaries
} from '../../engine/external-agents'
import {
  deleteTeam as deleteTeamFile,
  ensureRoutingFile,
  listTeams,
  parseTeamInput,
  readRouting,
  saveTeam as saveTeamFile,
  teamKey
} from '../../engine/routing'
import type { TeamAgent } from '../../engine/routing'
import type { CharlieCodeConfig, ExternalWorkerConfig } from '../../engine/types'
import type {
  CliConnectReport,
  CliPreview,
  CliPreviewPayload,
  CliProfilesStatus,
  CliTestResult,
  RoutingStatus,
  TeamAgentStatus,
  TeamSavePayload,
  TeamStatus
} from '../../shared/ipc'
import { notifyConfigChanged, notifyModelsChanged } from '../events'
import { platform } from '../platform'
import { tr } from '../../engine/i18n'

/**
 * The agent CLIs: profiles, the search for an installed binary, introspection,
 * the test run, the model list and the routing file.
 *
 * They were 270 lines inside `registerIpc`, which made the bootstrap look like
 * it owned CLIs. They only need `askModel` from it, so they take it as an
 * argument: no Electron window, no turn state.
 */
export const cliStatus = async (): Promise<CliProfilesStatus> => {
  const { config } = await loadConfig(platform)
  const { profiles, errors } = await listCliProfiles(platform)

  const resolved = await Promise.all(
    profiles.map(async (profile) => ({
      profile,
      path:
        findBinary(profile.command, platform.homeDir, config.workspace) ??
        (await resolveBinaryViaShell(profile.command, {
          home: platform.homeDir,
          timeoutMs: 2_000
        }))
    }))
  )

  return {
    profiles: resolved.map(({ profile, path }) => ({
      profile,
      available: Boolean(path),
      ...(path ? { path } : {})
    })),
    errors,
    ...(config.external ? { worker: config.external } : {})
  }
}

/**
 * The CLI handlers. They take `askModel` from the bootstrap because reading a
 * CLI's help needs the configured model, which only the app knows.
 */
export function registerClisIpc(deps: {
  askModel: (prompt: string) => Promise<string>
}): void {
  const { askModel } = deps

ipcMain.handle('charliecode:clis:list', () => cliStatus())

const toAgentStatus = (agent: TeamAgent): TeamAgentStatus => ({
  id: agent.id,
  name: agent.name,
  role: agent.role,
  skills: agent.skills,
  ...(agent.modelKey ? { modelKey: agent.modelKey } : {}),
  ...(agent.effort ? { effort: agent.effort } : {}),
  ...(agent.instructionsFile ? { instructionsFile: agent.instructionsFile } : {}),
  ...(agent.instructions ? { instructions: agent.instructions } : {}),
  ...(agent.mascot ? { mascot: agent.mascot } : {})
})

const routingStatus = async (): Promise<RoutingStatus> => {
  const { config } = await loadConfig(platform)
  const routing = await readRouting(config.workspace, platform.homeDir)
  const teams = await listTeams(config.workspace, platform.homeDir)
  return {
    enabled: routing.enabled,
    roles: Object.entries(routing.roles).flatMap(([role, route]) =>
      route
        ? [
            {
              role,
              modelKey: route.modelKey,
              ...(route.effort ? { effort: route.effort } : {})
            }
          ]
        : []
    ),
    agents: routing.agents.map(toAgentStatus),
    teams: teams.map(
      (team): TeamStatus => ({
        key: teamKey(team),
        id: team.id,
        name: team.name,
        scope: team.scope,
        enabled: team.enabled,
        agents: team.agents.map(toAgentStatus),
        ...(team.instructionsFile ? { instructionsFile: team.instructionsFile } : {}),
        ...(team.instructions ? { instructions: team.instructions } : {}),
        ...(team.source ? { source: team.source } : {}),
        ...(team.workspace ? { workspace: team.workspace } : {})
      })
    ),
    ...(routing.source ? { source: routing.source } : {}),
    ...(routing.error ? { error: routing.error } : {})
  }
}

ipcMain.handle('charliecode:routing:status', () => routingStatus())

ipcMain.handle('charliecode:routing:open', async (): Promise<RoutingStatus> => {
  const { config } = await loadConfig(platform)
  const path = await ensureRoutingFile(config.workspace, platform.homeDir)
  const error = await shell.openPath(path)
  if (error) throw new Error(error)
  return routingStatus()
})

ipcMain.handle(
  'charliecode:team:save',
  async (_event, payload: TeamSavePayload): Promise<RoutingStatus> => {
    const { config } = await loadConfig(platform)
    // The renderer is untrusted: the engine re-validates every draft.
    const input = parseTeamInput(payload)
    await saveTeamFile(config.workspace, platform.homeDir, input)

    // The lead is the agent the user talks to: its model is the app default
    // for new chats. The topbar picker still overrides it for a single chat.
    if (payload?.leadModel !== undefined) {
      const lead = typeof payload.leadModel === 'string' ? payload.leadModel.trim() : ''
      const next: CharlieCodeConfig = { ...config }
      if (lead) next.defaultModel = lead
      else delete next.defaultModel
      await saveConfig(platform, next)
      notifyModelsChanged()
    }
    notifyConfigChanged()
    return routingStatus()
  }
)

ipcMain.handle(
  'charliecode:team:delete',
  async (_event, payload: { scope?: unknown; id?: unknown }): Promise<RoutingStatus> => {
    const { config } = await loadConfig(platform)
    await deleteTeamFile(config.workspace, platform.homeDir, payload ?? {})
    notifyConfigChanged()
    return routingStatus()
  }
)

ipcMain.handle('charliecode:clis:search', async (_event, query: string) => {
  const { config } = await loadConfig(platform)
  return searchBinaries(query, platform.homeDir, config.workspace)
})

ipcMain.handle(
  'charliecode:clis:introspect',
  async (_event, payload: { command?: unknown; args?: unknown }) => {
    if (typeof payload?.command !== 'string' || !payload.command.trim()) {
      throw new Error('Comando mancante.')
    }
    const args = Array.isArray(payload.args)
      ? payload.args.filter((arg): arg is string => typeof arg === 'string').slice(0, 64)
      : []
    const { config } = await loadConfig(platform)
    return introspectCli(payload.command, {
      home: platform.homeDir,
      ...(config.workspace ? { workspace: config.workspace } : {}),
      args
    })
  }
)

// One step, one command: the panel sends what the user types in a terminal.
ipcMain.handle(
  'charliecode:clis:connect',
  async (
    _event,
    payload: { command?: unknown; label?: unknown }
  ): Promise<CliConnectReport> => {
    if (typeof payload?.command !== 'string' || !payload.command.trim()) {
      throw new Error(tr("Scrivi il comando con cui avvii la CLI."))
    }
    const { config } = await loadConfig(platform)
    const report = await connectCli(platform, {
      command: payload.command,
      ...(typeof payload.label === 'string' && payload.label.trim()
        ? { label: payload.label }
        : {}),
      ...(config.workspace ? { workspace: config.workspace } : {}),
      ask: askModel
    })
    notifyModelsChanged()
    return { ...report, status: await cliStatus() }
  }
)

ipcMain.handle('charliecode:clis:save', async (_event, input: unknown): Promise<CliProfilesStatus> => {
  await saveCliProfile(platform, input)
  notifyModelsChanged()
  return cliStatus()
})

ipcMain.handle('charliecode:clis:delete', async (_event, id: string): Promise<CliProfilesStatus> => {
  await deleteCliProfile(platform, id)
  const { config } = await loadConfig(platform)
  // Removing the profile the worker points at must not leave a dangling id.
  if (config.external?.id === id) {
    const next: CharlieCodeConfig = { ...config }
    delete next.external
    await saveConfig(platform, next)
  }
  notifyModelsChanged()
  return cliStatus()
})

ipcMain.handle(
  'charliecode:clis:preview',
  async (_event, payload: CliPreviewPayload): Promise<CliPreview> => {
    const profile = validateCliProfile(payload.profile)
    const { config } = await loadConfig(platform)
    const workspace = config.workspace ?? platform.homeDir
    const argv = buildCliArgs(profile, {
      // A sample prompt, so the panel shows the shape of the command without
      // sending the user's real text anywhere.
      prompt: '<prompt>',
      ...(payload.model ? { model: payload.model } : {}),
      ...(payload.plan ? { plan: true } : {}),
      ...(payload.auto ? { auto: true } : {}),
      workspace
    })
    const binary = findBinary(profile.command, platform.homeDir, workspace)

    return {
      command: binary ?? profile.command,
      argv,
      display: `${formatCommand(binary ?? profile.command, argv)}${
        promptOnStdin(profile) ? ' < <prompt>' : ''
      }`,
      promptMode: promptOnStdin(profile) ? 'stdin' : 'arg'
    }
  }
)

ipcMain.handle(
  'charliecode:clis:test',
  async (_event, payload: { id: string; model?: string }): Promise<CliTestResult> => {
    const started = Date.now()
    const { config } = await loadConfig(platform)
    const saved = await readCliProfile(platform, payload.id)
    if (!saved) {
      return { ok: false, error: tr("Profilo \"{0}\" non trovato.", [payload.id]), ms: 0 }
    }
    // The test is the first place a broken profile shows up: repair it before
    // spawning instead of reporting a failure the user cannot act on.
    const profile = await ensureCliArgs(platform, saved, config.workspace)

    // A test must never touch the project: it runs in an empty temp folder.
    const scratch = await mkdtemp(join(tmpdir(), 'charliecode-cli-test-'))
    try {
      const result = await runExternalAgent(
        profile,
        {
          prompt:
            tr("Rispondi soltanto con la parola ok. Non leggere file e non eseguire comandi."),
          ...(payload.model ? { model: payload.model } : {}),
          plan: true,
          workspace: scratch
        },
        {
          home: platform.homeDir,
          timeoutMs: profile.timeoutSeconds
            ? Math.min(profile.timeoutSeconds * 1_000, 120_000)
            : 120_000
        }
      )
      const binary = findBinary(profile.command, platform.homeDir, config.workspace)
      return {
        ok: !result.error && result.text.length > 0,
        text: result.text.slice(0, 400),
        ms: Date.now() - started,
        ...(result.error ? { error: result.error } : {}),
        ...(binary ? { command: binary } : {})
      }
    } catch (error) {
      return {
        ok: false,
        error: error instanceof Error ? error.message : String(error),
        ms: Date.now() - started
      }
    } finally {
      await rm(scratch, { recursive: true, force: true }).catch(() => undefined)
    }
  }
)

// A models command loads the whole CLI runtime: the answer is reused for a
// few minutes so opening the picker does not spawn the CLI again, and ↻
// (force) asks for a fresh list.
const MODEL_CACHE_MS = 10 * 60_000

ipcMain.handle(
  'charliecode:clis:models',
  async (_event, id: string, force?: boolean): Promise<string[]> => {
    const { config } = await loadConfig(platform)
    const saved = await readCliProfile(platform, id)
    if (!saved) return []
    // Opening this list is the moment the CLI becomes the backend: a profile
    // saved without a way to pass the prompt is repaired here, so an existing
    // install works without being deleted and created again.
    const profile = await ensureCliArgs(platform, saved, config.workspace)

    const cache = profile.modelsCache
    const sameArgs =
      (cache?.args ?? []).join('\u0000') === (profile.modelsArgs ?? []).join('\u0000')
    if (!force && cache && sameArgs && Date.now() - Date.parse(cache.at) < MODEL_CACHE_MS) {
      return cache.models
    }

    const models = await profileModels(profile, platform.homeDir, config.workspace)
    if (models.length > 0) {
      await saveCliProfile(platform, {
        ...profile,
        modelsCache: {
          args: [...(profile.modelsArgs ?? [])],
          at: new Date().toISOString(),
          models: models.slice(0, 400)
        }
      }).catch(() => undefined)
      return models
    }

    // A profile saved without a models command (an older connect, a profile
    // written by hand) gets one now: the picker must not stay empty for a CLI
    // that knows how to list its own models.
    const binary =
      findBinary(profile.command, platform.homeDir, config.workspace) ??
      (await resolveBinaryViaShell(profile.command, { home: platform.homeDir }))
    if (!binary) return []

    // The usual spellings first. If none prints a list, the app's own model
    // reads the CLI's help and proposes the command; the proposal is verified
    // by running it, so a wrong guess changes nothing.
    const discovered =
      (await discoverModelCommand(binary, {
        ...(config.workspace ? { workspace: config.workspace } : {})
      })) ??
      (await askModelCommand(binary, askModel, {
        ...(config.workspace ? { workspace: config.workspace } : {})
      }).catch(() => undefined))
    if (!discovered) return []

    await saveCliProfile(platform, {
      ...profile,
      modelsArgs: discovered.args,
      ...(discovered.format ? { modelsFormat: discovered.format } : {}),
      ...(discovered.path ? { modelsPath: discovered.path } : {}),
      modelsCache: {
        args: [...discovered.args],
        at: new Date().toISOString(),
        models: discovered.models.slice(0, 400)
      }
    })
    return discovered.models
  }
)

ipcMain.handle(
  'charliecode:clis:set-worker',
  async (_event, worker: ExternalWorkerConfig | null): Promise<CliProfilesStatus> => {
    if (worker?.id) {
      const profile = await readCliProfile(platform, worker.id)
      if (!profile) throw new Error(tr("Profilo \"{0}\" non trovato.", [worker.id]))
    }

    const { config } = await loadConfig(platform)
    const next: CharlieCodeConfig = { ...config }
    if (worker?.id) next.external = worker
    else delete next.external
    await saveConfig(platform, next)
    notifyModelsChanged()
    return cliStatus()
  }
)

}
