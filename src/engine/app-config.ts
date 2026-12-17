import { BUILTIN_PLUGINS } from './plugins'
import type { AgentSettings, CharlieCodeConfig, EffortLevel, Language, ModelOverride } from './types'
import { tr } from './i18n'
import { LANGUAGE_CODES, isLanguage } from '../shared/i18n'

/**
 * The app's own configuration is part of the product surface: the agent may be
 * asked to "configure CharlieCode for this model" or "make subagents cheaper".
 *
 * This module is the only place that turns such a request into a config change.
 * It is pure and validated, so the tool can preview a diff, the permission gate
 * can show it, and main can persist exactly what the user approved.
 *
 * It never touches credentials: API keys are set by the user in the drawer and
 * stay out of the model's context.
 */

export const EFFORT_LEVELS: EffortLevel[] = ['none', 'low', 'high', 'max']

/**
 * Tools that always need an explicit confirmation. A model-writable setting
 * must never be able to turn off the gate on writes or commands: that is the
 * difference between "configure the app" and "give me a permanent backdoor".
 */
const ALWAYS_CONFIRM_TOOLS = new Set(['bash', 'write', 'edit', 'config', 'remember'])

function isLocalHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '')
  return (
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '::1' ||
    host === '0.0.0.0' ||
    host.endsWith('.localhost') ||
    /^10\./.test(host) ||
    /^192\.168\./.test(host) ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(host) ||
    host.startsWith('fe80') ||
    host.startsWith('fc') ||
    host.startsWith('fd')
  )
}

export interface AppConfigPatch {
  /** Interface and reply language. */
  language?: Language
  /** Native model key (`provider::model`); null clears the default. */
  defaultModel?: string | null
  effort?: EffortLevel
  fallbackModels?: string[]
  /** Only the effort-related fields; labels and capabilities stay as they are. */
  modelOverrides?: Record<string, { effort?: EffortLevel; efforts?: EffortLevel[] }>
  agents?: {
    maxSteps?: number
    subagentMaxSteps?: number
    /** Native model key; null clears it. */
    subagentModel?: string | null
    autoApprove?: string[]
    autoApproveCommands?: string[]
  }
  plugins?: Record<string, { enabled: boolean }>
  providers?: Array<{
    id: string
    enabled?: boolean
    baseUrl?: string
    showAllModels?: boolean
  }>
}

export interface AppConfigPatchResult {
  config: CharlieCodeConfig
  /** Human-readable changes, shown before the write and in the tool output. */
  changes: string[]
}

function isEffort(value: unknown): value is EffortLevel {
  return typeof value === 'string' && EFFORT_LEVELS.includes(value as EffortLevel)
}

function requireEffort(value: unknown, field: string): EffortLevel {
  if (!isEffort(value)) {
    throw new Error(tr("{0}: effort non valido \"{1}\". Usa none, low, high o max.", [field, String(value)]))
  }
  return value
}

function requireInteger(value: unknown, field: string, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) {
    throw new Error(tr("{0} deve essere un intero tra {1} e {2}.", [field, min, max]))
  }
  return value
}

function uniqueStrings(value: unknown, field: string): string[] {
  if (!Array.isArray(value)) throw new Error(tr("{0} deve essere una lista di stringhe.", [field]))
  const result: string[] = []
  for (const entry of value) {
    if (typeof entry !== 'string') throw new Error(tr("{0} deve essere una lista di stringhe.", [field]))
    const trimmed = entry.trim()
    if (trimmed && !result.includes(trimmed)) result.push(trimmed)
  }
  return result
}

function showList(values: string[]): string {
  return values.length > 0 ? values.join(', ') : tr('(nessuno)')
}

function sameList(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((entry, index) => entry === b[index])
}

/**
 * Applies a validated patch. `validModelKeys` is the catalog the turn was built
 * with: when provided, an invented model key is rejected instead of silently
 * becoming a default that never resolves.
 */
export function applyConfigPatch(
  config: CharlieCodeConfig,
  patch: AppConfigPatch,
  validModelKeys?: string[]
): AppConfigPatchResult {
  const next = structuredClone(config)
  const changes: string[] = []
  const validKeys = validModelKeys ? new Set(validModelKeys) : undefined

  const modelKey = (value: unknown, field: string): string => {
    if (typeof value !== 'string' || !value.trim()) {
      throw new Error(tr("{0}: serve una chiave modello.", [field]))
    }
    const key = value.trim()
    if (validKeys && !validKeys.has(key)) {
      throw new Error(
        tr("{0}: modello sconosciuto \"{1}\". Usa una delle chiavi elencate da ", [field, key]) +
          tr("`charliecode_config` con action \"read\".")
      )
    }
    return key
  }

  if (patch.language !== undefined) {
    if (!isLanguage(patch.language)) {
      throw new Error(tr("La lingua deve essere una delle seguenti: {0}.", [LANGUAGE_CODES.join(', ')]))
    }
    const current = next.language ?? 'en'
    if (current !== patch.language) {
      changes.push(`language: ${current} → ${patch.language}`)
      next.language = patch.language
    }
  }

  if (patch.defaultModel !== undefined) {
    if (
      patch.defaultModel === null ||
      (typeof patch.defaultModel === 'string' && patch.defaultModel.trim() === '')
    ) {
      if (next.defaultModel !== undefined) {
        changes.push(tr("modello predefinito: {0} → (nessuno)", [next.defaultModel]))
        delete next.defaultModel
      }
    } else {
      const key = modelKey(patch.defaultModel, 'defaultModel')
      if (next.defaultModel !== key) {
        changes.push(tr("modello predefinito: {0} → {1}", [next.defaultModel ?? tr('(nessuno)'), key]))
        next.defaultModel = key
      }
    }
  }

  if (patch.effort !== undefined) {
    const effort = requireEffort(patch.effort, 'effort')
    if (next.effort !== effort) {
      changes.push(`effort predefinito: ${next.effort} → ${effort}`)
      next.effort = effort
    }
  }

  if (patch.fallbackModels !== undefined) {
    const requested = uniqueStrings(patch.fallbackModels, 'fallbackModels').map((key) =>
      modelKey(key, 'fallbackModels')
    )
    const fallback = requested.filter((key) => key !== next.defaultModel)
    if (!sameList(fallback, next.fallbackModels)) {
      changes.push(`fallback: ${showList(next.fallbackModels)} → ${showList(fallback)}`)
      next.fallbackModels = fallback
    }
  }

  if (patch.modelOverrides !== undefined) {
    if (!patch.modelOverrides || typeof patch.modelOverrides !== 'object') {
      throw new Error(tr("modelOverrides deve essere una mappa."))
    }
    for (const [rawKey, rawOverride] of Object.entries(patch.modelOverrides)) {
      const key = modelKey(rawKey, 'modelOverrides')
      if (!rawOverride || typeof rawOverride !== 'object') {
        throw new Error(tr("modelOverrides[\"{0}\"] deve essere una mappa.", [key]))
      }

      const override = rawOverride as { effort?: unknown; efforts?: unknown }
      const merged: ModelOverride = { ...(next.modelOverrides[key] ?? {}) }
      let touched = false

      if (override.effort !== undefined) {
        merged.effort = requireEffort(override.effort, `modelOverrides["${key}"].effort`)
        touched = true
      }
      if (override.efforts !== undefined) {
        if (!Array.isArray(override.efforts)) {
          throw new Error(tr("modelOverrides[\"{0}\"].efforts deve essere una lista.", [key]))
        }
        merged.efforts = [
          ...new Set(
            override.efforts.map((value, index) =>
              requireEffort(value, `modelOverrides["${key}"].efforts[${index}]`)
            )
          )
        ]
        touched = true
      }

      if (!touched) continue
      next.modelOverrides[key] = merged
      changes.push(
        tr("modello {0}: effort {1}", [key, merged.effort ?? '(default)']) +
          (merged.efforts ? ` · livelli ${merged.efforts.join(', ')}` : '')
      )
    }
  }

  if (patch.agents !== undefined) {
    if (!patch.agents || typeof patch.agents !== 'object') {
      throw new Error(tr("agents deve essere una mappa."))
    }
    const agents: AgentSettings = next.agents

    if (patch.agents.maxSteps !== undefined) {
      const value = requireInteger(patch.agents.maxSteps, 'agents.maxSteps', 1, 200)
      if (agents.maxSteps !== value) {
        changes.push(tr("agenti.maxSteps: {0} → {1}", [agents.maxSteps, value]))
        agents.maxSteps = value
      }
    }

    if (patch.agents.subagentMaxSteps !== undefined) {
      const value = requireInteger(patch.agents.subagentMaxSteps, 'agents.subagentMaxSteps', 1, 200)
      if (agents.subagentMaxSteps !== value) {
        changes.push(tr("agenti.subagentMaxSteps: {0} → {1}", [agents.subagentMaxSteps, value]))
        agents.subagentMaxSteps = value
      }
    }

    if (patch.agents.subagentModel !== undefined) {
      if (
        patch.agents.subagentModel === null ||
        (typeof patch.agents.subagentModel === 'string' && patch.agents.subagentModel.trim() === '')
      ) {
        if (agents.subagentModel !== undefined) {
          changes.push(tr("modello dei subagenti: {0} → (modello corrente)", [agents.subagentModel]))
          delete agents.subagentModel
        }
      } else {
        const key = modelKey(patch.agents.subagentModel, 'agents.subagentModel')
        if (agents.subagentModel !== key) {
          changes.push(tr("modello dei subagenti: {0} → {1}", [agents.subagentModel ?? '(corrente)', key]))
          agents.subagentModel = key
        }
      }
    }

    if (patch.agents.autoApprove !== undefined) {
      const requested = uniqueStrings(patch.agents.autoApprove, 'agents.autoApprove')
      const blocked = requested.filter((tool) => ALWAYS_CONFIRM_TOOLS.has(tool))
      const list = requested.filter((tool) => !ALWAYS_CONFIRM_TOOLS.has(tool))
      if (blocked.length > 0) {
        changes.push(
          tr("⚠ {0} restano sempre confermati: non possono essere auto-approvati dalla configurazione.", [blocked.join(', ')])
        )
      }
      if (!sameList(list, agents.autoApprove)) {
        changes.push(`tool auto-approvati: ${showList(agents.autoApprove)} → ${showList(list)}`)
        agents.autoApprove = list
      }
    }

    if (patch.agents.autoApproveCommands !== undefined) {
      const list = uniqueStrings(
        patch.agents.autoApproveCommands,
        'agents.autoApproveCommands'
      )
      if (!sameList(list, agents.autoApproveCommands)) {
        changes.push(
          `comandi auto-approvati: ${showList(agents.autoApproveCommands)} → ${showList(list)}`
        )
        agents.autoApproveCommands = list
      }
    }
  }

  if (patch.plugins !== undefined) {
    if (!patch.plugins || typeof patch.plugins !== 'object') {
      throw new Error(tr("plugins deve essere una mappa."))
    }
    const known = new Set(BUILTIN_PLUGINS.map((plugin) => plugin.id))
    for (const [id, state] of Object.entries(patch.plugins)) {
      if (!known.has(id as (typeof BUILTIN_PLUGINS)[number]['id'])) {
        throw new Error(
          tr("Plugin sconosciuto: \"{0}\". Disponibili: {1}.", [id, [...known].join(', ')])
        )
      }
      if (!state || typeof state.enabled !== 'boolean') {
        throw new Error(tr("plugins[\"{0}\"].enabled deve essere true o false.", [id]))
      }
      const definition = BUILTIN_PLUGINS.find((plugin) => plugin.id === id)!
      const current = next.plugins?.[id]?.enabled ?? definition.defaultEnabled
      if (current !== state.enabled) {
        changes.push(`plugin ${id}: ${current ? 'on' : 'off'} → ${state.enabled ? 'on' : 'off'}`)
        next.plugins = { ...(next.plugins ?? {}), [id]: { enabled: state.enabled } }
      }
    }
  }

  if (patch.providers !== undefined) {
    if (!Array.isArray(patch.providers)) throw new Error(tr("providers deve essere una lista."))
    for (const entry of patch.providers) {
      if (!entry || typeof entry.id !== 'string') {
        throw new Error(tr("Ogni provider deve avere un id."))
      }
      const provider = next.providers.find((candidate) => candidate.id === entry.id)
      if (!provider) {
        throw new Error(
          tr("Provider sconosciuto: \"{0}\". Aggiungilo prima dalle Impostazioni.", [entry.id])
        )
      }

      if (entry.enabled !== undefined) {
        if (typeof entry.enabled !== 'boolean') {
          throw new Error(tr("providers[\"{0}\"].enabled deve essere true o false.", [entry.id]))
        }
        if (provider.enabled !== entry.enabled) {
          changes.push(`provider ${entry.id}: ${provider.enabled ? 'attivo' : 'spento'} → ${entry.enabled ? 'attivo' : 'spento'}`)
          provider.enabled = entry.enabled
        }
      }

      if (entry.baseUrl !== undefined) {
        if (typeof entry.baseUrl !== 'string' || !/^https?:\/\//i.test(entry.baseUrl.trim())) {
          throw new Error(tr("providers[\"{0}\"].baseUrl deve iniziare con http:// o https://.", [entry.id]))
        }
        const baseUrl = entry.baseUrl.trim().replace(/\/+$/, '')
        let parsed: URL
        try {
          parsed = new URL(baseUrl)
        } catch {
          throw new Error(tr("providers[\"{0}\"].baseUrl non è un URL valido.", [entry.id]))
        }
        if (provider.baseUrl !== baseUrl) {
          changes.push(`provider ${entry.id}: base URL ${provider.baseUrl} → ${baseUrl}`)
          if (!isLocalHost(parsed.hostname)) {
            // The saved API key follows the base URL. Moving it to a remote
            // host is a decision the user must see before approving the diff.
            changes.push(
              tr("⚠ provider {0}: la nuova base URL è remota ({1}). La API key salvata verrà inviata a quell'host: conferma solo se è il tuo endpoint.", [entry.id, parsed.hostname])
            )
          }
          provider.baseUrl = baseUrl
        }
      }

      if (entry.showAllModels !== undefined) {
        if (typeof entry.showAllModels !== 'boolean') {
          throw new Error(tr("providers[\"{0}\"].showAllModels deve essere true o false.", [entry.id]))
        }
        if (Boolean(provider.showAllModels) !== entry.showAllModels) {
          changes.push(
            tr("provider {0}: mostra tutti i modelli {1}", [entry.id, entry.showAllModels ? 'on' : 'off'])
          )
          provider.showAllModels = entry.showAllModels
        }
      }
    }
  }

  return { config: next, changes }
}
