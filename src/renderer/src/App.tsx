import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { cliModelKey, parseCliModelKey } from '../../shared/cli-key'
import type {
  AttachmentRef,
  CatalogError,
  ContextStats,
  EffortLevel,
  ModelEntry
} from '../../engine/types'
import type {
  AppInfo,
  ProviderStatus,
  RoutersStatus,
  TeamAgentStatus,
  TeamStatus,
  UpdateStatus
} from '../../shared/ipc'
import { Mascot, MascotDesk, MascotTeam, resolveLook, type MascotMood } from './components/Mascot'
import { Sidebar } from './components/Sidebar'
import { baseName, formatBytes, formatTokens } from './format'
import { runAppCommand } from './app-commands'
import { useChat } from './hooks/useChat'
import { useProjects } from './hooks/useProjects'
import { Markdown } from './components/Markdown'
import { PermissionModal } from './components/PermissionModal'
import { SetupWizard, type SetupPath } from './components/SetupWizard'
import { ProjectWizard } from './components/ProjectWizard'
import { SettingsDrawer } from './components/SettingsDrawer'
import { TeamWizard } from './components/TeamWizard'
import { TeamPicker } from './components/TeamPicker'
import { GuideModal } from './components/GuideModal'
import { ChangesPanel } from './components/ChangesPanel'
import { WorkbenchPanel } from './components/WorkbenchPanel'
import { ToolActivity } from './components/ToolActivity'
import { UpdateBanner } from './components/UpdateBanner'
import { ThinkingBlock } from './components/ThinkingBlock'
import { ModelPicker, type ModelOption } from './components/ModelPicker'
import type { Language } from '../../shared/i18n'
import { applyLanguage } from './i18n'
import { t } from './i18n'
import { announcePermission, announceTurnEnded, announceTurnStarted } from './voice'
import {
  readSelection,
  withCliModel,
  withModelKey,
  withToggledFavorite,
  writeSelection,
  type StoredSelection
} from './selection'

const EFFORT_LABEL: Record<EffortLevel, string> = {
  none: t("predefinito"),
  low: t("basso"),
  high: t("alto"),
  max: t("massimo")
}

function shortKey(key: string): string {
  const cli = parseCliModelKey(key)
  if (cli) return cli.model ? `${cli.profileId} · ${cli.model}` : cli.profileId
  return key.length > 46 ? `${key.slice(0, 45)}…` : key
}

function modelLabel(model: ModelEntry): string {
  // "gratis", not a star: the star now belongs to the favorites toggle.
  const free = /free/i.test(model.id)
  return `${free ? 'gratis · ' : ''}${model.label === model.id ? shortKey(model.id) : model.label}`
}

/**
 * A message header names the backend that produced it. The catalog label is
 * what the picker showed; a model that has since disappeared (retired, or a
 * CLI profile removed) falls back to its key rather than showing nothing.
 */
function messageModelLabel(modelKey: string | undefined, models: ModelEntry[]): string {
  if (!modelKey) return 'assistant'
  const known = models.find((model) => model.key === modelKey)
  return known ? modelLabel(known) : shortKey(modelKey)
}

export default function App() {
  const [info, setInfo] = useState<AppInfo | null>(null)
  const [models, setModels] = useState<ModelEntry[]>([])
  const [errors, setErrors] = useState<CatalogError[]>([])
  const [loadingModels, setLoadingModels] = useState(true)
  const [providers, setProviders] = useState<ProviderStatus[]>([])
  const [modelKey, setModelKey] = useState<string>('')
  /** What was chosen before the last start; read once, kept up to date below. */
  const [initialSelection] = useState<StoredSelection>(readSelection)
  const selection = useRef<StoredSelection>(initialSelection)
  /** Starred models, shown in their own group at the top of the picker. */
  const [favorites, setFavorites] = useState<string[]>(initialSelection.favorites ?? [])
  /** Model passed to the selected CLI, when the backend is a CLI profile. */
  const [cliModel, setCliModel] = useState<string>('')
  const [cliModels, setCliModels] = useState<string[]>([])
  const [cliModelsBusy, setCliModelsBusy] = useState(false)
  /** Bumped by the ↻ next to the CLI model control to re-read the list. */
  const [cliModelsNonce, setCliModelsNonce] = useState(0)
  /** Set by ↻: the next read ignores the list cached in the profile. */
  const cliModelsForce = useRef(false)
  const [preferredModel, setPreferredModel] = useState<string>('')
  const [effort, setEffort] = useState<EffortLevel>('none')
  const [mode, setMode] = useState<'plan' | 'build'>('build')
  const [workspace, setWorkspace] = useState<string | undefined>(undefined)
  /** Free chat (no project): tools see only the CharlieCode base files. */
  const [chatOnly, setChatOnly] = useState(false)
  const [fatal, setFatal] = useState<string | null>(null)
  /** Download of an update the user accepted at startup, when there is one. */
  const [update, setUpdate] = useState<UpdateStatus | null>(null)
  /** Outcome of the drawer's own check; the dialog and the banner are main's. */
  const [updateCheck, setUpdateCheck] = useState<'idle' | 'checking' | 'current' | 'unknown'>(
    'idle'
  )
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [dragging, setDragging] = useState(false)
  /** Tokens sent to the model, its budget and whether compaction is active. */
  const [context, setContext] = useState<ContextStats | null>(null)
  const [contextBusy, setContextBusy] = useState(false)
  const [contextNotice, setContextNotice] = useState<string | null>(null)
  const [wizardOpen, setWizardOpen] = useState(false)
  /** Section the setup wizard opens on; the drawer's CLI entry asks for `cli`. */
  const [wizardPath, setWizardPath] = useState<SetupPath | undefined>(undefined)
  /** Workspace whose onboarding wizard is open, if any. */
  const [projectWizard, setProjectWizard] = useState<string | null>(null)
  /** Right-hand "what changed" panel, and the count for its badge. */
  const [changesOpen, setChangesOpen] = useState(false)
  /** Right-hand workbench: preview, code and browser. */
  const [workbenchOpen, setWorkbenchOpen] = useState(false)
  /** "Squadra": force this turn to be split across task subagents. */
  const [teamMode, setTeamMode] = useState(() => {
    try {
      return window.localStorage.getItem('charliecode.team') === '1'
    } catch {
      return false
    }
  })
  /**
   * A CLI backend splits by itself: it plans the turn and only parallelises
   * independent items, so this is on unless the user turned it off.
   */
  const [cliTeam, setCliTeam] = useState(() => {
    try {
      return window.localStorage.getItem('charliecode.team.cli') !== '0'
    } catch {
      return true
    }
  })
  /** The workshop scene, shown on demand from the sidebar mascot. */
  const [teamPreview, setTeamPreview] = useState(false)
  const [teamWizardOpen, setTeamWizardOpen] = useState(false)
  /** Plain-language tour of the whole app, opened from the sidebar or empty chat. */
  const [guideOpen, setGuideOpen] = useState(false)
  /** Team the wizard opens on; undefined = the team library. */
  const [teamWizardTarget, setTeamWizardTarget] = useState<string | undefined>()
  const [teamAgents, setTeamAgents] = useState<TeamAgentStatus[]>([])
  const [routingTeams, setRoutingTeams] = useState<TeamStatus[]>([])
  /** Selected team key (`scope:id`), remembered across launches. */
  const [teamKey, setTeamKey] = useState(() => {
    try {
      return window.localStorage.getItem('charliecode.teamKey') ?? ''
    } catch {
      return ''
    }
  })
  const [changesCount, setChangesCount] = useState(0)
  const [routers, setRouters] = useState<RoutersStatus | null>(null)
  const scrollRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)

  // What the model picker resolves to, needed by the conversation: the backend
  // key carries the CLI model chosen for this turn, and "Squadra" has its own
  // switch per backend.
  const selectedModel = useMemo(
    () => models.find((model) => model.key === modelKey),
    [models, modelKey]
  )

  const cliBackend = selectedModel?.providerId === 'cli'
  const teamActive = cliBackend ? cliTeam : teamMode
  const selectedTeam = useMemo(
    () => routingTeams.find((team) => team.key === teamKey),
    [routingTeams, teamKey]
  )
  /** Agents to draw in the preview and working badge: the chosen team first. */
  const shownTeamAgents = selectedTeam?.agents ?? teamAgents

  /** The key actually sent: a CLI can carry a model chosen for this turn. */
  const backendKey =
    selectedModel?.providerId === 'cli' && cliModel
      ? cliModelKey(selectedModel.id, cliModel)
      : modelKey

  /**
   * What the CLI model selector offers. The list the profile cached rides on
   * the catalog entry, so the control is a selector from the first render; a
   * model already chosen stays selectable even when it left the list.
   */
  const cliChoices = useMemo(() => {
    const list = cliModels.length > 0 ? cliModels : selectedModel?.cliModels ?? []
    return cliModel && !list.includes(cliModel) ? [cliModel, ...list] : list
  }, [cliModels, cliModel, selectedModel])

  /**
   * Le opzioni del picker della CLI: la stessa lista che offriva il vecchio
   * select, più la voce vuota che lascia la CLI sul suo modello predefinito.
   * La chiave è quella condivisa, così la stella del picker nativo vale anche
   * qui e il modello scelto resta un solo dato.
   */
  const cliModelOptions = useMemo<ModelOption[]>(() => {
    if (selectedModel?.providerId !== 'cli') return []
    const group = selectedModel.label
    return [
      { key: '', label: t("modello della CLI (predefinito)"), group },
      ...cliChoices.map((model) => ({
        key: cliModelKey(selectedModel.id, model),
        label: model,
        group
      }))
    ]
  }, [cliChoices, selectedModel])

  const {
    sessions,
    sessionId,
    items,
    input,
    setInput,
    streamingId,
    loadingSession,
    attachments,
    attachError,
    showJump,
    setShowJump,
    permission,
    refreshSessions,
    decidePermission,
    startNewChat,
    openSession,
    removeSession,
    renameSession,
    addFiles,
    removeAttachment,
    send,
    retryFailed,
    stop,
    cancelSubagent,
    retrySubagent
  } = useChat({
    workspace,
    modelKey,
    backendKey,
    effort,
    mode,
    teamActive,
    teamId: teamKey || undefined,
    chatOnly,
    setChatOnly,
    setWorkspace,
    setInfo,
    setModelKey,
    setCliModel,
    setEffort,
    setFatal
  })

  const refreshProviders = useCallback(async (): Promise<void> => {
    setProviders(await window.charliecode.providers())
  }, [])

  const refreshRouters = useCallback(async (): Promise<void> => {
    try {
      setRouters(await window.charliecode.routers())
    } catch {
      setRouters(null)
    }
  }, [])

  /**
   * The badge answers "how much of the window am I using?". It is refreshed on
   * session change and when a turn ends, not on every token.
   */
  const refreshContext = useCallback(async (): Promise<void> => {
    if (!sessionId) {
      setContext(null)
      return
    }
    try {
      setContext(await window.charliecode.contextStats(sessionId, modelKey || undefined))
    } catch {
      setContext(null)
    }
  }, [modelKey, sessionId])

  const compactContext = useCallback(async (): Promise<void> => {
    if (!sessionId || contextBusy) return
    setContextBusy(true)
    setContextNotice(null)
    const before = context?.tokens ?? 0
    try {
      const next = await window.charliecode.compactContext(sessionId, modelKey || undefined)
      setContext(next)
      setContextNotice(
        t("Contesto compattato: {0} → {1} token. La chat resta completa.", [formatTokens(before), formatTokens(next.tokens)])
      )
      window.setTimeout(() => setContextNotice(null), 7000)
    } catch (cause) {
      setContextNotice(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setContextBusy(false)
    }
  }, [context?.tokens, contextBusy, modelKey, sessionId])

  const refreshModels = useCallback(async (): Promise<void> => {
    setLoadingModels(true)
    try {
      const response = await window.charliecode.models()
      setModels(response.models)
      setErrors(response.errors)
      const known = (key: string | undefined): key is string =>
        Boolean(key) && response.models.some((model) => model.key === key)
      const remembered = selection.current.modelKey
      setModelKey((current) => {
        if (known(current)) return current
        // The model picked last time wins over the catalog default.
        if (known(remembered)) return remembered
        const preferred =
          response.models.find((model) => model.key === response.defaultModel) ??
          response.models.find((model) => model.caps.tools) ??
          response.models[0]
        return preferred ? preferred.key : ''
      })
      setPreferredModel(response.defaultModel ?? '')
      setFatal(null)
    } catch (error) {
      setFatal(error instanceof Error ? error.message : String(error))
    } finally {
      setLoadingModels(false)
    }
  }, [])

  // The team is drawn in the preview and in the working badge: reload it when
  // the wizard saves or the agent edits routing.yaml.
  const refreshTeam = useCallback(async (): Promise<void> => {
    try {
      const routing = await window.charliecode.routing()
      setTeamAgents(routing.agents)
      setRoutingTeams(routing.teams)
    } catch {
      setTeamAgents([])
      setRoutingTeams([])
    }
  }, [])

  // The selected team can disappear (deleted) or stop applying (other
  // project opened): fall back to automatic instead of keeping a dead key.
  useEffect(() => {
    if (!teamKey) return
    if (routingTeams.some((team) => team.key === teamKey)) return
    // Teams may not be loaded yet on first render: wait for a non-empty list.
    if (routingTeams.length === 0) return
    setTeamKey('')
  }, [routingTeams, teamKey])

  useEffect(() => {
    try {
      if (teamKey) window.localStorage.setItem('charliecode.teamKey', teamKey)
      else window.localStorage.removeItem('charliecode.teamKey')
    } catch {
      // Preference only.
    }
  }, [teamKey])

  const changeLanguage = useCallback(async (language: Language): Promise<void> => {
    const next = await window.charliecode.setLanguage(language)
    applyLanguage(language)
    setInfo(next)
    // Module-level copy lists (presets, guides) are rebuilt on reload, so the
    // whole window switches language instead of only part of the tree.
    const reopen = sessionStorage.getItem('charliecode.reopen')
    sessionStorage.removeItem('charliecode.reopen')
    if (reopen === 'wizard') sessionStorage.setItem('charliecode.reopenWizard', '1')
    if (reopen === 'settings') sessionStorage.setItem('charliecode.reopenSettings', '1')
    window.location.reload()
  }, [])

  useEffect(() => {
    void window.charliecode.info().then((value) => {
      applyLanguage(value.language)
      setInfo(value)
      setWorkspace(value.workspacePath)
      setEffort(value.effort)
      if (sessionStorage.getItem('charliecode.reopenWizard')) {
        sessionStorage.removeItem('charliecode.reopenWizard')
        setWizardOpen(true)
      }
      if (sessionStorage.getItem('charliecode.reopenSettings')) {
        sessionStorage.removeItem('charliecode.reopenSettings')
        setSettingsOpen(true)
      }
    })
    void refreshModels()
    void refreshProviders()
    void refreshSessions()
    void refreshRouters()
    void refreshTeam()
  }, [refreshModels, refreshProviders, refreshRouters, refreshSessions, refreshTeam])

  // A new project brings its own team list; global teams stay visible.
  useEffect(() => {
    void refreshTeam()
  }, [workspace, refreshTeam])

  // Saving or deleting a CLI profile changes the picker without a reload.
  useEffect(
    () => window.charliecode.onModelsChanged(() => void refreshModels()),
    [refreshModels]
  )

  // The agent can change CharlieCode's own configuration from chat. Reflect it
  // in the drawer without a restart; the running turn keeps its snapshot.
  useEffect(
    () =>
      window.charliecode.onConfigChanged(() => {
        void refreshProviders()
        void refreshModels()
        void refreshTeam()
        void window.charliecode.info().then(setInfo)
      }),
    [refreshProviders, refreshModels, refreshTeam]
  )

  /** Asks the repository again, on the user's terms. */
  const checkUpdates = useCallback(async () => {
    setUpdateCheck('checking')
    const result = await window.charliecode.checkForUpdates()
    setUpdateCheck(
      result.state === 'up-to-date'
        ? 'current'
        : result.state === 'unavailable'
          ? 'unknown'
          : 'idle'
    )
  }, [])

  // A self-update is decided in the main process; here only its progress is
  // shown, so a slow download is visible instead of silent.
  useEffect(() => window.charliecode.onUpdateStatus(setUpdate), [])

  // Only follow the stream when the user is already at the bottom; otherwise
  // reading scrollback would be yanked away on every token.
  const stickToBottom = useRef(true)

  useEffect(() => {
    const node = scrollRef.current
    if (!node || !stickToBottom.current) return
    node.scrollTop = node.scrollHeight
    setShowJump(false)
  }, [items])

  // Esc closes the topmost overlay. The permission prompt is deliberately
  // excluded: it requires an explicit decision.
  useEffect(() => {
    const onKey = (event: globalThis.KeyboardEvent): void => {
      if (event.key !== "Escape" || permission) return
      if (teamPreview) {
        setTeamPreview(false)
        return
      }
      if (teamWizardOpen) {
        setTeamWizardOpen(false)
        setTeamWizardTarget(undefined)
        return
      }
      if (guideOpen) {
        setGuideOpen(false)
        return
      }
      if (projectWizard) {
        setProjectWizard(null)
        return
      }
      if (wizardOpen) {
        setWizardOpen(false)
        return
      }
      if (settingsOpen) {
        setSettingsOpen(false)
        return
      }
      if (workbenchOpen) {
        setWorkbenchOpen(false)
        return
      }
      if (changesOpen) setChangesOpen(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [permission, teamPreview, teamWizardOpen, guideOpen, projectWizard, wizardOpen, settingsOpen, changesOpen, workbenchOpen])

  // Give the keyboard back as soon as a turn ends.
  useEffect(() => {
    if (!streamingId) inputRef.current?.focus()
  }, [streamingId])

  useEffect(() => {
    void refreshContext()
  }, [refreshContext, streamingId])

  /**
   * The badge in the topbar: a cheap `git status` after every turn and on
   * project switch. The panel itself refreshes on open.
   */
  const refreshChanges = useCallback(async (): Promise<void> => {
    if (!workspace) {
      setChangesCount(0)
      return
    }
    try {
      const data = await window.charliecode.changes(workspace)
      setChangesCount(data.changes.length)
    } catch {
      setChangesCount(0)
    }
  }, [workspace])

  useEffect(() => {
    void refreshChanges()
  }, [refreshChanges, streamingId])

  /**
   * A project with no instructions and no onboarding marker gets the wizard
   * once. It never blocks anything: a failure here is silent, and "non ora"
   * writes the marker so it does not come back.
   */
  useEffect(() => {
    if (!workspace) return
    let cancelled = false
    void (async () => {
      try {
        const facts = await window.charliecode.onboardingFacts(workspace)
        if (!cancelled && facts.needsOnboarding) setProjectWizard(workspace)
      } catch {
        // The wizard is a nicety: a broken scan must not stop the app.
      }
    })()
    return () => {
      cancelled = true
    }
  }, [workspace])

  useEffect(() => {
    try {
      window.localStorage.setItem('charliecode.team', teamMode ? '1' : '0')
    } catch {
      // Preference only.
    }
  }, [teamMode])

  useEffect(() => {
    try {
      window.localStorage.setItem('charliecode.team.cli', cliTeam ? '1' : '0')
    } catch {
      // Preference only.
    }
  }, [cliTeam])

  /**
   * Where the backend changed mid-conversation. The canonical context lives in
   * the session, so the switch is safe; the chip says so instead of leaving the
   * user to wonder whether the new model saw the old turns.
   */
  const handoffIds = useMemo(() => {
    const ids = new Set<string>()
    let previous: string | undefined
    for (const item of items) {
      if (item.role !== 'assistant' || !item.modelKey) continue
      if (previous && previous !== item.modelKey) ids.add(item.id)
      previous = item.modelKey
    }
    return ids
  }, [items])

  // A selection can go stale: the provider is removed, the model is retired,
  // or a restored session points at something this install no longer has. The
  // picker would then show one thing while `modelKey` held another, and every
  // send failed with "non presente nel catalog".
  useEffect(() => {
    if (models.length === 0) return
    if (models.some((model) => model.key === modelKey)) return
    const fallback =
      models.find((model) => model.key === preferredModel) ??
      models.find((model) => model.caps.tools) ??
      models[0]
    if (fallback) setModelKey(fallback.key)
  }, [models, modelKey, preferredModel])

  // A CLI profile has its own model list: load it only when that backend is
  // selected, so startup never spawns a CLI just to fill a menu.
  useEffect(() => {
    const profileId = selectedModel?.providerId === 'cli' ? selectedModel.id : undefined
    if (!profileId) {
      setCliModels([])
      setCliModelsBusy(false)
      return
    }

    let cancelled = false
    // The model this CLI was used with last time comes back with it.
    setCliModel((current) => current || selection.current.cliModels?.[profileId] || '')
    const force = cliModelsForce.current
    cliModelsForce.current = false
    setCliModelsBusy(true)
    void window.charliecode
      .cliProfileModels(profileId, force)
      .then((list) => {
        if (!cancelled) setCliModels(list)
      })
      .catch(() => {
        if (!cancelled) setCliModels([])
      })
      .finally(() => {
        if (!cancelled) setCliModelsBusy(false)
      })

    return () => {
      cancelled = true
    }
  }, [selectedModel?.providerId, selectedModel?.id, cliModelsNonce])

  // Remembering the backend is what makes the next start open where this one
  // left off. It is written once per change, not polled.
  useEffect(() => {
    if (!modelKey) return
    const next = withModelKey(selection.current, modelKey)
    selection.current = next
    writeSelection(next)
  }, [modelKey])

  const starModel = useCallback((key: string): void => {
    const next = withToggledFavorite(selection.current, key)
    selection.current = next
    setFavorites(next.favorites ?? [])
    writeSelection(next)
  }, [])

  const chooseCliModel = useCallback(
    (model: string): void => {
      setCliModel(model)
      const profileId = selectedModel?.providerId === 'cli' ? selectedModel.id : undefined
      if (!profileId) return
      const next = withCliModel(selection.current, profileId, model)
      selection.current = next
      writeSelection(next)
    },
    [selectedModel]
  )

  // The picker only offers levels the model actually accepts.
  const effortOptions = useMemo<EffortLevel[]>(
    () => (selectedModel?.efforts?.length ? selectedModel.efforts : ['none']),
    [selectedModel]
  )

  useEffect(() => {
    if (!effortOptions.includes(effort)) setEffort(effortOptions[0] ?? 'none')
  }, [effortOptions, effort])

  const mood: MascotMood = permission
    ? 'worried'
    : streamingId
      ? 'thinking'
      : items.length > 0
        ? 'happy'
        : 'idle'

  /** Subagents still running in the current turn, for the workshop scene. */
  const runningSubagents = useMemo(() => {
    if (!streamingId) return []
    const current = items.find((item) => item.requestId === streamingId)
    return (current?.subagents ?? []).filter((run) => run.status === 'running')
  }, [items, streamingId])

  /**
   * Spoken announcements follow the turn's life: start, end (success or error)
   * and permission prompts. The effect hears the transitions, so events that
   * update the transcript do not repeat the same sentence.
   */
  const announcedTurn = useRef<string | null>(null)
  useEffect(() => {
    const previous = announcedTurn.current
    if (!previous && streamingId) announceTurnStarted()
    if (previous && !streamingId) {
      const item = items.find(
        (entry) => entry.requestId === previous && entry.role === 'assistant'
      )
      announceTurnEnded(!item?.error)
    }
    announcedTurn.current = streamingId
  }, [streamingId, items])

  const announcedPermission = useRef<string | null>(null)
  useEffect(() => {
    if (!permission) return
    if (announcedPermission.current === permission.request.id) return
    announcedPermission.current = permission.request.id
    announcePermission(permission.request.title)
  }, [permission])

  const groupedModels = useMemo(() => {
    const groups = new Map<string, ModelEntry[]>()
    for (const model of models) {
      const list = groups.get(model.providerLabel) ?? []
      list.push(model)
      groups.set(model.providerLabel, list)
    }
    return [...groups.entries()]
  }, [models])

  /** Flat options for the searchable picker; `group` keeps the provider header. */
  const modelOptions = useMemo(
    () =>
      groupedModels.flatMap(([group, entries]) =>
        entries.map((model) => ({ key: model.key, label: modelLabel(model), group }))
      ),
    [groupedModels]
  )

  // Three shortcuts cover how the app is actually driven: a new chat, finding
  // an old one, and the settings drawer. Enter already sends.
  useEffect(() => {
    const onKey = (event: globalThis.KeyboardEvent): void => {
      if (!(event.metaKey || event.ctrlKey) || event.altKey) return
      const key = event.key.toLowerCase()
      if (key === 'n') {
        event.preventDefault()
        startNewChat()
      } else if (key === 'k') {
        event.preventDefault()
        document.getElementById('session-search')?.focus()
      } else if (key === ',') {
        event.preventDefault()
        setSettingsOpen(true)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [startNewChat])

  /** Projects in the sidebar: the open one first, then the recent ones. */
  const { projects, switchProject, removeProject, pickWorkspace } = useProjects({
      workspace,
      setWorkspace,
      info,
      setInfo,
      onProjectOpened: startNewChat,
      refreshSessions,
      onError: setFatal
    })

  // The menu owns the accelerators now, so a shortcut arrives as a command and
  // not as a keydown: one implementation per action, no double fire.
  useEffect(
    () =>
      window.charliecode.onAppCommand((command) =>
        runAppCommand(command, {
          openSettings: () => setSettingsOpen(true),
          startNewChat,
          focusSearch: () => document.getElementById('session-search')?.focus(),
          openProject: () => void pickWorkspace(),
          checkUpdates: () => void checkUpdates()
        })
      ),
    [checkUpdates, pickWorkspace, startNewChat]
  )

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>): void => {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault()
      void send()
    }
  }

  const needsSetup = models.length === 0 && !loadingModels

  /** Free providers the user has not configured yet: the honest "what now?" list. */
  const freeWithoutKey = useMemo(
    () => providers.filter((provider) => provider.free && !provider.hasKey),
    [providers]
  )

  const wizardSetKey = useCallback(
    async (providerId: string, key: string): Promise<void> => {
      setProviders(await window.charliecode.setProviderKey(providerId, key))
      await refreshModels()
    },
    [refreshModels]
  )

  const wizardToggle = useCallback(
    async (providerId: string, enabled: boolean): Promise<void> => {
      setProviders(await window.charliecode.toggleProvider(providerId, enabled))
      await refreshModels()
    },
    [refreshModels]
  )

  const wizardAddProvider = useCallback(
    async (payload: {
      id: string
      label: string
      baseUrl: string
      kind: 'direct' | 'router'
    }): Promise<void> => {
      setProviders(await window.charliecode.addProvider(payload))
      await refreshModels()
    },
    [refreshModels]
  )

  return (
    <div className={`app ${info?.platform ?? 'web'}`}>
      <Sidebar
        info={info}
        {...(workspace ? { workspace } : {})}
        projects={projects}
        sessions={sessions}
        sessionId={sessionId}
        providers={providers}
        routers={routers}
        mood={mood}
        chatOnly={chatOnly}
        onTeamPreview={() => setTeamPreview(true)}
        onNewProject={() => void pickWorkspace()}
        onSwitchProject={(path) => void switchProject(path)}
        onRemoveProject={(path) => void removeProject(path)}
        onNewChat={() => startNewChat(false)}
        onNewChatOnly={() => startNewChat(true)}
        onOpenSession={(id) => void openSession(id)}
        onRenameSession={(id, title) => void renameSession(id, title)}
        onRemoveSession={(id) => void removeSession(id)}
        onOpenSettings={() => setSettingsOpen(true)}
        onOpenGuide={() => setGuideOpen(true)}
      />

      <div className="main">
        <header className="topbar">
          <div className="controls">
            <ModelPicker
              options={modelOptions}
              value={modelKey}
              favorites={favorites}
              onToggleFavorite={starModel}
              onChange={(key) => {
                setModelKey(key)
                setCliModel('')
              }}
              disabled={models.length === 0}
              title={selectedModel?.key ?? ''}
            />

            {chatOnly && <span className="chat-only-badge">{t("Chat libera")}</span>}

            {selectedModel?.providerId === 'cli' && (
              <div className="cli-model-field">
                {cliChoices.length > 0 ? (
                  <ModelPicker
                    options={cliModelOptions}
                    value={cliModel ? cliModelKey(selectedModel.id, cliModel) : ''}
                    onChange={(key) => chooseCliModel(parseCliModelKey(key)?.model ?? '')}
                    disabled={cliModelsBusy}
                    title={t("Modello passato alla CLI scelta")}
                    favorites={favorites}
                    onToggleFavorite={starModel}
                  />
                ) : (
                  // A CLI that cannot list its models still accepts a name: never
                  // leave the user without a way to choose one.
                  <input
                    className="select cli-model-input"
                    value={cliModel}
                    onChange={(event) => chooseCliModel(event.target.value)}
                    placeholder={cliModelsBusy ? t("carico modelli…") : t("modello (vuoto = predefinito)")}
                    title={t("Modello passato alla CLI: scrivilo se la CLI non elenca i suoi modelli")}
                    aria-label={t("Modello della CLI")}
                    readOnly={cliModelsBusy}
                  />
                )}
                <button
                  className="ghost"
                  onClick={() => {
                    cliModelsForce.current = true
                    setCliModelsNonce((value) => value + 1)
                  }}
                  disabled={cliModelsBusy}
                  title={t("Rileggi i modelli dalla CLI")}
                  aria-label={t("Rileggi i modelli dalla CLI")}
                >
                  {cliModelsBusy ? '…' : '↻'}
                </button>
              </div>
            )}

            <select
              className="select effort-select"
              value={effort}
              onChange={(event) => setEffort(event.target.value as EffortLevel)}
              title={t("Livello di effort (reasoning) passato al provider")}
              disabled={effortOptions.length <= 1}
            >
              {effortOptions.map((level) => (
                <option key={level} value={level}>
                  {t("ragionamento:")}{' '}{EFFORT_LABEL[level]}
                </option>
              ))}
            </select>

            <button
              className="ghost"
              onClick={() => void refreshModels()}
              disabled={loadingModels}
              title={t("Ricarica l’elenco dei modelli")}
              aria-label={t("Ricarica l’elenco dei modelli")}
            >
              {loadingModels ? '…' : '↻'}
            </button>

            {!chatOnly && (
              <>
                <TeamPicker
                  teams={routingTeams}
                  value={selectedTeam ? teamKey : ''}
                  onChange={setTeamKey}
                  onManage={() => {
                    setTeamWizardTarget(undefined)
                    setTeamWizardOpen(true)
                  }}
                />

                <button
                  className={`ghost small team-toggle ${teamActive ? 'active' : ''}`}
                  onClick={() => {
                    if (cliBackend) setCliTeam((value) => !value)
                    else setTeamMode((value) => !value)
                  }}
                  title={
                    cliBackend
                      ? t("Squadra: la CLI pianifica, i lavori indipendenti girano in parallelo e lei integra. Se il lavoro è uno solo resta un agente.")
                      : t("Divide il turno tra subagenti in parallelo: Charlie supervisiona, loro lavorano")
                  }
                  aria-pressed={teamActive}
                >
                  {cliBackend ? t("Squadra auto") : t("Squadra")}
                </button>

                <div className="mode-switch" role="group" aria-label={t("Modalità dell'agente")}>
                  <button
                    className={`mode-option ${mode === 'plan' ? 'active' : ''}`}
                    onClick={() => setMode('plan')}
                    title={t("Sola lettura: esplora e propone un piano, senza modificare file")}
                  >
                    {t("Piano")}</button>
                  <button
                    className={`mode-option ${mode === 'build' ? 'active' : ''}`}
                    onClick={() => setMode('build')}
                    title={t("L'agente può scrivere file ed eseguire comandi")}
                  >
                    {t("Costruisci")}
                  </button>
                </div>
              </>
            )}

          <div className="topbar-right">
            {!chatOnly && workspace && (
              <button
                className={`ghost small workbench-toggle ${workbenchOpen ? 'active' : ''}`}
                onClick={() => {
                  setWorkbenchOpen((open) => !open)
                  setChangesOpen(false)
                }}
                title={t("Anteprima, codice e browser, accanto alla chat")}
                aria-pressed={workbenchOpen}
              >
                {t("◫ Pannello")}</button>
            )}
            {!chatOnly && workspace && (
              <button
                className={`ghost small changes-toggle ${changesOpen ? 'active' : ''}`}
                onClick={() => {
                  setChangesOpen((open) => !open)
                  setWorkbenchOpen(false)
                }}
                title={t("Cosa è cambiato nel progetto (git)")}
              >
                {t("Modifiche")}{' '}{changesCount > 0 && <span className="changes-count">{changesCount}</span>}
              </button>
            )}
            {!chatOnly && workspace && (
              <button
                className="ghost small"
                onClick={() => void window.charliecode.openWorkspace()}
                title={workspace}
              >
                {baseName(workspace)}
              </button>
            )}
          </div>
          </div>
        </header>

        {errors.length > 0 && (
          <div className="banner warn">
            <button
              className="banner-close"
              onClick={() => setErrors([])}
              title={t("Chiudi avvisi")}
              aria-label={t("Chiudi avvisi")}
            >
              ✕
            </button>
            {errors.map((error) => (
              <div key={error.providerId}>
                {error.message.startsWith(error.providerLabel) ? (
                  error.message
                ) : (
                  <>
                    <strong>{error.providerLabel}</strong>: {error.message}
                  </>
                )}
              </div>
            ))}
          </div>
        )}

        {update && <UpdateBanner status={update} onDismiss={() => setUpdate(null)} />}

        {fatal && (
          <div className="banner error">
            <button
              className="banner-close"
              onClick={() => setFatal(null)}
              title={t("Chiudi")}
              aria-label={t("Chiudi l’errore")}
            >
              ✕
            </button>
            {fatal}
          </div>
        )}

        {info?.configRecovered && (
          <div className="banner warn">
            {t("Config non valida: ho salvato un backup in")}{' '}<code>{info.configRecovered}</code> {t("e sono ripartito dai default.")}</div>
        )}

        <main
          className="scroll"
          ref={scrollRef}
          onScroll={(event) => {
            const node = event.currentTarget
            const distance = node.scrollHeight - node.scrollTop - node.clientHeight
            stickToBottom.current = distance < 90
            setShowJump(distance >= 90)
          }}
        >
          {needsSetup ? (
            <section className="setup">
              <Mascot size={120} mood="worried" className="setup-mascot" />
              <span className="tw-eyebrow">{t("Primo passo")}</span>
              <h1>{t("Colleghiamo un modello: ti guido io")}</h1>
              <p>
                {t("Un «modello» è il cervello che permette a Charlie di rispondere e lavorare. Non devi capire come funziona né scegliere tra mille opzioni: apri la procedura guidata, ti spiego ogni passaggio con parole semplici e in meno di due minuti colleghi un modello gratuito.")}</p>
              <div className="setup-actions">
                <button
                  className="primary"
                  onClick={() => {
                    setWizardPath(undefined)
                    setWizardOpen(true)
                  }}
                >
                  {t("✦ Colleghiamo un modello")}</button>
                <button className="ghost" onClick={() => setSettingsOpen(true)}>
                  {t("Preferisco inserire la key a mano")}</button>
                <button className="ghost" onClick={() => setGuideOpen(true)}>
                  {t("✧ Cosa può fare CharlieCode?")}</button>
              </div>
              {freeWithoutKey.length > 0 && (
                <div className="free-hint">
                  <span className="muted small">{t("Tier gratuiti, senza carta di credito:")}</span>
                  <div className="free-hint-list">
                    {freeWithoutKey.slice(0, 5).map((provider) => (
                      <button
                        key={provider.id}
                        className="free-chip"
                        // Opening the browser from a chip was a surprise: it now
                        // just shows the provider, whose "come ottenere la key"
                        // link is one click away.
                        onClick={() => setSettingsOpen(true)}
                        title={
                          provider.docs
                            ? t("{0} · la key si crea su {1}", [provider.label, provider.docs])
                            : provider.baseUrl
                        }
                      >
                        {provider.label}
                      </button>
                    ))}
                  </div>
                  <span className="muted small">
                    {t("Ogni provider si accende con il suo interruttore, e la key resta in")}{' '}
                    <code>~/.charliecode/credentials.json</code>.
                  </span>
                </div>
              )}
            </section>
          ) : items.length === 0 && chatOnly ? (
            <section className="empty">
              <Mascot size={140} mood={mood} className="empty-mascot" />
              <h1>{t("Chat libera")}</h1>
              <p className="muted">
                {models.length} {t("modelli disponibili ·")}{' '}{sessions.length} {t("chat salvate")}
              </p>
              <p className="empty-lead">
                {t("Scrivi quello che vuoi, come in una normale chat con un’IA. Puoi anche incollare il link di una skill e chiedere di installarla: qui Charlie vede i file base di CharlieCode (skill, plugin, squadre e impostazioni).")}</p>
              <div className="hints">
                <button
                  onClick={() =>
                    void send(t("Spiegami in parole semplici come funziona CharlieCode e cosa posso farci."))
                  }
                >
                  {t("Come funziona CharlieCode?")}</button>
                <button
                  onClick={() => {
                    setInput(t("Installa questa skill: "))
                    inputRef.current?.focus()
                  }}
                >
                  {t("Installa una skill da un link")}</button>
                <button onClick={() => setGuideOpen(true)}>{t("✧ Guida rapida all’app")}</button>
              </div>
            </section>
          ) : items.length === 0 ? (
            <section className="empty">
              <Mascot size={140} mood={mood} className="empty-mascot" />
              <h1>{workspace ? baseName(workspace) : t("Ciao, sono Charlie.")}</h1>
              <p className="muted">
                {models.length} {t("modelli disponibili ·")}{' '}{sessions.length} {t("chat salvate")}{workspace ? '' : t(" · nessuna cartella aperta")}
              </p>
              <p className="empty-lead">
                {t("Ti accompagno io, un passo alla volta. Non serve saper programmare: posso leggere file, riordinare documenti, preparare testi, modificare un sito o lavorare nel codice. Dimmi solo cosa vuoi ottenere, con le tue parole — e ti mostro sempre cosa cambierebbe prima di farlo.")}</p>
              <div className="welcome-steps">
                <article>
                  <span className="welcome-step-num">1</span>
                  <strong>{t("Apri una cartella")}</strong>
                  <p>{t("Scegli il progetto su cui lavorare. Se è la prima volta, ti guido con un wizard che spiega tutto.")}</p>
                </article>
                <article>
                  <span className="welcome-step-num">2</span>
                  <strong>{t("Scrivi cosa vuoi fare")}</strong>
                  <p>{t("Parla come faresti con una persona. In alto tieni «Piano» per farti proporre un piano, «Costruisci» per farlo davvero.")}</p>
                </article>
                <article>
                  <span className="welcome-step-num">3</span>
                  <strong>{t("Approva o chiedi aiuto")}</strong>
                  <p>{t("Charlie chiede il permesso prima di toccare qualcosa. Se ti perdi, apri la Guida rapida.")}</p>
                </article>
              </div>
              <div className="hints">
                <button onClick={() => void pickWorkspace()}>
                  {workspace ? t("Apri un’altra cartella") : t("Scegli una cartella (progetto)")}
                </button>
                {workspace && (
                  <button
                    onClick={() =>
                      void send(
                        t("Esplora questo progetto: guarda cosa c’è nella cartella, leggi AGENTS.md se c’è, e spiegami in parole semplici com’è organizzato e a cosa posso usarlo.")
                      )
                    }
                  >
                    {t("Raccontami cosa c’è nella cartella")}</button>
                )}
                <button
                  onClick={() =>
                    void send(
                      t("Aiutami a capire da dove partire con questo progetto: fammi tre esempi di cose che possiamo fare insieme.")
                    )
                  }
                >
                  {t("Dammi tre idee per iniziare")}</button>
                <button onClick={() => setGuideOpen(true)}>{t("✧ Guida rapida all’app")}</button>
              </div>
            </section>
          ) : (
            <div className="messages">
              {items.map((item) => (
                <article key={item.id} className={`message ${item.role}`}>
                  <div className="message-head">
                    <span className="role">
                      {item.role === 'user'
                        ? 'tu'
                        : messageModelLabel(item.modelKey, models)}
                    </span>
                    {handoffIds.has(item.id) && (
                      <span
                        className="handoff-chip"
                        title={t("Hai cambiato backend: la conversazione e il progetto sono gli stessi")}
                      >
                        {t("↪ contesto condiviso")}</span>
                    )}
                    {item.pending && <span className="pulse">{t("sta scrivendo")}</span>}
                  </div>
                  {(item.attachments?.length ?? 0) > 0 && (
                    <div className="message-attachments">
                      {item.attachments?.map((attachment: AttachmentRef) => (
                        <span key={attachment.id} className={`chip static ${attachment.kind}`}>
                          <span className="chip-icon">{attachment.kind === 'image' ? '▧' : '▤'}</span>
                          <span className="chip-body">
                            <span className="chip-name">{attachment.name}</span>
                            <span className="chip-size">{formatBytes(attachment.size)}</span>
                          </span>
                        </span>
                      ))}
                    </div>
                  )}
                  {item.role === 'assistant' && (
                    <ToolActivity
                      logs={item.tools ?? []}
                      subagents={item.subagents ?? []}
                      busy={Boolean(item.pending)}
                      onCancel={(agentId) => cancelSubagent(item.requestId, agentId)}
                      onRetry={
                        item.pending
                          ? (agentId) => retrySubagent(item.requestId, agentId)
                          : undefined
                      }
                    />
                  )}
                  {item.role === 'assistant' && (item.thinking ?? '').trim().length > 0 && (
                    <ThinkingBlock text={item.thinking ?? ''} live={Boolean(item.pending)} />
                  )}
                  {item.role === 'assistant' && item.content ? (
                    <div className="message-body assistant">
                      <Markdown text={item.content} />
                    </div>
                  ) : (
                    <div className="message-body">
                      {item.content || (item.pending || (item.attachments?.length ?? 0) > 0 ? '' : '—')}
                    </div>
                  )}
                  {item.role === 'assistant' &&
                    item.mode === 'plan' &&
                    !item.pending &&
                    !streamingId &&
                    item.content.trim().length > 0 && (
                      <div className="plan-actions">
                        <button
                          className="primary small"
                          onClick={() => {
                            setMode('build')
                            void send(
                              t("Il piano qui sopra va bene: implementalo ora. Applica le modifiche una alla volta e verifica con test/build quando possibile."),
                              'build'
                            )
                          }}
                        >
                          {t("▶ Esegui il piano")}</button>
                        <span className="muted small">{t("passa in Costruisci e applica le modifiche")}</span>
                      </div>
                    )}
                  {item.error && (
                    <div className="message-error retryable">
                      <span>{item.error}</span>
                      {item.role === 'assistant' && sessionId && !item.pending && !streamingId && (
                        <button
                          className="ghost small retry-failed"
                          title={t("Riprova")}
                          onClick={() => void retryFailed(item.id)}
                        >
                          ↻ {t("Riprova")}
                        </button>
                      )}
                    </div>
                  )}
                  {item.meta && <div className="message-meta">{item.meta}</div>}
                </article>
              ))}
            </div>
          )}

        </main>

        {showJump && (
          <button
            className="jump-bottom"
            onClick={() => {
              stickToBottom.current = true
              setShowJump(false)
              scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: 'smooth' })
            }}
            title={t("Torna all'ultimo messaggio")}
            aria-label={t("Torna all'ultimo messaggio")}
          >
            ↓
          </button>
        )}

        <footer
          className={`composer ${dragging ? 'dragging' : ''}`}
          onDragOver={(event) => {
            if (!event.dataTransfer.types.includes("Files")) return
            event.preventDefault()
            setDragging(true)
          }}
          onDragLeave={(event) => {
            if (event.currentTarget.contains(event.relatedTarget as Node)) return
            setDragging(false)
          }}
          onDrop={(event) => {
            event.preventDefault()
            setDragging(false)
            void addFiles([...event.dataTransfer.files])
          }}
        >
          {attachments.length > 0 && (
            <div className="attachment-chips">
              {attachments.map((item) => (
                <div key={item.localId} className={`chip ${item.kind}`}>
                  {item.kind === 'image' ? (
                    <img className="chip-thumb" src={item.data} alt={item.name} />
                  ) : (
                    <span className="chip-icon">▤</span>
                  )}
                  <span className="chip-body">
                    <span className="chip-name">{item.name}</span>
                    <span className="chip-size">{formatBytes(item.size)}</span>
                  </span>
                  <button
                    className="chip-remove"
                    title={t("Rimuovi allegato")}
                    onClick={() => removeAttachment(item.localId)}
                  >
                    ✕
                  </button>
                </div>
              ))}
            </div>
          )}

          {attachError && <div className="composer-error">{attachError}</div>}

          <textarea
            ref={inputRef}
            value={input}
            onChange={(event) => setInput(event.target.value)}
            onKeyDown={onKeyDown}
            onPaste={(event) => {
              const files = [...event.clipboardData.files]
              if (files.length > 0) {
                event.preventDefault()
                void addFiles(files)
              }
            }}
            placeholder={
              modelKey
                ? t("Scrivi cosa vuoi ottenere, con le tue parole…  (Invio invia, Shift+Invio va a capo, trascina file o incolla immagini)")
                : t("Prima scegli un modello nella barra in alto…")
            }
            rows={3}
            disabled={!modelKey || loadingSession}
          />
          {(context || contextNotice) && (
            <div className="composer-context">
              {context && (
                <span
                  className={`ctx-badge ${context.compacted ? 'compacted' : ''}`}
                  title={t("Il prossimo turno invia {0} token su un budget di {1}. Contesto salvato: {2} token in {3} messaggi.", [context.tokens, context.budget, context.totalTokens, context.messages])}
                >
                  {t("contesto")}{' '}{formatTokens(context.tokens)} / {formatTokens(context.budget)}
                  {context.compacted ? t(" · da {0}", [formatTokens(context.totalTokens)]) : ''}
                </span>
              )}
              {context?.compacted && (
                <button
                  className="ghost small"
                  onClick={() => void compactContext()}
                  disabled={contextBusy}
                  title={t("Sostituisce il contesto salvato con un riepilogo dei turni più vecchi. La chat e i file restano completi.")}
                >
                  {contextBusy ? t("Compatto…") : t("Compatta")}
                </button>
              )}
              {contextNotice && <span className="ctx-notice">{contextNotice}</span>}
            </div>
          )}
          <div className="composer-actions">
            <input
              ref={fileInputRef}
              type={t("file")}
              multiple
              hidden
              onChange={(event) => {
                void addFiles([...(event.target.files ?? [])])
                event.target.value = ''
              }}
            />
            <button
              className="ghost attach-button"
              title={t("Allega immagini o documenti")}
              onClick={() => fileInputRef.current?.click()}
              disabled={!modelKey || loadingSession}
            >
              {t("+ Allega")}</button>
            <span className="muted small">
              {selectedModel
                ? t("{0} · {1} · {2}k contesto", [selectedModel.caps.tools ? t("strumenti") : t("senza strumenti"), selectedModel.caps.vision ? t("immagini") : t("solo testo"), Math.round(selectedModel.caps.contextWindow / 1024)])
                : t("nessun modello")}
            </span>
            {streamingId && (
              <div
                className={`working-mini ${runningSubagents.length > 0 ? 'with-team' : ''}`}
                title={
                  runningSubagents.length > 0
                    ? t("Charlie supervisiona {0} subagent{1}", [runningSubagents.length, runningSubagents.length === 1 ? 'e' : 'i'])
                    : t("Charlie sta lavorando")
                }
              >
                {runningSubagents.length > 0 ? (
                  <MascotTeam
                    width={runningSubagents.length > 1 ? 120 : 84}
                    members={runningSubagents.map((run) => {
                      const member = shownTeamAgents.find(
                        (agent) => agent.name === run.name || agent.id === run.name
                      )
                      return {
                        id: run.agentId,
                        label: run.description,
                        ...(member ? { look: resolveLook(member.mascot) } : {})
                      }
                    })}
                  />
                ) : (
                  <MascotDesk width={58} mood="thinking" />
                )}
              </div>
            )}
            {streamingId ? (
              <button className="danger" onClick={() => void stop()}>
                {t("Ferma")}
              </button>
            ) : (
              <button
                className="primary"
                onClick={() => void send()}
                disabled={(!input.trim() && attachments.length === 0) || !modelKey}
              >
                {t("Invia")}</button>
            )}
          </div>
        </footer>
      </div>

      {permission && (
        <PermissionModal request={permission.request} onDecide={(decision) => void decidePermission(decision)} />
      )}

      {wizardOpen && (
        <SetupWizard
          providers={providers}
          language={info?.language ?? 'en'}
          onChangeLanguage={changeLanguage}
          onSetKey={wizardSetKey}
          onToggleProvider={wizardToggle}
          onAddProvider={wizardAddProvider}
          {...(wizardPath ? { initialPath: wizardPath } : {})}
          onClose={() => {
            setWizardOpen(false)
            setWizardPath(undefined)
            void refreshRouters()
          }}
        />
      )}

      {teamPreview && (
        <div className="overlay team-overlay" onClick={() => setTeamPreview(false)}>
          <div className="team-preview" onClick={(event) => event.stopPropagation()}>
            <div className="team-preview-head">
              <div>
                <h2>{t("La squadra di Charlie")}</h2>
                <p className="muted small">
                  {t("Compare quando l’agente delega con")}{' '}<code>task</code>{t(": Charlie in piedi supervisiona, i subagenti scrivono al computer. Con «Squadra» attivo lo chiedi a ogni turno.")}</p>
              </div>
              <button className="ghost small" onClick={() => setTeamPreview(false)}>
                ✕
              </button>
            </div>
            <MascotTeam
              width={720}
              members={
                shownTeamAgents.length > 0
                  ? shownTeamAgents.map((agent, index) => ({
                      id: agent.id,
                      label: agent.name,
                      look: resolveLook(agent.mascot, index)
                    }))
                  : [
                      { id: 'demo-1', label: 'esplora' },
                      { id: 'demo-2', label: 'implementa' },
                      { id: 'demo-3', label: 'verifica' },
                      { id: 'demo-4', label: 'documenta' }
                    ]
              }
            />
            <div className="team-preview-foot">
              <span className="muted small">
                {selectedTeam
                  ? t("Squadra attiva: {0} · {1}", [selectedTeam.name, selectedTeam.scope === 'project' ? 'questo progetto' : 'tutti i progetti'])
                  : shownTeamAgents.length > 0
                    ? t("La tua squadra: {0}", [shownTeamAgents.map((agent) => agent.name).join(' · ')])
                    : t("Un subagente = un contesto separato: legge, lavora e riporta. Charlie integra.")}
              </span>
              <div className="tw-foot-actions">
                <button
                  className="ghost"
                  onClick={() => {
                    setTeamPreview(false)
                    setTeamWizardTarget(undefined)
                    setTeamWizardOpen(true)
                  }}
                >
                  {t("Costruisci squadra")}</button>
                <button
                  className="primary"
                  onClick={() => {
                    setTeamMode(true)
                    setTeamPreview(false)
                  }}
                >
                  {t("Attiva Squadra")}</button>
              </div>
            </div>
          </div>
        </div>
      )}

      {changesOpen && workspace && (
        <ChangesPanel workspace={workspace} onClose={() => setChangesOpen(false)} />
      )}

      {workbenchOpen && workspace && (
        <WorkbenchPanel workspace={workspace} onClose={() => setWorkbenchOpen(false)} />
      )}

      {projectWizard && (
        <ProjectWizard workspace={projectWizard} onClose={() => setProjectWizard(null)} />
      )}

      {settingsOpen && (
        <SettingsDrawer
          onClose={() => setSettingsOpen(false)}
          info={info}
          language={info?.language ?? 'en'}
          onChangeLanguage={changeLanguage}
          {...(workspace ? { workspace } : {})}
          providers={providers}
          onProviders={setProviders}
          onCatalogChanged={() => void refreshModels()}
          onOpenWizard={(path) => {
            setWizardPath(path)
            setSettingsOpen(false)
            setWizardOpen(true)
          }}
          onOpenProjectWizard={(path) => {
            setSettingsOpen(false)
            setProjectWizard(path)
          }}
          onOpenTeamWizard={() => {
            setSettingsOpen(false)
            setTeamWizardTarget(undefined)
            setTeamWizardOpen(true)
          }}
          onEditTeam={(key) => {
            setSettingsOpen(false)
            setTeamWizardTarget(key)
            setTeamWizardOpen(true)
          }}
          onCheckUpdates={() => void checkUpdates()}
          updateCheck={updateCheck}
          onError={setFatal}
        />
      )}

      {teamWizardOpen && (
        <TeamWizard
          {...(teamWizardTarget ? { initialTeamKey: teamWizardTarget } : {})}
          onClose={() => {
            setTeamWizardOpen(false)
            setTeamWizardTarget(undefined)
            void refreshTeam()
          }}
        />
      )}

      {guideOpen && (
        <GuideModal
          onClose={() => setGuideOpen(false)}
          hasWorkspace={Boolean(workspace)}
          hasModel={models.length > 0}
        />
      )}
    </div>
  )
}
