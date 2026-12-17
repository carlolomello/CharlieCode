import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { dirname, join, normalize, sep } from 'node:path'
import { parse, stringify } from 'yaml'
import type {
  EffortLevel,
  MascotAccessory,
  MascotHair,
  MascotHairStyle,
  MascotShirt,
  MascotSkin,
  SubagentRole,
  TeamAgentDraft,
  TeamMascot
} from './types'
import { writeFileAtomic } from './atomic-write'
import { tr } from './i18n'

export type {
  MascotAccessory,
  MascotHair,
  MascotHairStyle,
  MascotShirt,
  MascotSkin,
  SubagentRole,
  TeamAgentDraft,
  TeamMascot
}

/**
 * Optional per-role routing and the configurable agent team for `task`
 * subagents.
 *
 * The file is opt-in and lives in the project (`.charliecode/routing.yaml`) or,
 * as a fallback, in `~/.charliecode/routing.yaml`. No model call, no guessing:
 * a role or agent either has a valid route or it does not. Invalid entries are
 * reported and ignored; they never break a turn.
 *
 * Two shapes coexist in the same file:
 *  - `roles:` the three built-in behaviours (explorer/reviewer/implementer);
 *  - `agents:` a free team built by the user: id, name, behaviour, model,
 *    skills, a markdown file with instructions and a mascot look. The team
 *    wizard writes this section and the `.charliecode/agents/<id>.md` files.
 */

export const SUBAGENT_ROLES: SubagentRole[] = ['explorer', 'reviewer', 'implementer']

export const ROUTING_DIR = '.charliecode'
export const ROUTING_FILE = 'routing.yaml'
/** Folder (inside `.charliecode/`) where the wizard writes each agent's `.md`. */
export const TEAM_AGENTS_DIR = 'agents'
/** Folder (inside `.charliecode/`) for team-level orchestration instructions. */
export const TEAM_INSTRUCTIONS_DIR = 'teams'

export interface RoleRoute {
  /** A native model key (`provider::model`) or a CLI key (`cli:<profile>`). */
  modelKey: string
  effort?: EffortLevel
}

/* ------------------------------------------------------------------ */
/* team agents and their mascot                                        */
/* ------------------------------------------------------------------ */

const SKINS: MascotSkin[] = ['skin', 'skin2', 'skin3', 'skin4', 'skin5']
const HAIRS: MascotHair[] = ['hair', 'hair2', 'hair3']
const SHIRTS: MascotShirt[] = ['shirt', 'shirt2', 'shirt3', 'shirt4']
const HAIR_STYLES: MascotHairStyle[] = ['short', 'buzz', 'curly', 'bun', 'straight']
const ACCESSORIES: MascotAccessory[] = ['none', 'bindi', 'turban', 'conical', 'wrap']

export interface TeamAgent {
  /** Slug the model passes to `task`; also the `.md` file name. */
  id: string
  /** Display name shown on the card and in the subagent header. */
  name: string
  /** Behaviour: explorer/reviewer are read-only, implementer can write. */
  role: SubagentRole
  /** Native or CLI model key; absent means "use the fallback chain". */
  modelKey?: string
  effort?: EffortLevel
  /** Skill ids this agent is told about and allowed to load. Empty = all. */
  skills: string[]
  /** Markdown file relative to `.charliecode/` (e.g. `agents/analista.md`). */
  instructionsFile?: string
  /** File content loaded by `readRouting`, added to the subagent prompt. */
  instructions?: string
  mascot?: TeamMascot
}

export type TeamScope = 'global' | 'project'

/** A named group of agents. Global teams live in the home routing file;
 * project teams live in the project's own file and never leak to other projects. */
export interface Team {
  id: string
  name: string
  enabled: boolean
  agents: TeamAgent[]
  scope: TeamScope
  /** Project folder of a project team; never stored in the YAML. */
  workspace?: string
  /** Absolute path of the routing file this team came from. */
  source?: string
  /** Team-level orchestration brief, relative to `.charliecode/`. */
  instructionsFile?: string
  /** File content loaded by `readRouting`, given to the lead as the team brief. */
  instructions?: string
}

export interface RoutingConfig {
  enabled: boolean
  roles: Partial<Record<SubagentRole, RoleRoute>>
  /** Free team configured by the user. Empty when only built-in roles exist. */
  agents: TeamAgent[]
  /** All teams in the file(s) that were read, each tagged with its scope. */
  teams: Team[]
  /** Team chosen for this turn (explicit key or first enabled one). */
  activeTeam?: Team
  /** Absolute path of the file that was read. */
  source?: string
  /** Parse or validation problem, shown in the UI. Routing stays off. */
  error?: string
}

const EFFORTS: EffortLevel[] = ['none', 'low', 'high', 'max']
const MAX_INSTRUCTIONS_CHARS = 8_000
const MAX_AGENTS = 12
const MAX_TEAMS = 20

export const EMPTY_ROUTING: RoutingConfig = { enabled: false, roles: {}, agents: [], teams: [] }

export const ROUTING_TEMPLATE = ("# Routing e squadra dei subagenti di CharlieCode.\n# Senza questo file, ogni subagente usa il modello principale (o la CLI worker).\n# Il modello può essere un modello nativo (\"provider::model\") o una CLI\n# (\"cli:<profilo>\" oppure \"cli:<profilo>::<modello>\").\nenabled: false\n\nroles:\n  explorer:\n    # Modello economico per cercare nel codice.\n    # model: provider::model\n    # effort: low\n  reviewer:\n    # model: provider::model\n  implementer:\n    # model: provider::model\n    # effort: high\n\n# Squadra personalizzata: aggiungila con il wizard \"Costruisci squadra\".\n# agents:\n#   - id: analista\n#     name: Analista\n#     role: reviewer\n#     model: provider::model\n#     effort: low\n#     skills: [code-review]\n#     instructions: agents/analista.md\n#     mascot:\n#       skin: skin3\n#       hairStyle: bun\n#       shirt: shirt3\n#       accessory: bindi\n")

function routingPath(workspace: string | undefined, home: string): string {
  if (workspace) return join(workspace, ROUTING_DIR, ROUTING_FILE)
  return join(home, ROUTING_DIR, ROUTING_FILE)
}

function projectRoutingPath(workspace: string): string {
  return join(workspace, ROUTING_DIR, ROUTING_FILE)
}

function homeRoutingPath(home: string): string {
  return join(home, ROUTING_DIR, ROUTING_FILE)
}

/** `scope:id`, the stable key the renderer uses to select a team. */
export function teamKey(team: { scope: TeamScope; id: string }): string {
  return `${team.scope}:${team.id}`
}

/** Stable slug for ids and file names: lowercase letters, digits, `-`, `_`, `.`. */
export function teamSlug(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48)
}

function pick<T extends string>(value: unknown, allowed: T[]): T | undefined {
  return typeof value === 'string' && allowed.includes(value as T) ? (value as T) : undefined
}

function parseMascot(value: unknown): TeamMascot | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined
  const raw = value as Record<string, unknown>
  const mascot: TeamMascot = {}
  const species = pick(raw.species, ['human', 'alien'] as const)
  if (species) mascot.species = species
  const skin = pick(raw.skin, SKINS)
  if (skin) mascot.skin = skin
  const hair = pick(raw.hair, HAIRS)
  if (hair) mascot.hair = hair
  const shirt = pick(raw.shirt, SHIRTS)
  if (shirt) mascot.shirt = shirt
  const hairStyle = pick(raw.hairStyle, HAIR_STYLES)
  if (hairStyle) mascot.hairStyle = hairStyle
  const accessory = pick(raw.accessory, ACCESSORIES)
  if (accessory) mascot.accessory = accessory
  return Object.keys(mascot).length > 0 ? mascot : undefined
}

function parseSkills(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  const seen = new Set<string>()
  for (const entry of value) {
    if (typeof entry !== 'string') continue
    const id = teamSlug(entry.trim())
    if (id) seen.add(id)
  }
  return [...seen].slice(0, 32)
}

/** Only a short relative path inside `.charliecode/`: an agent cannot point outside. */
function safeInstructionsFile(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  const raw = value.trim().replace(/\\/g, '/')
  if (!raw || raw.startsWith('/') || raw.includes('..') || raw.includes('\0')) return undefined
  const normalized = normalize(raw).split(sep).join('/')
  if (!normalized || normalized.startsWith('..') || !/\.(md|txt)$/i.test(normalized)) return undefined
  return normalized
}

function parseAgents(value: unknown, problems: string[]): TeamAgent[] {
  if (value === undefined) return []
  if (!Array.isArray(value)) {
    problems.push(tr("\"agents\" deve essere una lista."))
    return []
  }

  const agents: TeamAgent[] = []
  const seen = new Set<string>()
  for (const entry of value.slice(0, MAX_AGENTS)) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      problems.push(tr("Un agente deve essere una mappa."))
      continue
    }
    const raw = entry as Record<string, unknown>
    const name = typeof raw.name === 'string' ? raw.name.trim().slice(0, 80) : ''
    const id = teamSlug(typeof raw.id === 'string' && raw.id.trim() ? raw.id : name)
    if (!id) {
      problems.push(tr("Un agente non ha né id né nome validi."))
      continue
    }
    if (seen.has(id)) {
      problems.push(tr("Agente duplicato: \"{0}\".", [id]))
      continue
    }
    seen.add(id)

    const roleValue = raw.role === undefined ? 'explorer' : String(raw.role)
    if (!SUBAGENT_ROLES.includes(roleValue as SubagentRole)) {
      problems.push(tr("Agente \"{0}\": ruolo \"{1}\" sconosciuto (usa explorer, reviewer o implementer).", [id, roleValue]))
      continue
    }

    const modelKey = typeof raw.model === 'string' ? raw.model.trim() : ''
    let effort: EffortLevel | undefined
    if (raw.effort !== undefined) {
      if (typeof raw.effort === 'string' && EFFORTS.includes(raw.effort as EffortLevel)) {
        effort = raw.effort as EffortLevel
      } else {
        problems.push(tr("Agente \"{0}\": effort \"{1}\" non valido.", [id, String(raw.effort)]))
      }
    }

    const agent: TeamAgent = {
      id,
      name: name || id,
      role: roleValue as SubagentRole,
      skills: parseSkills(raw.skills)
    }
    if (modelKey) agent.modelKey = modelKey
    if (effort) agent.effort = effort
    const file = safeInstructionsFile(raw.instructions)
    if (file) agent.instructionsFile = file
    const mascot = parseMascot(raw.mascot)
    if (mascot) agent.mascot = mascot
    agents.push(agent)
  }
  return agents
}

function parseTeams(value: unknown[], problems: string[], scope: TeamScope): Team[] {
  const teams: Team[] = []
  const seen = new Set<string>()
  for (const entry of value.slice(0, MAX_TEAMS)) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      problems.push(tr("Una squadra deve essere una mappa."))
      continue
    }
    const raw = entry as Record<string, unknown>
    const name = typeof raw.name === 'string' ? raw.name.trim().slice(0, 80) : ''
    const id = teamSlug(typeof raw.id === 'string' && raw.id.trim() ? raw.id : name)
    if (!id) {
      problems.push(tr("Una squadra non ha né id né nome validi."))
      continue
    }
    if (seen.has(id)) {
      problems.push(tr("Squadra duplicata: \"{0}\".", [id]))
      continue
    }
    seen.add(id)
    const team: Team = {
      id,
      name: name || id,
      enabled: raw.enabled !== false,
      agents: parseAgents(raw.agents, problems),
      scope
    }
    const file = safeInstructionsFile(raw.instructions)
    if (file) team.instructionsFile = file
    teams.push(team)
  }
  return teams
}

async function hydrateAgents(base: string, agents: TeamAgent[]): Promise<TeamAgent[]> {
  if (agents.length === 0) return agents
  return Promise.all(
    agents.map(async (agent) => {
      if (!agent.instructionsFile) return agent
      const instructionPath = join(base, agent.instructionsFile)
      const text = await readFile(instructionPath, 'utf8').catch(() => '')
      const trimmed = text.trim()
      return trimmed
        ? { ...agent, instructions: trimmed.slice(0, MAX_INSTRUCTIONS_CHARS) }
        : agent
    })
  )
}

async function hydrateConfig(base: string, config: RoutingConfig): Promise<RoutingConfig> {
  const agents = await hydrateAgents(base, config.agents)
  const teams = await Promise.all(
    config.teams.map(async (team) => {
      const instructions = team.instructionsFile
        ? (await readFile(join(base, team.instructionsFile), 'utf8').catch(() => ''))
            .trim()
            .slice(0, MAX_INSTRUCTIONS_CHARS)
        : ''
      return {
        ...team,
        agents: await hydrateAgents(base, team.agents),
        ...(instructions ? { instructions } : {})
      }
    })
  )
  return { ...config, agents, teams }
}

async function readRoutingFile(
  path: string,
  scope: TeamScope,
  workspace?: string
): Promise<RoutingConfig | undefined> {
  if (!existsSync(path)) return undefined
  let source: string
  try {
    source = await readFile(path, 'utf8')
  } catch (error) {
    return {
      enabled: false,
      roles: {},
      agents: [],
      teams: [],
      source: path,
      error: error instanceof Error ? error.message : String(error)
    }
  }
  const parsed = parseRouting(source, path, scope)
  const hydrated = await hydrateConfig(dirname(path), parsed)
  return {
    ...hydrated,
    teams: hydrated.teams.map((team) => ({
      ...team,
      scope,
      source: path,
      ...(workspace ? { workspace } : {})
    }))
  }
}

/** Reads the first routing file that exists; a missing file is not an error. */
export async function readRouting(
  workspace: string | undefined,
  home: string
): Promise<RoutingConfig> {
  if (workspace) {
    const project = await readRoutingFile(projectRoutingPath(workspace), 'project', workspace)
    if (project) return project
  }
  const global = await readRoutingFile(homeRoutingPath(home), 'global')
  if (global) return global
  return { ...EMPTY_ROUTING, roles: {}, agents: [], teams: [] }
}

/**
 * Every team usable right now: the ones saved for this project and the global
 * ones. Teams of other projects are never read, so they cannot show up here.
 */
export async function listTeams(workspace: string | undefined, home: string): Promise<Team[]> {
  const global = await readRoutingFile(homeRoutingPath(home), 'global')
  const project = workspace
    ? await readRoutingFile(projectRoutingPath(workspace), 'project', workspace)
    : undefined
  return [...(project?.teams ?? []), ...(global?.teams ?? [])]
}

/**
 * Effective routing for one turn. An explicit team key (`scope:id`) wins;
 * otherwise the first enabled project team, then the first global team, then
 * the legacy single-team behaviour. Roles still come from the project file
 * when it exists, like before.
 */
export async function readRoutingForTeam(
  workspace: string | undefined,
  home: string,
  requested?: string
): Promise<RoutingConfig> {
  const global = await readRoutingFile(homeRoutingPath(home), 'global')
  const project = workspace
    ? await readRoutingFile(projectRoutingPath(workspace), 'project', workspace)
    : undefined
  const base = project ?? global
  if (!base) return { ...EMPTY_ROUTING, roles: {}, agents: [], teams: [] }

  const all = [...(project?.teams ?? []), ...(global?.teams ?? [])]
  const key = typeof requested === 'string' ? requested.trim() : ''
  let chosen: Team | undefined
  if (key) {
    const separator = key.indexOf(':')
    const scope = separator > 0 ? key.slice(0, separator) : ''
    const id = separator > 0 ? key.slice(separator + 1) : key
    chosen = all.find(
      (team) => team.id === id && (scope === 'global' || scope === 'project' ? team.scope === scope : true)
    )
  }
  if (!chosen) chosen = all.find((team) => team.enabled && team.agents.length > 0)
  if (chosen && chosen.agents.length > 0) {
    return { ...base, enabled: true, agents: chosen.agents, teams: all, activeTeam: chosen }
  }
  return { ...base, teams: all, ...(chosen ? { activeTeam: chosen } : {}) }
}

/** Pure parser: exported so the rules are testable without touching disk. */
export function parseRouting(
  source: string,
  path = ROUTING_FILE,
  scope: TeamScope = 'global'
): RoutingConfig {
  let data: unknown
  try {
    data = parse(source)
  } catch (error) {
    return {
      enabled: false,
      roles: {},
      agents: [],
      teams: [],
      source: path,
      error: tr("YAML non valido: {0}", [error instanceof Error ? error.message : String(error)])
    }
  }

  if (!data || typeof data !== 'object') {
    return {
      enabled: false,
      roles: {},
      agents: [],
      teams: [],
      source: path,
      error: tr("Il file non contiene una mappa YAML.")
    }
  }

  const root = data as Record<string, unknown>
  const enabled = root.enabled === true
  const roles: Partial<Record<SubagentRole, RoleRoute>> = {}
  const problems: string[] = []
  const rawRoles = root.roles

  if (rawRoles !== undefined && (typeof rawRoles !== 'object' || rawRoles === null)) {
    problems.push(tr("\"roles\" deve essere una mappa."))
  } else if (rawRoles) {
    for (const [name, value] of Object.entries(rawRoles as Record<string, unknown>)) {
      if (!SUBAGENT_ROLES.includes(name as SubagentRole)) {
        problems.push(tr("Ruolo sconosciuto: \"{0}\".", [name]))
        continue
      }
      if (!value || typeof value !== 'object') {
        problems.push(tr("Il ruolo \"{0}\" deve essere una mappa.", [name]))
        continue
      }

      const entry = value as Record<string, unknown>
      const modelKey = typeof entry.model === 'string' ? entry.model.trim() : ''
      if (!modelKey) {
        problems.push(tr("Il ruolo \"{0}\" non ha un campo \"model\".", [name]))
        continue
      }

      let effort: EffortLevel | undefined
      if (entry.effort !== undefined) {
        if (typeof entry.effort === 'string' && EFFORTS.includes(entry.effort as EffortLevel)) {
          effort = entry.effort as EffortLevel
        } else {
          problems.push(
            tr("Il ruolo \"{0}\" ha effort \"{1}\"; usa none, low, high o max.", [name, String(entry.effort)])
          )
          continue
        }
      }

      roles[name as SubagentRole] = { modelKey, ...(effort ? { effort } : {}) }
    }
  }

  const agents = parseAgents(root.agents, problems)
  const legacyTeam: Team[] =
    agents.length > 0
      ? [
          {
            id: 'default',
            name: scope === 'project' ? tr("Squadra del progetto") : tr("Squadra globale"),
            enabled: true,
            agents,
            scope
          }
        ]
      : []
  let teams: Team[] = []
  if (root.teams !== undefined && !Array.isArray(root.teams)) {
    problems.push(tr("\"teams\" deve essere una lista."))
  } else if (Array.isArray(root.teams)) {
    teams = parseTeams(root.teams, problems, scope)
  }
  if (teams.length > 0) {
    // Modern files list named teams; legacy flat agents become a team too so
    // nothing the user already wrote disappears on the next save.
    teams = [...teams, ...legacyTeam.filter((team) => !teams.some((entry) => entry.id === team.id))]
  } else {
    teams = legacyTeam
  }
  const effectiveAgents =
    agents.length > 0
      ? agents
      : (teams.find((team) => team.enabled && team.agents.length > 0)?.agents ?? [])
  const hasTeam = teams.some((team) => team.enabled && team.agents.length > 0)

  return {
    enabled: enabled && (Object.keys(roles).length > 0 || hasTeam),
    roles,
    agents: effectiveAgents,
    teams,
    source: path,
    ...(problems.length > 0 ? { error: problems.join(' ') } : {})
  }
}

/**
 * Creates the template on first use. Returns the file path; never overwrites a
 * file the user already edited.
 */
export async function ensureRoutingFile(
  workspace: string | undefined,
  home: string
): Promise<string> {
  const path = routingPath(workspace, home)
  if (existsSync(path)) return path
  await mkdir(dirname(path), { recursive: true })
  await writeFile(path, tr(ROUTING_TEMPLATE), 'utf8')
  return path
}

/* ------------------------------------------------------------------ */
/* saving the team from the wizard                                     */
/* ------------------------------------------------------------------ */

export interface TeamSaveInput {
  enabled: boolean
  agents: TeamAgentDraft[]
  /** Existing team id to update; omitted = create a new team. */
  id?: string
  /** Display name of the team; the id is derived from it when missing. */
  name?: string
  /** Target file; defaults to the project when one is open. */
  scope?: TeamScope
  /** Team-level orchestration instructions, saved as `teams/<id>.md`. */
  instructions?: string
}

export interface SaveTeamResult extends RoutingConfig {
  /** Absolute paths written by this save (the yaml and the agent `.md` files). */
  written: string[]
}

/**
 * Validates a payload that comes from the renderer. The wizard sends drafts;
 * only valid agents survive, with unique slugs, so a bad entry can never break
 * the file or a future turn.
 */
export function parseTeamInput(raw: unknown): TeamSaveInput {
  const root = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}
  const enabled = root.enabled === true
  const id = typeof root.teamId === 'string' && root.teamId.trim() ? teamSlug(root.teamId) : undefined
  const name =
    typeof root.name === 'string' && root.name.trim()
      ? root.name.trim().slice(0, 80)
      : undefined
  const scope = root.scope === 'global' || root.scope === 'project' ? root.scope : undefined
  const instructions =
    typeof root.instructions === 'string'
      ? root.instructions.slice(0, MAX_INSTRUCTIONS_CHARS)
      : ''
  const rawAgents = Array.isArray(root.agents) ? root.agents : []
  const agents: TeamAgentDraft[] = []
  const seen = new Set<string>()

  for (const entry of rawAgents.slice(0, MAX_AGENTS)) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue
    const item = entry as Record<string, unknown>
    const name = typeof item.name === 'string' ? item.name.trim().slice(0, 80) : ''
    const requestedId = typeof item.id === 'string' && item.id.trim() ? item.id : name
    let id = teamSlug(requestedId)
    if (!id) continue
    // Two agents with the same name are allowed; the second gets a suffix.
    let suffix = 2
    while (seen.has(id)) id = `${teamSlug(requestedId).slice(0, 44)}-${suffix++}`
    seen.add(id)

    const role = pick(item.role, SUBAGENT_ROLES) ?? 'explorer'
    const modelKey = typeof item.modelKey === 'string' ? item.modelKey.trim() : ''
    const effort = pick(item.effort, EFFORTS)
    const skills = parseSkills(item.skills)
    const instructions =
      typeof item.instructions === 'string'
        ? item.instructions.slice(0, MAX_INSTRUCTIONS_CHARS)
        : ''
    const mascot = parseMascot(item.mascot)

    agents.push({
      id,
      name: name || id,
      role,
      ...(modelKey ? { modelKey } : {}),
      ...(effort ? { effort } : {}),
      skills,
      ...(instructions.trim() ? { instructions } : {}),
      ...(mascot ? { mascot } : {})
    })
  }

  return {
    enabled,
    agents,
    ...(id ? { id } : {}),
    ...(name ? { name } : {}),
    ...(scope ? { scope } : {}),
    ...(instructions.trim() ? { instructions } : {})
  }
}

function serializeAgent(agent: TeamAgent): Record<string, unknown> {
  return {
    id: agent.id,
    name: agent.name,
    role: agent.role,
    ...(agent.modelKey ? { model: agent.modelKey } : {}),
    ...(agent.effort ? { effort: agent.effort } : {}),
    ...(agent.skills.length > 0 ? { skills: agent.skills } : {}),
    ...(agent.instructionsFile ? { instructions: agent.instructionsFile } : {}),
    ...(agent.mascot ? { mascot: agent.mascot } : {})
  }
}

/** YAML for the file. Kept pure so tests can assert the shape without disk. */
export function serializeRouting(config: {
  enabled: boolean
  roles: Partial<Record<SubagentRole, RoleRoute>>
  agents?: TeamAgent[]
  teams?: Team[]
}): string {
  const roles: Record<string, { model: string; effort?: EffortLevel }> = {}
  for (const role of SUBAGENT_ROLES) {
    const route = config.roles[role]
    if (!route) continue
    roles[role] = { model: route.modelKey, ...(route.effort ? { effort: route.effort } : {}) }
  }

  const teams = config.teams?.map((team) => ({
    id: team.id,
    name: team.name,
    enabled: team.enabled,
    ...(team.instructionsFile ? { instructions: team.instructionsFile } : {}),
    agents: team.agents.map(serializeAgent)
  }))
  const agents = config.agents?.map(serializeAgent)

  const body: Record<string, unknown> = {
    enabled: config.enabled,
    ...(Object.keys(roles).length > 0 ? { roles } : {}),
    ...(teams && teams.length > 0 ? { teams } : {}),
    ...(!teams && agents && agents.length > 0 ? { agents } : {})
  }
  return stringify(body, { lineWidth: 0 })
}

/**
 * Writes the team the wizard built: the `.charliecode/agents/<id>.md` files
 * first, then the YAML that references them. Existing `roles:` are preserved
 * (the wizard does not edit them), and an agent that already has an md file
 * with the same text is not rewritten. Files of removed agents stay on disk:
 * they are the user's notes, not a cache to clean up.
 */
export async function saveTeam(
  workspace: string | undefined,
  home: string,
  input: TeamSaveInput
): Promise<SaveTeamResult> {
  const scope: TeamScope = input.scope ?? (workspace ? 'project' : 'global')
  if (scope === 'project' && !workspace) {
    throw new Error(tr("Apri un progetto prima di salvare una squadra del progetto."))
  }
  const path =
    scope === 'project' && workspace ? projectRoutingPath(workspace) : homeRoutingPath(home)
  const base = dirname(path)
  const written: string[] = []

  // Other teams and legacy role routes in the target file stay untouched; a
  // global routing file must not leak into a project or the other way round.
  let roles: Partial<Record<SubagentRole, RoleRoute>> = {}
  let teams: Team[] = []
  if (existsSync(path)) {
    const current = parseRouting(await readFile(path, 'utf8').catch(() => ''), path, scope)
    roles = current.roles
    teams = current.teams.map((team) => ({ ...team, scope }))
  }

  const agents: TeamAgent[] = []
  for (const draft of input.agents) {
    const id = teamSlug(draft.id ?? draft.name)
    if (!id) continue
    const text = draft.instructions?.trim() ? draft.instructions.trim() : ''
    let instructionsFile: string | undefined
    if (text) {
      instructionsFile = `${TEAM_AGENTS_DIR}/${id}.md`
      const filePath = join(base, TEAM_AGENTS_DIR, `${id}.md`)
      const content = text.endsWith('\n') ? text : `${text}\n`
      const before = await readFile(filePath, 'utf8').catch(() => undefined)
      if (before !== content) {
        await writeFileAtomic(filePath, content)
        written.push(filePath)
      }
    }
    agents.push({
      id,
      name: draft.name.trim() || id,
      role: draft.role,
      ...(draft.modelKey?.trim() ? { modelKey: draft.modelKey.trim() } : {}),
      ...(draft.effort ? { effort: draft.effort } : {}),
      skills: parseSkills(draft.skills ?? []),
      ...(instructionsFile ? { instructionsFile } : {}),
      ...(draft.mascot ? { mascot: draft.mascot } : {})
    })
  }

  const teamId = input.id ? teamSlug(input.id) : teamSlug(input.name ?? '')
  const id = teamId || `squadra-${teams.length + 1}`
  // Team instructions live next to the agent files, one .md per team, so the
  // user can edit the brief in any editor like an agent's own instructions.
  const brief = input.instructions?.trim() ?? ''
  let instructionsFile: string | undefined
  if (brief) {
    instructionsFile = `${TEAM_INSTRUCTIONS_DIR}/${id}.md`
    const filePath = join(base, TEAM_INSTRUCTIONS_DIR, `${id}.md`)
    const content = brief.endsWith('\n') ? brief : `${brief}\n`
    const before = await readFile(filePath, 'utf8').catch(() => undefined)
    if (before !== content) {
      await writeFileAtomic(filePath, content)
      written.push(filePath)
    }
  }
  const team: Team = {
    id,
    name: input.name?.trim() || id,
    enabled: input.enabled && agents.length > 0,
    agents,
    scope,
    ...(instructionsFile ? { instructionsFile } : {})
  }
  const index = teams.findIndex((entry) => entry.id === id)
  if (index >= 0) teams[index] = team
  else teams.push(team)

  const yaml = serializeRouting({
    enabled: teams.some((entry) => entry.enabled && entry.agents.length > 0) || Object.keys(roles).length > 0,
    roles,
    teams
  })
  await writeFileAtomic(path, yaml)
  written.push(path)

  const saved = await readRouting(workspace, home)
  return { ...saved, written }
}

/**
 * Removes one team from its file and deletes the `.md` files only that team
 * used. The project's other teams and legacy role routes stay intact.
 */
export async function deleteTeam(
  workspace: string | undefined,
  home: string,
  target: { scope?: unknown; id?: unknown }
): Promise<{ removed: string[] }> {
  const scope: TeamScope = target?.scope === 'global' ? 'global' : 'project'
  const id = teamSlug(typeof target?.id === 'string' ? target.id : '')
  if (!id) throw new Error(tr("Squadra non valida."))
  if (scope === 'project' && !workspace) throw new Error(tr("Nessun progetto aperto."))
  const path =
    scope === 'project' && workspace ? projectRoutingPath(workspace) : homeRoutingPath(home)
  if (!existsSync(path)) return { removed: [] }

  const current = parseRouting(await readFile(path, 'utf8').catch(() => ''), path, scope)
  const targetTeam = current.teams.find((team) => team.id === id)
  if (!targetTeam) return { removed: [] }

  const remaining = current.teams.filter((team) => team.id !== id).map((team) => ({ ...team, scope }))
  const stillUsed = new Set(
    remaining.flatMap((team) => team.agents.map((agent) => agent.instructionsFile).filter(Boolean))
  )
  const removed: string[] = []
  for (const agent of targetTeam.agents) {
    if (!agent.instructionsFile || stillUsed.has(agent.instructionsFile)) continue
    const filePath = join(dirname(path), agent.instructionsFile)
    await rm(filePath, { force: true }).catch(() => undefined)
    removed.push(filePath)
  }
  if (targetTeam.instructionsFile) {
    const filePath = join(dirname(path), targetTeam.instructionsFile)
    await rm(filePath, { force: true }).catch(() => undefined)
    removed.push(filePath)
  }

  const yaml = serializeRouting({
    enabled: remaining.some((team) => team.enabled && team.agents.length > 0) || Object.keys(current.roles).length > 0,
    roles: current.roles,
    teams: remaining
  })
  await writeFileAtomic(path, yaml)
  return { removed }
}
