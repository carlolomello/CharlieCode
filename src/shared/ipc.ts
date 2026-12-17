import type {
  CliFinding,
  CliIntrospection,
  IncomingAttachment,
  SubagentRole,
  TeamAgentDraft,
  TeamMascot
} from '../engine/types'

export type { SubagentRole, TeamAgentDraft, TeamMascot }
import type { Session, SessionSummary } from '../engine/session-types'
import type {
  RemotePairingStart,
  RemoteSettingsPatch,
  RemoteStatus
} from './remote'

export type { CliIntrospection }
import type {
  CatalogError,
  CliProfile,
  ContextStats,
  EffortLevel,
  EngineEvent,
  Language,
  ExternalWorkerConfig,
  FileDiff,
  ModelEntry,
  PermissionDecision,
  PermissionRequest
} from '../engine/types'

export interface AppInfo {
  version: string
  language: Language
  platform: string
  configDir: string
  configPath: string
  credentialsPath: string
  electron: string
  workspacePath?: string
  recentWorkspaces: string[]
  defaultModel?: string
  effort: EffortLevel
  /** Backup path when a corrupt config was recovered at startup. */
  configRecovered?: string
}

export interface ModelsResponse {
  models: ModelEntry[]
  errors: CatalogError[]
  defaultModel?: string
}

export interface ProviderStatus {
  id: string
  label: string
  baseUrl: string
  kind: 'router' | 'direct'
  enabled: boolean
  hasKey: boolean
  keyHint: string
  keySource: 'env' | 'credentials' | 'none'
  showAllModels: boolean
  /** Where to get a key, when the provider publishes one. */
  docs?: string
  /** Ships with a free tier. */
  free?: boolean
}

export interface ChatStartPayload {
  requestId: string
  /** Omit for a brand new conversation; the main process creates one. */
  sessionId?: string
  userMessageId: string
  assistantMessageId: string
  modelKey: string
  /** Only the new turn: history lives in the session on disk. */
  text: string
  effort?: EffortLevel
  /** Split this turn across parallel `task` subagents. */
  team?: boolean
  /** Team to delegate to (`scope:id` from `routing().teams`); omitted = auto. */
  teamId?: string
  maxOutputTokens?: number
  workspacePath?: string
  /** Free chat without a project: tools see the CharlieCode config folder. */
  chatOnly?: boolean
  /**
   * Retry a failed assistant turn in the same session: no new user message,
   * history starts from the last user request and the failed message is
   * replaced by the new answer.
   */
  retry?: boolean
  /** `plan` explores read-only; `build` can write. Defaults to build. */
  mode?: 'plan' | 'build'
  /** Images (data URL) and documents (raw text) attached to this turn. */
  attachments?: IncomingAttachment[]
}

export interface AddProviderPayload {
  id: string
  label: string
  baseUrl: string
  kind: 'router' | 'direct'
}

/** A local runtime CharlieCode can detect, launch and talk to. */
export interface LocalRuntime {
  id: 'freellmapi' | 'ollama'
  label: string
  running: boolean
  installed: boolean
  /** Base URL to use when it is running, e.g. http://localhost:31415/v1 */
  baseUrl: string
  hint: string
}

export interface DetectedLocal {
  id: string
  label: string
  baseUrl: string
  models?: number
  needsKey: boolean
  docs?: string
  startCommand?: string
  container?: string
}

export interface RoutersStatus {
  freellmapi: LocalRuntime
  ollama: LocalRuntime
  /** Every local OpenAI-compatible endpoint that answered right now. */
  detected: DetectedLocal[]
  docker: boolean
}

export interface ChatStartResult {
  ok: boolean
  error?: string
  sessionId?: string
}

export interface ChatEventEnvelope {
  requestId: string
  event: EngineEvent
}

export interface ChatSessionEnvelope {
  requestId: string
  sessionId: string
  title: string
  updatedAt: string
}

export interface PermissionEnvelope {
  requestId: string
  request: PermissionRequest
}

/**
 * A self-update the user accepted at startup. The question itself is asked in
 * the main process; the renderer only shows the progress of the download and
 * the outcome, so a slow connection is visible instead of silent.
 */
export type UpdateStatus =
  | { state: 'downloading'; version: string; received: number; total: number }
  | { state: 'installing'; version: string }
  | { state: 'error'; version?: string; message: string; url?: string }

/**
 * A command from the native application menu. One list for macOS and
 * Windows/Linux, so an item cannot exist on only one platform.
 */
export type AppCommand =
  | 'settings'
  | 'new-chat'
  | 'search-chats'
  | 'open-project'
  | 'check-updates'
  | 'about'

/** Outcome of a check the user asked for from the drawer. */
export interface UpdateCheckResult {
  state: 'up-to-date' | 'offered' | 'declined' | 'unavailable'
  version?: string
  message?: string
}

export interface CharlieCodeApi {
  info(): Promise<AppInfo>
  setLanguage(language: Language): Promise<AppInfo>
  models(): Promise<ModelsResponse>

  pickWorkspace(): Promise<{ path?: string }>
  useWorkspace(path: string): Promise<{ path?: string }>
  /** Drops a project from the recent list. The folder and its chats stay. */
  forgetWorkspace(path: string): Promise<{ recentWorkspaces: string[] }>
  openWorkspace(): Promise<void>
  /** Read-only browsing of the open project, for the Code tab. */
  workspaceTree(workspace: string, path?: string): Promise<WorkspaceDirListing>
  workspaceFile(workspace: string, path: string): Promise<WorkspaceFile>

  providers(): Promise<ProviderStatus[]>
  setProviderKey(providerId: string, apiKey: string): Promise<ProviderStatus[]>
  toggleProvider(providerId: string, enabled: boolean): Promise<ProviderStatus[]>
  setProviderShowAllModels(providerId: string, showAll: boolean): Promise<ProviderStatus[]>
  addProvider(payload: AddProviderPayload): Promise<ProviderStatus[]>
  openGlobalAgents(): Promise<void>

  routers(): Promise<RoutersStatus>
  launchRuntime(id: 'freellmapi' | 'ollama'): Promise<boolean>
  openExternal(url: string): Promise<void>

  listSessions(): Promise<SessionSummary[]>
  loadSession(id: string): Promise<Session | null>
  deleteSession(id: string): Promise<boolean>
  renameSession(id: string, title: string): Promise<Session | null>
  /** Tokens used by the next turn, its budget, and whether it is compacted. */
  contextStats(sessionId: string, modelKey?: string): Promise<ContextStats>
  /** Replaces the stored model context with a compacted version. */
  compactContext(sessionId: string, modelKey?: string): Promise<ContextStats>

  startChat(payload: ChatStartPayload): Promise<ChatStartResult>
  stopChat(requestId: string): Promise<void>
  /**
   * Stops one running subagent, leaving the rest of the turn alive. False when
   * the worker already ended, which is a late click, not an error.
   */
  cancelSubagent(requestId: string, agentId: string): Promise<boolean>
  /**
   * Runs a failed subagent again while its turn is still running. Same agent
   * id, so the card is reused. False when the worker is unknown or busy.
   */
  retrySubagent(requestId: string, agentId: string): Promise<boolean>
  onChatEvent(callback: (envelope: ChatEventEnvelope) => void): () => void
  onChatSession(callback: (envelope: ChatSessionEnvelope) => void): () => void
  onPermission(callback: (envelope: PermissionEnvelope) => void): () => void
  /** A provider or CLI profile changed: the picker should reload. */
  onModelsChanged(callback: () => void): () => void
  /** The agent changed the app configuration: refresh providers, plugins and routing. */
  onConfigChanged(callback: () => void): () => void
  /** Progress of a self-update accepted at startup. */
  onUpdateStatus(callback: (status: UpdateStatus) => void): () => void
  /** Commands from the native application menu (macOS, Windows and Linux). */
  onAppCommand(callback: (command: AppCommand) => void): () => void
  /** Asks the repository again; the dialog and the banner belong to main. */
  checkForUpdates(): Promise<UpdateCheckResult>
  respondPermission(permissionId: string, decision: PermissionDecision): Promise<void>

  openConfigDir(): Promise<void>
  autoApprove(): Promise<{ tools: string[]; commands: string[] }>
  setAutoApprove(payload: { tool?: string; command?: string; remove?: boolean }): Promise<{
    tools: string[]
    commands: string[]
  }>

  plugins(): Promise<PluginStatus[]>
  setPluginEnabled(id: string, enabled: boolean): Promise<PluginStatus[]>
  /** Installs a user plugin from a git repository that has a plugin.json at its root. */
  installPlugin(payload: {
    url: string
    target: 'global' | 'project'
  }): Promise<PluginStatus[]>
  /** Writes a plugin template the user can edit, in the chosen folder. */
  createPlugin(payload: {
    name: string
    description?: string
    command?: string
    target: 'global' | 'project'
  }): Promise<PluginStatus[]>
  removePlugin(payload: { dir: string; source: 'project' | 'global' }): Promise<PluginStatus[]>
  openPluginsDir(target: 'global' | 'project'): Promise<void>
  /** Runs the setup advisor on the current project (also available as a tool). */
  suggestSetup(): Promise<string>
  /** Opens the project memory file, creating it if needed. */
  openProjectMemory(): Promise<string | null>

  onboardingFacts(workspace: string): Promise<OnboardingFacts>
  onboardingPreview(payload: {
    workspace: string
    answers: OnboardingAnswers
  }): Promise<OnboardingPlan>
  onboardingApply(payload: {
    workspace: string
    apply: OnboardingApplyPayload
  }): Promise<OnboardingResult>
  onboardingSkip(workspace: string): Promise<void>

  changes(workspace: string): Promise<WorkspaceChanges>
  /** `git init` in an existing project folder; returns the fresh status. */
  initRepository(workspace: string): Promise<WorkspaceChanges>
  changeDiff(payload: { workspace: string; path: string }): Promise<FileDiff>
  revertChange(payload: { workspace: string; change: WorkspaceChange }): Promise<WorkspaceChanges>
  /** Opens a file of the project in the user's editor. */
  openFile(payload: { workspace: string; path: string }): Promise<void>

  skills(): Promise<SkillInfo[]>
  installSkill(payload: { url: string; target: 'global' | 'project' }): Promise<SkillInfo[]>
  removeSkill(payload: { dir: string; source: 'global' | 'project' }): Promise<SkillInfo[]>
  openSkillsDir(target: 'global' | 'project'): Promise<void>

  /** CLI profiles the user defined, plus the configured worker. */
  cliProfiles(): Promise<CliProfilesStatus>
  /** Optional per-role routing for `task` subagents. */
  routing(): Promise<RoutingStatus>
  /** Creates the routing template if missing and opens it in the editor. */
  openRouting(): Promise<RoutingStatus>
  /** Saves the team built by the wizard (yaml + agent .md files). */
  saveTeam(payload: TeamSavePayload): Promise<RoutingStatus>
  /** Deletes one team and the `.md` files only it used. */
  deleteTeam(payload: { scope: TeamScope; id: string }): Promise<RoutingStatus>
  /** Finds commands on this machine while the user types a name. */
  searchCliCommands(query: string): Promise<CliCommandMatch[]>
  /** Reads the CLI's own `--help` and proposes a profile for it. */
  introspectCli(command: string, args?: string[]): Promise<CliIntrospection>
  /** Creates or replaces a profile. The whole list comes back. */
  saveCliProfile(profile: unknown): Promise<CliProfilesStatus>
  deleteCliProfile(id: string): Promise<CliProfilesStatus>
  /** The exact argv that would be spawned, before saving anything. */
  previewCliProfile(payload: CliPreviewPayload): Promise<CliPreview>
  /** Runs a tiny prompt through the CLI, to prove it works before relying on it. */
  testCliProfile(payload: { id: string; model?: string }): Promise<CliTestResult>
  cliProfileModels(id: string, force?: boolean): Promise<string[]>
  /**
   * Connects a CLI from the command that starts it: reads its help, discovers
   * the model list and saves the profile. Reconnecting keeps the user's edits.
   */
  connectCli(payload: { command: string; label?: string }): Promise<CliConnectReport>
  setCliWorker(worker: ExternalWorkerConfig | null): Promise<CliProfilesStatus>

  /** Remote work: outbound relay, pairing and paired phones. */
  remoteStatus(): Promise<RemoteStatus>
  remoteUpdate(patch: RemoteSettingsPatch): Promise<RemoteStatus>
  remotePairingStart(): Promise<RemotePairingStart>
  remoteRevokeDevice(id: string): Promise<RemoteStatus>
  onRemoteChanged(callback: (status: RemoteStatus) => void): () => void
}

/* ------------------------------ agent CLIs ------------------------------ */

export interface CliProfileInfo {
  profile: CliProfile
  /** Resolved command on this machine, when found. */
  path?: string
  available: boolean
}

/** One executable found while searching for a CLI name. */
export interface CliCommandMatch {
  name: string
  path: string
  /** `--version` first line, when the binary answered quickly. */
  version?: string
}

export interface CliConnectReport {
  /** The saved profile; also present in `status.profiles`. */
  profile: CliProfile
  /** Resolved executable. */
  path: string
  version?: string
  helpRead: boolean
  findings: CliFinding[]
  warnings: string[]
  /** Models the CLI printed, ready for the picker. */
  models: string[]
  /** The command that produced the list, for troubleshooting. */
  modelsCommand?: string
  /** An existing profile was reused instead of created. */
  existing: boolean
  status: CliProfilesStatus
}

export interface CliProfilesStatus {
  profiles: CliProfileInfo[]
  /** Files that could not be parsed, with the reason. Never silently deleted. */
  errors: { file: string; message: string }[]
  /** The CLI currently used for `task` subagents, if the user chose one. */
  worker?: ExternalWorkerConfig
}

export type TeamScope = 'global' | 'project'

export interface RoutingStatus {
  enabled: boolean
  roles: { role: string; modelKey: string; effort?: EffortLevel }[]
  /** Agents of the active/effective team, kept for previews and badges. */
  agents: TeamAgentStatus[]
  /** Global teams plus this project's teams; no other project's team here. */
  teams: TeamStatus[]
  /** File that was read, when it exists. */
  source?: string
  /** Parse or validation problem; routing stays off. */
  error?: string
}

export interface TeamStatus {
  /** Stable selection key: `global:<id>` or `project:<id>`. */
  key: string
  id: string
  name: string
  scope: TeamScope
  enabled: boolean
  agents: TeamAgentStatus[]
  /** Team-level orchestration brief, relative to `.charliecode/`. */
  instructionsFile?: string
  /** Content of the orchestration brief, when one exists. */
  instructions?: string
  source?: string
  workspace?: string
}

export interface TeamAgentStatus {
  id: string
  name: string
  role: SubagentRole
  modelKey?: string
  effort?: EffortLevel
  skills: string[]
  instructionsFile?: string
  instructions?: string
  mascot?: TeamMascot
}

export interface TeamSavePayload {
  enabled: boolean
  agents: TeamAgentDraft[]
  /** Existing team id to update; omitted = create a new team. */
  teamId?: string
  /** Display name of the team. */
  name?: string
  /** Target file; omitted = the project when one is open, else global. */
  scope?: TeamScope
  /** Team-level orchestration brief, saved as `teams/<id>.md`. */
  instructions?: string
  /**
   * Model of the main agent (the one the user talks to), saved as the app
   * default for new chats. Omitted = leave it as is; null/empty = clear it.
   */
  leadModel?: string | null
}

export interface CliPreviewPayload {
  profile: unknown
  model?: string
  plan?: boolean
  auto?: boolean
}

export interface CliPreview {
  command: string
  argv: string[]
  /** Readable one-liner shown in the panel. */
  display: string
  promptMode: 'arg' | 'stdin'
}

export interface CliTestResult {
  ok: boolean
  text?: string
  ms: number
  error?: string
  /** The resolved command, for troubleshooting. */
  command?: string
}

export type PluginSource = 'builtin' | 'project' | 'global'

export interface PluginStatus {
  /** For a user plugin this is the configuration key (`user:<slug>`). */
  id: string
  name: string
  tagline: string
  description: string
  /** Tools the plugin contributes, by the name the model calls. */
  tools: string[]
  enabled: boolean
  /** Shipped with the app, or a folder the user wrote or installed. */
  source: PluginSource
  /** Folder of a user plugin, used to open or remove it. */
  dir?: string
  /** A manifest that cannot be used: shown instead of pretending it works. */
  error?: string
}

export type SkillSource = 'project' | 'global'

/* ------------------------------ onboarding ------------------------------ */

export interface OnboardingFacts {
  workspace: string
  languages: string[]
  packageManager?: string
  commands: string[]
  files: number
  truncated: boolean
  isGit: boolean
  agentsFile?: string
  hasMemory: boolean
  skillCount: number
  /** No instructions file and the wizard was never dismissed for this project. */
  needsOnboarding: boolean
}

export interface OnboardingAnswers {
  /** Free text: what the project is about, in the user's own words. */
  summary: string
  /** Free-form tags typed by the user (legacy ids such as `web` still map to labels). */
  kinds: string[]
}

export type SkillOrigin = 'generated' | 'catalog'

export interface SkillDraft {
  id: string
  name: string
  description: string
  body: string
  origin: SkillOrigin
  /** Commands in the body that deserve a second look before installing. */
  warnings: string[]
}

export interface OnboardingPlan {
  agentsMdPath: string
  agentsMd: string
  /** True when an instructions file already exists: the wizard shows a diff. */
  agentsMdExists: boolean
  skills: SkillDraft[]
  autoApproveCommands: string[]
}

export interface OnboardingApplyPayload {
  answers: OnboardingAnswers
  writeAgentsMd: boolean
  /** User-edited text. The renderer may change prose; it cannot choose paths. */
  agentsMd: string
  skillIds: string[]
  autoApproveCommands: string[]
}

export interface OnboardingResult {
  written: string[]
  skipped: string[]
  skills: SkillInfo[]
  autoApprove: string[]
}

/* ------------------------------- changes -------------------------------- */

export type ChangeStatus = 'modified' | 'added' | 'deleted' | 'renamed' | 'untracked'

export interface WorkspaceChange {
  /** Repository-relative path. */
  path: string
  displayPath: string
  status: ChangeStatus
  added: number
  removed: number
  /** The change is already in the index (not just the working tree). */
  staged: boolean
  /** Previous path, for renames. */
  from?: string
  /** Counts are meaningless for binaries. */
  binary?: boolean
}

export interface WorkspaceEntry {
  name: string
  /** Path relative to the project, `/` separated. */
  path: string
  dir: boolean
  size?: number
}

export interface WorkspaceDirListing {
  entries: WorkspaceEntry[]
  /** The folder has more entries than the panel shows. */
  truncated?: boolean
}

export interface WorkspaceFile {
  path: string
  text: string
  size: number
  /** Only the first 200 kB are sent. */
  truncated?: boolean
  /** Not text: the panel says so instead of showing mojibake. */
  binary?: boolean
}

export interface WorkspaceChanges {
  workspace: string
  /** False when the folder is not a git repository: the panel says so. */
  git: boolean
  branch?: string
  changes: WorkspaceChange[]
  /** The list was capped; there are more files than we show. */
  truncated?: boolean
  /** package.json scripts that start a dev server. */
  previewScripts: string[]
  /** Best guess at the URL the project serves. */
  previewUrl?: string
}

/**
 * Lives here rather than in the engine because the renderer type-checks this
 * file without Node types; importing the engine would drag `node:fs` into the
 * web project.
 */
export interface SkillInfo {
  /** Slug used by the `skill` tool, unique across both directories. */
  id: string
  name: string
  description: string
  source: SkillSource
  /** Absolute path of SKILL.md, for "open in editor". */
  path: string
  /** Directory that holds the skill, removed when the user uninstalls it. */
  dir: string
}
