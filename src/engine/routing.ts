import { mkdir, readFile, writeFile } from 'node:fs/promises'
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

export interface RoutingConfig {
  enabled: boolean
  roles: Partial<Record<SubagentRole, RoleRoute>>
  /** Free team configured by the user. Empty when only built-in roles exist. */
  agents: TeamAgent[]
  /** Absolute path of the file that was read. */
  source?: string
  /** Parse or validation problem, shown in the UI. Routing stays off. */
  error?: string
}

const EFFORTS: EffortLevel[] = ['none', 'low', 'high', 'max']
const MAX_INSTRUCTIONS_CHARS = 8_000
const MAX_AGENTS = 12

export const EMPTY_ROUTING: RoutingConfig = { enabled: false, roles: {}, agents: [] }

export const ROUTING_TEMPLATE = `# Routing e squadra dei subagenti di CharlieCode.
# Senza questo file, ogni subagente usa il modello principale (o la CLI worker).
# Il modello può essere un modello nativo ("provider::model") o una CLI
# ("cli:<profilo>" oppure "cli:<profilo>::<modello>").
enabled: false

roles:
  explorer:
    # Modello economico per cercare nel codice.
    # model: provider::model
    # effort: low
  reviewer:
    # model: provider::model
  implementer:
    # model: provider::model
    # effort: high

# Squadra personalizzata: aggiungila con il wizard "Costruisci squadra".
# agents:
#   - id: analista
#     name: Analista
#     role: reviewer
#     model: provider::model
#     effort: low
#     skills: [code-review]
#     instructions: agents/analista.md
#     mascot:
#       skin: skin3
#       hairStyle: bun
#       shirt: shirt3
#       accessory: bindi
`

function routingPath(workspace: string | undefined, home: string): string {
  if (workspace) return join(workspace, ROUTING_DIR, ROUTING_FILE)
  return join(home, ROUTING_DIR, ROUTING_FILE)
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
    problems.push('"agents" deve essere una lista.')
    return []
  }

  const agents: TeamAgent[] = []
  const seen = new Set<string>()
  for (const entry of value.slice(0, MAX_AGENTS)) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      problems.push('Un agente deve essere una mappa.')
      continue
    }
    const raw = entry as Record<string, unknown>
    const name = typeof raw.name === 'string' ? raw.name.trim().slice(0, 80) : ''
    const id = teamSlug(typeof raw.id === 'string' && raw.id.trim() ? raw.id : name)
    if (!id) {
      problems.push('Un agente non ha né id né nome validi.')
      continue
    }
    if (seen.has(id)) {
      problems.push(`Agente duplicato: "${id}".`)
      continue
    }
    seen.add(id)

    const roleValue = raw.role === undefined ? 'explorer' : String(raw.role)
    if (!SUBAGENT_ROLES.includes(roleValue as SubagentRole)) {
      problems.push(`Agente "${id}": ruolo "${roleValue}" sconosciuto (usa explorer, reviewer o implementer).`)
      continue
    }

    const modelKey = typeof raw.model === 'string' ? raw.model.trim() : ''
    let effort: EffortLevel | undefined
    if (raw.effort !== undefined) {
      if (typeof raw.effort === 'string' && EFFORTS.includes(raw.effort as EffortLevel)) {
        effort = raw.effort as EffortLevel
      } else {
        problems.push(`Agente "${id}": effort "${String(raw.effort)}" non valido.`)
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

/** Reads the first routing file that exists; a missing file is not an error. */
export async function readRouting(
  workspace: string | undefined,
  home: string
): Promise<RoutingConfig> {
  const candidates = [
    workspace ? join(workspace, ROUTING_DIR, ROUTING_FILE) : undefined,
    join(home, ROUTING_DIR, ROUTING_FILE)
  ].filter((entry): entry is string => Boolean(entry))

  for (const path of candidates) {
    if (!existsSync(path)) continue
    let source: string
    try {
      source = await readFile(path, 'utf8')
    } catch (error) {
      return {
        enabled: false,
        roles: {},
        agents: [],
        source: path,
        error: error instanceof Error ? error.message : String(error)
      }
    }
    const parsed = parseRouting(source, path)
    if (parsed.agents.length > 0) {
      const base = dirname(path)
      parsed.agents = await Promise.all(
        parsed.agents.map(async (agent) => {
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
    return parsed
  }

  return { ...EMPTY_ROUTING, roles: {}, agents: [] }
}

/** Pure parser: exported so the rules are testable without touching disk. */
export function parseRouting(source: string, path = ROUTING_FILE): RoutingConfig {
  let data: unknown
  try {
    data = parse(source)
  } catch (error) {
    return {
      enabled: false,
      roles: {},
      agents: [],
      source: path,
      error: `YAML non valido: ${error instanceof Error ? error.message : String(error)}`
    }
  }

  if (!data || typeof data !== 'object') {
    return {
      enabled: false,
      roles: {},
      agents: [],
      source: path,
      error: 'Il file non contiene una mappa YAML.'
    }
  }

  const root = data as Record<string, unknown>
  const enabled = root.enabled === true
  const roles: Partial<Record<SubagentRole, RoleRoute>> = {}
  const problems: string[] = []
  const rawRoles = root.roles

  if (rawRoles !== undefined && (typeof rawRoles !== 'object' || rawRoles === null)) {
    problems.push('"roles" deve essere una mappa.')
  } else if (rawRoles) {
    for (const [name, value] of Object.entries(rawRoles as Record<string, unknown>)) {
      if (!SUBAGENT_ROLES.includes(name as SubagentRole)) {
        problems.push(`Ruolo sconosciuto: "${name}".`)
        continue
      }
      if (!value || typeof value !== 'object') {
        problems.push(`Il ruolo "${name}" deve essere una mappa.`)
        continue
      }

      const entry = value as Record<string, unknown>
      const modelKey = typeof entry.model === 'string' ? entry.model.trim() : ''
      if (!modelKey) {
        problems.push(`Il ruolo "${name}" non ha un campo "model".`)
        continue
      }

      let effort: EffortLevel | undefined
      if (entry.effort !== undefined) {
        if (typeof entry.effort === 'string' && EFFORTS.includes(entry.effort as EffortLevel)) {
          effort = entry.effort as EffortLevel
        } else {
          problems.push(
            `Il ruolo "${name}" ha effort "${String(entry.effort)}"; usa none, low, high o max.`
          )
          continue
        }
      }

      roles[name as SubagentRole] = { modelKey, ...(effort ? { effort } : {}) }
    }
  }

  const agents = parseAgents(root.agents, problems)

  return {
    enabled: enabled && (Object.keys(roles).length > 0 || agents.length > 0),
    roles,
    agents,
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
  await writeFile(path, ROUTING_TEMPLATE, 'utf8')
  return path
}

/* ------------------------------------------------------------------ */
/* saving the team from the wizard                                     */
/* ------------------------------------------------------------------ */

export interface TeamSaveInput {
  enabled: boolean
  agents: TeamAgentDraft[]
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

  return { enabled, agents }
}

/** YAML for the file. Kept pure so tests can assert the shape without disk. */
export function serializeRouting(config: {
  enabled: boolean
  roles: Partial<Record<SubagentRole, RoleRoute>>
  agents: TeamAgent[]
}): string {
  const roles: Record<string, { model: string; effort?: EffortLevel }> = {}
  for (const role of SUBAGENT_ROLES) {
    const route = config.roles[role]
    if (!route) continue
    roles[role] = { model: route.modelKey, ...(route.effort ? { effort: route.effort } : {}) }
  }

  const agents = config.agents.map((agent) => ({
    id: agent.id,
    name: agent.name,
    role: agent.role,
    ...(agent.modelKey ? { model: agent.modelKey } : {}),
    ...(agent.effort ? { effort: agent.effort } : {}),
    ...(agent.skills.length > 0 ? { skills: agent.skills } : {}),
    ...(agent.instructionsFile ? { instructions: agent.instructionsFile } : {}),
    ...(agent.mascot ? { mascot: agent.mascot } : {})
  }))

  const body: Record<string, unknown> = {
    enabled: config.enabled,
    ...(Object.keys(roles).length > 0 ? { roles } : {}),
    ...(agents.length > 0 ? { agents } : {})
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
  const path = routingPath(workspace, home)
  const base = dirname(path)
  const written: string[] = []

  // Preserve legacy role routes only when the target file is the one that
  // already holds them; a global routing file must not leak into a project.
  let roles: Partial<Record<SubagentRole, RoleRoute>> = {}
  if (existsSync(path)) {
    const current = parseRouting(await readFile(path, 'utf8').catch(() => ''), path)
    roles = current.roles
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

  const enabled = input.enabled && (agents.length > 0 || Object.keys(roles).length > 0)
  const yaml = serializeRouting({ enabled, roles, agents })
  await writeFileAtomic(path, yaml)
  written.push(path)

  const saved = await readRouting(workspace, home)
  return { ...saved, written }
}
