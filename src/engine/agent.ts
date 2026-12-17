import { streamText, stepCountIs, type ModelMessage, type ToolSet } from 'ai'
import { findModel } from './catalog'
import { providerFor, reasoningOptions, resolveCandidates } from './client'
import { outputTokenBudget } from './context'
import { buildTools, toolTitle, type ToolRuntime } from './tools'
import { sanitizeMessages } from './context-store'
import { runExternalAgent } from './external-agents'
import { SubagentPool } from './subagent-pool'
import { looksLikeContention, SerialGate } from './cli-team'
import { TurnCancellation } from './turn-cancellation'
import { nestedTurnEmit, TurnEmitter } from './turn-emitter'
import { SubagentRetries } from './subagent-retry'
import { toUsage } from './util'
import type { AgentBackend, AgentBackendResult } from './agent-backend'
import { parseCliModelKey } from '../shared/cli-key'
import { selfKnowledgePrompt } from './self-knowledge'
import type { AppConfigPatch } from './app-config'
import { enabledPluginIds, pluginSystemPrompt, recordTurn, PLUGIN_READ_TOOLS } from './plugins'
import { enabledUserPlugins, userPluginsSystemPrompt } from './user-plugins'
import { skillsSystemPrompt } from './skills'
import type { Platform } from './platform'
import { SUBAGENT_ROLES, type RoutingConfig, type SubagentRole } from './routing'
import type { CliProfileInfo } from '../shared/ipc'
import { tr } from './i18n'
import type {
  CharlieCodeConfig,
  CliProfile,
  EngineEvent,
  ModelEntry,
  PermissionDecision,
  PermissionRequest,
  StreamRequest
} from './types'

export interface AgentDeps {
  platform: Platform
  config: CharlieCodeConfig
  models: ModelEntry[]
  /** CLI profiles the user defined, with availability, used by the worker and the self tool. */
  cliProfiles?: CliProfileInfo[]
  workspace?: string
  /** Full model context from a previous turn, when available. */
  modelMessages?: ModelMessage[]
  /** Project rules from AGENTS.md, shared with subagents. */
  projectContext?: string
  askPermission: (request: PermissionRequest) => Promise<PermissionDecision>
  emit: (event: EngineEvent) => void
  maxSteps?: number
  subagentMaxSteps?: number
  /**
   * Shared by a turn and its nested subagents: it caps how many run at once
   * and keeps two of them off the same file. Created once per turn when absent.
   */
  pool?: SubagentPool
  /**
   * Per-turn worker controllers: the UI can stop one subagent while the others
   * keep working. Created once per turn when absent.
   */
  cancellation?: TurnCancellation
  /**
   * Per-turn retries of failed subagents, so the UI can run one worker again
   * without repeating the whole request. Created once per turn when absent.
   */
  retries?: SubagentRetries
  /**
   * Shared by this turn's CLI workers: a backend that rejects concurrency once
   * (a lock, a single local store) is run one worker at a time from then on.
   */
  cliGate?: SerialGate
  /** Optional per-role routing read from `.charliecode/routing.yaml`. */
  routing?: RoutingConfig
  /** Version shown by the self-knowledge tool. */
  appVersion?: string
  /** Saves a validated app-config patch; absent for CLI backends. */
  applyConfig?: (patch: AppConfigPatch, validKeys?: string[]) => Promise<{
    config: CharlieCodeConfig
    path: string
    summary: string
  }>
}

export interface AgentResult extends AgentBackendResult {
  /** Full context after this turn (input + new assistant/tool messages). */
  messages: ModelMessage[]
  /** Only the messages produced by this turn, for appending to a sidecar. */
  newMessages: ModelMessage[]
}

const SUBAGENT_PROMPTS: Record<string, string> = {
  explorer:
    tr("Sei un subagente esploratore. Il tuo compito è leggere il codice e riferire: non modificare file, ") +
    tr("non eseguire comandi che cambiano lo stato. Parti da `find` (indice locale, accetta la domanda in ") +
    tr("linguaggio naturale) e `outline` (mappa delle definizioni), poi leggi i file rilevanti con read e ") +
    tr("restituisci un riassunto strutturato con percorsi e righe."),
  reviewer:
    tr("Sei un subagente revisore. Analizza il codice indicato e riporta bug, rischi e miglioramenti ") +
    tr("concreti. Non modificare file. Sii specifico: file, riga, problema, proposta."),
  implementer:
    tr("Sei un subagente implementatore. Implementa la modifica richiesta nel progetto, con modifiche ") +
    tr("minime e coerenti con lo stile esistente. Usa i tool, verifica con test/build quando possibile, ") +
    tr("poi riassumi cosa hai cambiato.")
}

function toolset(runtime: ToolRuntime, allow?: string[]): ToolSet {
  const all = buildTools(runtime) as Record<string, ToolSet[string]>
  if (!allow || allow.length === 0) return all as ToolSet
  return Object.fromEntries(Object.entries(all).filter(([name]) => allow.includes(name))) as ToolSet
}

function isAbort(error: unknown): boolean {
  return error instanceof Error && (error.name === 'AbortError' || error.name === 'ResponseAbortedError')
}

function toModelMessages(messages: StreamRequest['messages']): ModelMessage[] {
  return messages.map((message) => {
    if (message.role === 'assistant') {
      return { role: 'assistant' as const, content: message.content }
    }
    const images = message.images ?? []
    if (images.length === 0) return { role: 'user' as const, content: message.content }
    return {
      role: 'user' as const,
      content: [
        ...(message.content ? [{ type: 'text' as const, text: message.content }] : []),
        ...images.map((image) => ({
          type: 'file' as const,
          mediaType: image.mediaType,
          data: { type: 'data' as const, data: image.data }
        }))
      ]
    }
  })
}

/** Last user text in the context, used for the memory diary line. */
function lastUserText(messages: ModelMessage[]): string {
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const message = messages[i]
    if (!message || message.role !== 'user') continue
    if (typeof message.content === 'string') return message.content
    const text = message.content
      .filter((part): part is { type: 'text'; text: string } => part.type === 'text')
      .map((part) => part.text)
      .join(' ')
    if (text) return text
  }
  return ''
}

const PLAN_PROMPT = [
  tr("MODALITÀ PIANO (sola lettura)."),
  tr("Hai a disposizione solo read, ls, glob, grep, find, outline, `charliecode_config` in sola lettura e i tool di sola lettura dei plugin: non puoi scrivere file né eseguire comandi."),
  tr("Rispondi alla domanda dell’utente, non descrivere il progetto."),
  tr("- Se chiede bug, problemi o migliorie: elenca i problemi concreti che hai visto, ognuno con file:riga, perché è un problema e la correzione proposta. Ordina per impatto."),
  tr("- Se chiede un piano di implementazione: passi in ordine, file toccati, rischi."),
  tr("Non aprire con un riassunto di cosa fa il progetto: parti dalla risposta."),
  tr("Non affermare di aver modificato qualcosa. Il piano verrà approvato prima dell’esecuzione.")
].join('\n')

/**
 * Runs one agent turn: streams text, executes tools, lets the model iterate,
 * and (when it calls `task`) spawns isolated subagents that run the same loop
 * with their own context and tool subset.
 */
export async function runAgent(
  request: StreamRequest,
  deps: AgentDeps,
  options: {
    depth?: number
    agentId?: string
    agentName?: string
    allow?: string[]
    system?: string
    modelKey?: string
    /** Skill ids this turn may see and load; absent means all of them. */
    skills?: string[]
  } = {}
): Promise<AgentResult> {
  const depth = options.depth ?? 0
  const modelKey = options.modelKey ?? request.modelKey
  // A nested turn reports through its own card. Forwarding its lifecycle closed
  // the main turn while the other workers were still running.
  const emitTurn = depth > 0 ? nestedTurnEmit(deps.emit) : deps.emit
  // The lifecycle of the turn is built in one place, like a CLI turn: same
  // shapes, same ids, and a nested turn still cannot close its parent.
  const lifecycle = new TurnEmitter({ emit: emitTurn, idPrefix: 'agent' })
  if (!deps.workspace) {
    // Falling back to `process.cwd()` made the agent operate on the Electron
    // app directory (or the CLI's home) without telling anyone.
    const message = tr("Nessun progetto aperto: scegli una cartella prima di usare l’agente.")
    lifecycle.error(message)
    return {
      text: '',
      modelKey,
      messages: [],
      newMessages: [],
      steps: 0,
      toolCalls: 0,
      aborted: false,
      error: message
    }
  }
  const workspace = deps.workspace
  const planMode = (request.mode ?? 'build') === 'plan'
  const plugins = enabledPluginIds(deps.config)
  // Plan mode never gets a writing tool, even if a caller passes one.
  const allow = planMode
    ? ['read', 'ls', 'glob', 'grep', 'find', 'outline', 'task', 'skill', 'charliecode_config', ...PLUGIN_READ_TOOLS]
    : options.allow
  const pluginPrompt = await pluginSystemPrompt(deps.config, deps.workspace)
  // A user plugin's text is instructions for the main conversation only: a
  // subagent is scoped to one job and should not pay for every plugin's prose.
  // Its commands are still tools, so an implementer can run one when asked.
  const userPlugins = await enabledUserPlugins(deps.platform, workspace, deps.config)
  const userPluginPrompt = depth === 0 ? userPluginsSystemPrompt(userPlugins) : ''
  const skillsPrompt = await skillsSystemPrompt(deps.platform, deps.workspace, options.skills)
  // The main agent always knows what app it is running in. Subagents are scoped
  // to a piece of work and do not pay for this section.
  const selfPrompt =
    depth === 0
      ? selfKnowledgePrompt(deps.config, {
          platform: deps.platform,
          ...(modelKey ? { modelKey } : {}),
          ...(deps.workspace ? { workspace: deps.workspace } : {}),
          ...(deps.cliProfiles ? { cliProfiles: deps.cliProfiles } : {}),
          ...(deps.routing ? { routing: deps.routing } : {}),
          ...(deps.appVersion ? { appVersion: deps.appVersion } : {}),
          canApply: Boolean(deps.applyConfig)
        })
      : ''
  // The team brief is the user's orchestration playbook for the selected
  // team (analysts first, then architect, then parallel developers). Show it
  // to the lead only: subagents work on one task and do not coordinate.
  const activeTeam = depth === 0 ? deps.routing?.activeTeam : undefined
  const teamBrief = activeTeam?.instructions?.trim()
  const teamBriefPrompt =
    activeTeam && teamBrief
      ? [
          tr("Istruzioni della squadra «{0}» (seguile quando orchestri il lavoro):", [activeTeam.name]),
          teamBrief
        ].join('\n')
      : ''
  const systemPrompt = [
    options.system ?? request.system,
    // Project rules are part of the main prompt already; a subagent starts from
    // a clean context, so it needs them too.
    depth > 0 ? deps.projectContext ?? '' : '',
    selfPrompt,
    teamBriefPrompt,
    `App language: ${deps.config.language === 'it' ? 'Italian' : 'English'}. Reply in the language of the user's message unless they ask for another one.`,
    pluginPrompt,
    userPluginPrompt,
    skillsPrompt,
    planMode ? PLAN_PROMPT : '',
    // A team turn is a user decision, not a model preference: say it plainly and
    // make the split concrete, so a weak model still delegates instead of
    // answering "fatto" after one read.
    request.team && depth === 0 && !planMode
      ? [
          tr("Modalità squadra attiva: questa richiesta va divisa tra subagenti."),
          tr("- Apri il turno con una `task` per ogni area indipendente (almeno 2, massimo 4), con ruoli distinti: esplorazione, implementazione, verifica."),
          tr("- Dai a ogni subagente un prompt autosufficiente: cosa creare o cambiare, file esatti, nomi esatti, cosa riportare."),
          tr("- Parallelizza solo ciò che non condivide niente: un file appartiene a un solo subagente, e due worker non devono scrivere lo stesso file."),
          tr("- Rispetta le dipendenze: se B usa l’API di A (una classe e il suo test, un campo e il codice che lo legge), prima A, poi B."),
          tr("- I comandi con effetti fuori dal progetto — deploy, validate, publish, push, migrate — li esegui tu, una volta sola, dopo i worker. Mai in parallelo tra subagenti."),
          tr("- Aspetta i risultati, poi integra tu: le modifiche finali sono tue, non dei subagenti."),
          tr("- Non delegare la stessa cosa a due subagenti e non delegare una singola lettura.")
        ].join('\n')
      : ''
  ]
    .filter(Boolean)
    .join('\n\n')
  const { candidates, error } = resolveCandidates({ ...request, modelKey }, {
    platform: deps.platform,
    config: deps.config,
    models: deps.models
  })

  if (error || candidates.length === 0) {
    const message = error ?? tr("Nessun modello disponibile.")
    lifecycle.error(message)
    return { text: '', modelKey, messages: [], newMessages: [], steps: 0, toolCalls: 0, aborted: false, error: message }
  }

  const inputMessages = deps.modelMessages?.length
    ? deps.modelMessages
    : toModelMessages(request.messages)

  /**
   * The memory plugin keeps a diary entry per turn. Fire-and-forget: a failed
   * write must never fail the answer.
   */
  const rememberTurn = (): void => {
    if (depth !== 0 || !deps.workspace || !plugins.includes('memory')) return
    void recordTurn(deps.workspace, {
      request: lastUserText(inputMessages),
      files: [...touched],
      ...(planMode ? { mode: 'plan' as const } : {})
    }).catch(() => undefined)
  }

  let lastError: string | undefined
  /** Files this turn wrote or edited, for the project memory plugin. */
  const touched = new Set<string>()

  /**
   * One pool per turn. Nested agents reuse it through `deps`, so a subagent
   * that spawns its own children cannot double the limit, and two workers
   * never write the same file at the same time.
   */
  const pool = deps.pool ?? new SubagentPool(deps.config.agents.maxParallelSubagents)
  const cancellation = deps.cancellation ?? new TurnCancellation()
  const retries = deps.retries ?? new SubagentRetries()
  // One per turn: a CLI that refuses concurrency is serialized for this turn
  // only, so the next turn starts parallel again and proves it.
  const cliGate = deps.cliGate ?? new SerialGate()  // Worker events go straight to the session: they stay visible even when this
  // candidate fails and the next one takes over.
  const workers = new TurnEmitter({ emit: deps.emit, idPrefix: 'agent' })

  for (const candidate of candidates) {
    const { provider, model } = candidate
    let produced = false
    let text = ''
    let toolCalls = 0
    let startedAt = Date.now()
    let firstTokenAt: number | undefined
    let streamError: unknown

    const emit = (event: EngineEvent): void => {
      if (event.type === 'delta' || event.type === 'tool-call') produced = true
      if (event.type === 'tool-call' && (event.name === 'write' || event.name === 'edit')) {
        const path = (event.input as { path?: unknown } | undefined)?.path
        if (typeof path === 'string') touched.add(path)
      }
      emitTurn(event)
    }

    const runtime: ToolRuntime = {
      platform: deps.platform,
      workspace,
      signal: request.signal,
      depth,
      ...(options.agentId ? { agentId: options.agentId } : {}),
      ...(options.agentName ? { agentName: options.agentName } : {}),
      autoApprove: deps.config.agents.autoApprove,
      autoApproveCommands: deps.config.agents.autoApproveCommands,
      plugins,
      ...(userPlugins.length > 0 ? { userPlugins } : {}),
      config: deps.config,
      models: deps.models,
      modelKey,
      ...(deps.cliProfiles ? { cliProfiles: deps.cliProfiles } : {}),
      ...(deps.routing ? { routing: deps.routing } : {}),
      ...(deps.appVersion ? { appVersion: deps.appVersion } : {}),
      ...(deps.applyConfig ? { applyConfig: deps.applyConfig } : {}),
      ...(planMode ? { readOnly: true } : {}),
      ...(options.skills && options.skills.length > 0 ? { allowedSkills: options.skills } : {}),
      askPermission: deps.askPermission,
      emit,
      runSubagent: async (sub) =>
        pool.run(sub.files ?? [], async () => {
          const agentId = `agent-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
          const requested = (sub.agent ?? 'explorer').trim()
          // A team agent is selected by its id (or its display name, since a
          // model sometimes passes the friendly name). Unknown ids fall back to
          // the built-in read-only explorer instead of failing the task.
          const member = deps.routing?.enabled
            ? deps.routing.agents.find(
                (entry) =>
                  entry.id === requested.toLowerCase() ||
                  entry.name.toLowerCase() === requested.toLowerCase()
              )
            : undefined
          const name = (member?.name ?? sub.description).slice(0, 60)
          const roleValue = member?.role ?? requested
          const role = (SUBAGENT_ROLES.includes(roleValue as SubagentRole)
            ? roleValue
            : 'explorer') as SubagentRole
          const profiles = deps.cliProfiles ?? []
          const profileOf = (id: string): CliProfile | undefined =>
            profiles.find((entry) => entry.profile.id === id)?.profile
          const worker = deps.config.external
          const workerProfile = worker?.id ? profileOf(worker.id) : undefined

          // Backend precedence: an explicit model on the task, then the team
          // member's model, then the legacy role route, then the configured
          // CLI worker, then the default subagent model. A route that points at
          // a missing model is ignored.
          const route = member?.modelKey
            ? { modelKey: member.modelKey, ...(member.effort ? { effort: member.effort } : {}) }
            : deps.routing?.enabled
              ? deps.routing.roles[role]
              : undefined
          const explicit = sub.model?.trim()
          const explicitCli = explicit ? parseCliModelKey(explicit) : undefined
          const explicitProfile = explicitCli ? profileOf(explicitCli.profileId) : undefined
          const explicitNative =
            explicit && !explicitCli && deps.models.some((model) => model.key === explicit)
              ? explicit
              : undefined

          const routeCli = route ? parseCliModelKey(route.modelKey) : undefined
          const routeProfile = routeCli ? profileOf(routeCli.profileId) : undefined
          const routeNative =
            route && !routeCli && deps.models.some((model) => model.key === route.modelKey)
              ? route.modelKey
              : undefined

          const target:
            | { kind: 'cli'; profile: CliProfile; model?: string; auto: boolean }
            | { kind: 'native'; modelKey: string } =
            explicitCli && explicitProfile
              ? {
                  kind: 'cli',
                  profile: explicitProfile,
                  ...(explicitCli.model ? { model: explicitCli.model } : {}),
                  auto: false
                }
              : explicitNative
                ? { kind: 'native', modelKey: explicitNative }
                : routeProfile
                  ? {
                      kind: 'cli',
                      profile: routeProfile,
                      ...(routeCli?.model ? { model: routeCli.model } : {}),
                      auto: worker?.id === routeProfile.id && worker.auto === true
                    }
                  : routeNative
                    ? { kind: 'native', modelKey: routeNative }
                    : workerProfile
                      ? {
                          kind: 'cli',
                          profile: workerProfile,
                          ...(worker?.model ? { model: worker.model } : {}),
                          auto: worker?.auto === true
                        }
                      : {
                          kind: 'native',
                          modelKey: deps.config.agents.subagentModel ?? modelKey
                        }

          // A route (or the team member) can pin the effort; otherwise the
          // turn's effort carries.
          const subEffort = member?.effort ?? route?.effort ?? request.effort

          const workerModelKey =
            target.kind === 'cli'
              ? `${target.profile.label}${target.model ? ` · ${target.model}` : ''}`
              : target.modelKey

          const allow =
            role === 'explorer' || role === 'reviewer'
              ? ['read', 'ls', 'glob', 'grep', 'find', 'outline', 'skill']
              : undefined

          const memberPrompt = member?.instructions?.trim()
            ? tr("\n\nSei «{0}», membro della squadra configurata dall’utente. ", [member.name]) +
              tr("Segui queste istruzioni di ruolo, senza ignorarle:\n\n{0}", [member.instructions.trim()])
            : ''
          const subSystem = tr("{0}{1}\n\nProgetto: {2}{3}", [SUBAGENT_PROMPTS[role] ?? SUBAGENT_PROMPTS.explorer!, memberPrompt, workspace, deps.projectContext ? `\n\n${deps.projectContext}` : ''])

          // The nested loop only runs for a native target: a CLI one is handled
          // by the branch inside `attempt`.
          const nestedModelKey = target.kind === 'native' ? target.modelKey : modelKey

          const runNested = (prompt: string, signal: AbortSignal): Promise<AgentResult> =>
            runAgent(
              {
                modelKey: nestedModelKey,
                messages: [{ role: 'user', content: prompt }],
                ...(subEffort ? { effort: subEffort } : {}),
                signal,
                // Plan mode propagates: a subagent can never write either.
                ...(planMode ? { mode: 'plan' as const } : {})
              },
              {
                ...deps,
                pool,
                retries,
                maxSteps: deps.subagentMaxSteps ?? deps.config.agents.subagentMaxSteps,
                // The subagent starts from a clean context: that is the whole point.
                modelMessages: undefined
              },
              {
                depth: depth + 1,
                agentId,
                agentName: name,
                ...(allow ? { allow } : {}),
                ...(member && member.skills.length > 0 ? { skills: member.skills } : {}),
                system: subSystem
              }
            )

          /**
           * One attempt of this worker, start to end. A retry runs it again with
           * the same agent id, so the card is reused instead of duplicated.
           */
          const attempt = async (): Promise<{ ok: boolean; text: string; summary: string }> => {
            const started = Date.now()
            workers.subagentStart({
              agentId,
              name,
              description: sub.prompt.slice(0, 200),
              modelKey: workerModelKey
            })

            if (target.kind === 'cli') {
              // The model calls happen inside the CLI, with its auth, quota and
              // logs. We only orchestrate.
              try {
                // Its own signal: the card's stop button kills this worker only.
                const call = (signal: AbortSignal) =>
                  runExternalAgent(
                    target.profile,
                    {
                      prompt: sub.prompt,
                      ...(target.model ? { model: target.model } : {}),
                      ...(subEffort ? { effort: subEffort } : {}),
                      // Reading is always allowed; writing only for an implementer.
                      ...(planMode || role !== 'implementer' ? { plan: true } : {}),
                      auto: target.auto && !planMode && role === 'implementer',
                      workspace
                    },
                    {
                      home: deps.platform.homeDir,
                      stateDir: deps.platform.configDir,
                      signal,
                      onText: (chunk) => deps.emit({ type: 'delta', text: chunk, agentId })
                    }
                  )

                // A CLI that holds a lock or a single local store cannot host
                // two workers at once: the second dies before doing any work,
                // and every worker of the wave looks broken. The first
                // contention is the signal — from then on this turn runs its
                // CLI workers one at a time, and the one that hit the lock is
                // retried alone instead of being reported as failed.
                const gate = cliGate
                let result = await cancellation.run(agentId, request.signal, (signal) =>
                  gate ? gate.run(() => call(signal)) : call(signal)
                )
                const contention =
                  result.code !== 0 &&
                  !result.text.trim() &&
                  looksLikeContention(`${result.error ?? ''}\n${result.stderr}\n${result.raw}`)
                if (contention && gate) {
                  gate.degrade()
                  result = await cancellation.run(agentId, request.signal, (signal) =>
                    gate.run(() => call(signal))
                  )
                }
                const text = result.text || result.error || tr("La CLI non ha prodotto output.")
                const ok = result.code === 0 && !result.aborted && !result.timedOut
                workers.subagentEnd({
                  agentId,
                  name,
                  ok,
                  summary: result.aborted ? tr("fermato dall’utente") : text.slice(0, 200),
                  ms: Date.now() - started
                })
                return { ok, text, summary: text.slice(0, 200) }
              } catch (caught) {
                const message = caught instanceof Error ? caught.message : String(caught)
                workers.subagentEnd({
                  agentId,
                  name,
                  ok: false,
                  summary: message,
                  ms: Date.now() - started
                })
                return { ok: false, text: tr("Subagente fallito: {0}", [message]), summary: message }
              }
            }

            try {
              let result = await cancellation.run(agentId, request.signal, (signal) =>
                runNested(sub.prompt, signal)
              )
              // A subagent that died before doing anything (rate limit, a 5xx,
              // a timeout on the first call) is worth one retry: otherwise the
              // delegated work is simply lost. One that already wrote files is
              // never repeated behind the user's back.
              if (
                result.error &&
                !result.aborted &&
                result.toolCalls === 0 &&
                !result.text.trim()
              ) {
                result = await cancellation.run(agentId, request.signal, (signal) =>
                  runNested(
                    tr("{0}\n\nIl tentativo precedente è fallito prima di fare qualsiasi cosa: {1}\nRiprova, evitando l'errore.", [sub.prompt, result.error]),
                    signal
                  )
                )
              }

              const stopped = result.aborted
              workers.subagentEnd({
                agentId,
                name,
                ok: !result.error && !stopped,
                summary: stopped
                  ? tr("fermato dall’utente")
                  : result.text.slice(0, 400) || result.error || tr("nessun output"),
                ms: Date.now() - started,
                ...(result.usage ? { usage: result.usage } : {}),
                ...(result.steps !== undefined ? { steps: result.steps } : {})
              })

              return {
                ok: !result.error && !stopped,
                text: result.text || result.error || tr("Il subagente non ha prodotto output."),
                summary: result.text.slice(0, 200)
              }
            } catch (caught) {
              const message = caught instanceof Error ? caught.message : String(caught)
              workers.subagentEnd({
                agentId,
                name,
                ok: false,
                summary: message,
                ms: Date.now() - started
              })
              return { ok: false, text: tr("Subagente fallito: {0}", [message]), summary: message }
            }
          }

          const result = await attempt()
          // A failed worker can be run again from its card while the turn runs;
          // it keeps its agent id, so the same card turns green or red again.
          if (result.ok) retries.release(agentId)
          else {
            retries.register(agentId, () =>
              request.signal?.aborted
                ? Promise.resolve()
                : pool.run(sub.files ?? [], attempt).then(() => undefined)
            )
          }
          return result
        })
    }

    for (let attempt = 0; attempt < 2; attempt++) {
      startedAt = Date.now()
      firstTokenAt = undefined
      produced = false
      text = ''
      toolCalls = 0

      try {
        const compat = await providerFor(deps.platform, provider)
        const effort = request.effort ?? model.effort ?? deps.config.effort
        const providerOptions = reasoningOptions(provider, model, effort)

        const result = streamText({
          model: compat.chatModel(model.id),
          system: systemPrompt,
          messages: inputMessages,
          tools: toolset(runtime, allow),
          stopWhen: stepCountIs(deps.maxSteps ?? deps.config.agents.maxSteps),
          // A file written in one `write` call must fit: 4096 tokens cut it
          // mid-way and the model looked unable to code.
          maxOutputTokens: request.maxOutputTokens ?? outputTokenBudget(model.caps),
          abortSignal: request.signal,
          maxRetries: 0,
          onError: ({ error: caught }) => {
            streamError = caught
          },
          ...(providerOptions ? { providerOptions } : {})
        })

        for await (const part of result.fullStream) {
          if (request.signal?.aborted) break

          switch (part.type) {
            case 'text-delta': {
              if (!part.text) break
              if (!firstTokenAt) {
                firstTokenAt = Date.now()
                lifecycle.start({ modelKey: model.key, label: model.label })
              }
              text += part.text
              emit({ type: 'delta', text: part.text, ...(options.agentId ? { agentId: options.agentId } : {}) })
              break
            }
            case 'reasoning-delta': {
              // A reasoning model talks to itself before answering. Showing it is
              // what makes a slow first token readable instead of a frozen app;
              // it stays out of `text`, so it never enters the session.
              if (!part.text) break
              emit({
                type: 'thinking',
                text: part.text,
                ...(options.agentId ? { agentId: options.agentId } : {})
              })
              break
            }
            case 'start-step': {
              emit({ type: 'step', index: toolCalls, ...(options.agentId ? { agentId: options.agentId } : {}) })
              break
            }
            case 'tool-call': {
              toolCalls++
              break
            }
            case 'error': {
              streamError = part.error
              break
            }
            default:
              break
          }
        }

        const steps = await result.steps
        const usage = await result.totalUsage
        // `response.messages` carries the provider's reasoning parts. Storing
        // them would feed the model its own monologue on the next turn, which is
        // how a weak model ends up repeating "ho già analizzato" forever.
        const newMessages: ModelMessage[] = sanitizeMessages(
          steps.flatMap((step) => step.response.messages)
        )
        const messages: ModelMessage[] = [...inputMessages, ...newMessages]

        lifecycle.done({
          modelKey: model.key,
          ms: Date.now() - startedAt,
          ttftMs: firstTokenAt ? firstTokenAt - startedAt : Date.now() - startedAt,
          usage: toUsage(usage),
          steps: steps.length,
          toolCalls,
          ...(request.signal?.aborted ? { aborted: true } : {})
        })

        rememberTurn()

        return {
          text,
          modelKey: model.key,
          messages,
          newMessages,
          steps: steps.length,
          toolCalls,
          usage: toUsage(usage),
          aborted: Boolean(request.signal?.aborted)
        }
      } catch (caught) {
        if (isAbort(streamError ?? caught)) {
          lifecycle.done({
            modelKey: model.key,
            ms: Date.now() - startedAt,
            ttftMs: 0,
            aborted: true
          })
          return {
            text,
            modelKey: model.key,
            messages: [], newMessages: [],
            steps: 0,
            toolCalls,
            aborted: true
          }
        }

        // Side effects already happened (tool ran, text shown): never retry
        // behind the user's back.
        if (produced) {
          const message = caught instanceof Error ? caught.message : String(caught)
          lifecycle.error(message, model.key)
          return {
            text,
            modelKey: model.key,
            messages: [], newMessages: [],
            steps: 0,
            toolCalls,
            aborted: false,
            error: message
          }
        }

        lastError = caught instanceof Error ? caught.message : String(caught)
        if (attempt === 0) {
          await new Promise((resolve) => setTimeout(resolve, 600))
          continue
        }
        break
      }
    }
  }

  const message = lastError
    ? tr("Tutti i modelli hanno fallito. Ultimo errore: {0}", [lastError])
    : tr("Nessun modello ha prodotto una risposta.")
  lifecycle.error(message)
  return { text: '', modelKey, messages: [], newMessages: [], steps: 0, toolCalls: 0, aborted: false, error: message }
}

/** Builds the system prompt: identity, tools, multi-agent rules, project context. */
export function buildSystemPrompt(
  projectContext: string,
  workspace?: string,
  chatOnly = false
): string {
  if (chatOnly) {
    return [
      tr(
        "Sei Charlie, l’assistente di CharlieCode. Questa è una chat libera, come una normale conversazione con un’IA: non c’è un progetto aperto e non devi modificare file di un progetto. Rispondi in modo diretto, utile e nella lingua dell’utente.",
        []
      ),
      tr("File base di CharlieCode (visibili e modificabili): {0}", [workspace ?? '']),
      tr("- skills/<id>/SKILL.md: skill globali (valgono in tutti i progetti)." ),
      tr("- plugins/<slug>/plugin.json: plugin dell’utente; agents/ e teams/: istruzioni di agenti e squadre; routing.yaml: squadre e ruoli; config.json: impostazioni dell’app."),
      tr("- Non leggere e non modificare credentials.json: contiene le chiavi API."),
      tr("Se l’utente chiede di installare una skill passandoti un link, chiama il tool `skill_install` con quell’URL: il repository viene clonato in skills/ e verificato (deve contenere SKILL.md). Se ti dà il testo di una skill senza link, puoi scrivere skills/<id>/SKILL.md con `write`. Per plugin, squadre o impostazioni di CharlieCode puoi modificare i file qui sopra (con permesso e diff) o usare `charliecode_config` quando serve.", []),
      tr("Regole: usa i tool solo quando servono; non dire di aver letto o fatto qualcosa se non hai chiamato il tool. Quando modifichi un file, mostra cosa cambi con parole semplici.")
    ]
      .filter(Boolean)
      .join('\n\n')
  }
  return [
    tr("Sei CharlieCode, un agente di coding che lavora dentro un progetto locale."),
    workspace ? tr("Progetto aperto: {0}", [workspace]) : tr("Nessun progetto aperto: chiedi all’utente di sceglierne uno prima di modificare file."),
    '',
    'Regole:',
    tr("- Prima di modificare un file, leggilo. Usa glob/grep per orientarti, non indovinare i percorsi."),
    tr("- Preferisci modifiche minime e coerenti con lo stile del progetto."),
    tr("- Dopo una modifica, se possibile verifica con test, typecheck o build."),
    tr("- Non inventare output di comandi: se non lo hai eseguito, dillo."),
    tr("- Non dire di aver letto o esplorato file se non hai chiamato read/ls/glob/grep. Se non hai letto niente, non fingere: leggi, oppure dichiara i limiti della risposta."),
    tr("- Rispondi nella lingua dell’utente."),
    '',
    tr("Come rispondere:"),
    tr("- Rispondi alla domanda. Non raccontare cosa fa il progetto se non te lo chiedono."),
    tr("- Se ti chiedono bug, problemi o migliorie, produci un elenco concreto: cosa non va, file:riga, perché, come si corregge. Niente panoramiche, niente tabelle riassuntive."),
    tr("- Parti dalla risposta: niente preamboli su cosa stai per fare o su cosa hai già fatto."),
    tr("- Non ripetere la risposta precedente. Se l’utente dice che non hai risposto, cambia approccio: fai una cosa diversa, non riscrivere lo stesso testo."),
    tr("- Non rispondere che il progetto è già stato analizzato e non rimandare la domanda: se ti serve contesto, chiama i tool adesso, in questo turno."),
    tr("- Se un tool restituisce dati, usali per ragionare. Non incollare l’output del tool nella risposta."),
    '',
    tr("Quanto andare a fondo:"),
    tr("- Se la richiesta chiede un’analisi, una review, un piano o un approfondimento, leggi tutto il codice che la risposta tocca: il file intero, chi lo chiama, chi lo usa. Una risposta costruita su un frammento è sbagliata anche quando è scritta bene."),
    tr("- Ogni affermazione deve reggersi su ciò che hai letto o eseguito: cita file:riga. Quello che non hai verificato dichiaralo come ipotesi."),
    tr("- Una risposta breve va bene solo se la domanda è breve. Se ti chiedono di approfondire, aggiungi il dettaglio che mancava — casi limite, effetti collaterali, cosa si rompe, come si verifica — invece di riscrivere la stessa risposta in altre parole."),
    tr("- Il contesto può essere stato compattato: se ti serve un file che non vedi più, rileggilo con read invece di rispondere a memoria."),
    '',
    tr("Multi-agente:"),
    tr("- Usa il tool `task` per delegare esplorazione, review o implementazioni indipendenti."),
    tr("- `explorer` e `reviewer` sono in sola lettura; `implementer` può scrivere."),
    tr("- Puoi lanciare più `task` nello stesso turno: girano in parallelo."),
    tr("- Non delegare lavori che richiedono il contesto di questa conversazione: il subagente non lo vede."),
    '',
    'Progetti grandi:',
    tr("- Non leggere a caso. `find` cerca con l’indice locale usando le parole della richiesta (capisce i nomi: “sessione” trova `saveSession`), `outline` dà la mappa delle definizioni di un file o del progetto, `read` con offset/limit prende solo la parte che serve."),
    tr("- `grep` resta il tool giusto per un pattern esatto o per contare tutte le occorrenze; per capire dove sta una cosa, parti da `find`."),
    tr("- Su un task grande, prima esplora e mappa (anche con subagenti explorer), poi implementa per parti verificabili. Non fermarti alla prima risposta plausibile."),
    '',
    tr("Tool disponibili: read, ls, glob, grep, find, outline, write, edit, bash, task, skill, charliecode_config (configura l’app, non il progetto), più quelli aggiunti dai plugin attivi."),
    projectContext ? `\n${projectContext}` : ''
  ]
    .filter(Boolean)
    .join('\n')
}

/**
 * A native model loop as an `AgentBackend`. The request and the deps carry the
 * conversation; workspace, mode, signal and stream come from the turn, so a
 * caller can run this backend exactly like a CLI one.
 */
export function nativeBackend(input: {
  request: StreamRequest
  deps: AgentDeps
}): AgentBackend {
  const label =
    input.deps.models.find((model) => model.key === input.request.modelKey)?.label ??
    input.request.modelKey
  return {
    kind: 'native',
    label,
    run: (context) =>
      runAgent(
        {
          ...input.request,
          mode: context.mode,
          ...(context.signal ? { signal: context.signal } : {})
        },
        { ...input.deps, workspace: context.workspace, emit: context.emit }
      )
  }
}

export { toolTitle, findModel }
