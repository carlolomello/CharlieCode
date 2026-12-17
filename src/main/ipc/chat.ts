import { stat } from 'node:fs/promises'
import { resolve } from 'node:path'
import { app, BrowserWindow, ipcMain } from 'electron'
import { buildSystemPrompt, nativeBackend } from '../../engine/agent'
import type { AppConfigPatch } from '../../engine/app-config'
import { selfKnowledgePrompt } from '../../engine/self-knowledge'
import { loadProjectContext } from '../../engine/agents'
import {
  materializeHistory,
  materializeModelHistory,
  saveAttachments
} from '../../engine/attachments'
import { findModel, loadCatalog, pickDefaultModel } from '../../engine/catalog'
import {
  loadConfig,
  saveConfig
} from '../../engine/config'
import {
  readAgentContext,
  writeAgentContext
} from '../../engine/context-store'
import { appendCurrentUser, compactMessages, contextBudget, stripImages } from '../../engine/context'
import { ensureCliArgs } from '../../engine/cli-connect'
import { cliStatus } from './clis'
import { platform } from '../platform'
import { TurnPresence } from '../presence'
import {
  appendMessage,
  createSession,
  readSession,
  toChatHistory,
  updateSession,
  upsertMessage,
} from '../../engine/sessions'
import { toolLogFromEvent } from '../../engine/tools'
import { cliBackend } from '../../engine/backends'
import { TurnCancellation } from '../../engine/turn-cancellation'
import { SubagentRetries } from '../../engine/subagent-retry'
import type { AgentBackendResult } from '../../engine/agent-backend'
import { readRoutingForTeam } from '../../engine/routing'
import { parseCliModelKey } from '../../shared/cli-key'
import { setEngineLanguage, tr } from '../../engine/i18n'
import type {
  CharlieCodeConfig,
  EngineEvent,
  PermissionDecision,
  PermissionRequest,
  ToolLog
} from '../../engine/types'
import type {
  ChatEventEnvelope,
  ChatSessionEnvelope,
  ChatStartPayload,
  ChatStartResult,
  PermissionEnvelope
} from '../../shared/ipc'

/**
 * One turn of the conversation: start, stream, permissions, stop.
 *
 * It was 470 lines inside `registerIpc` because it needs almost everything the
 * app owns. Here it receives the three things only the bootstrap can build: the
 * presence tracker, the context budget of a model, and the config writer the
 * agent uses on itself.
 */
export interface ChatDeps {
  presence: TurnPresence
  applyAgentConfig: (
    patch: AppConfigPatch,
    validKeys?: string[]
  ) => Promise<{ config: CharlieCodeConfig; path: string; summary: string }>
}

const inFlight = new Map<string, AbortController>()
/** One registry per running turn, so a card can stop a single worker. */
const cancellations = new Map<string, TurnCancellation>()
/** Retries of the failed workers of a running turn, per request. */
const subagentRetries = new Map<string, SubagentRetries>()

/** Permission prompts waiting for the renderer: permissionId → resolver. */
/**
 * The async turn behind a requestId. `chat:stop` waits for it: the final
 * message is persisted after the abort, and a caller that reloads the session
 * straight away must not read the last draft without its tail.
 */
const turns = new Map<string, Promise<void>>()
const permissionResolvers = new Map<string, (decision: PermissionDecision) => void>()
const permissionRequests = new Map<string, string>()

let presence!: TurnPresence
let applyAgentConfig!: ChatDeps['applyAgentConfig']

/**
 * Where a turn reports its stream and asks for permissions.
 *
 * The local window and the remote relay are two origins over the same turn:
 * extracting the service means a remote prompt hits the exact same checks,
 * session store and permission resolver as one typed in the app.
 */
export interface ChatOrigin {
  sender?: Electron.WebContents
  remote?: {
    onEvent: (envelope: ChatEventEnvelope) => void
    onSession: (envelope: ChatSessionEnvelope) => void
    onPermission: (envelope: PermissionEnvelope) => void
    /** The request was answered locally or remotely: every client closes it. */
    onPermissionResolved?: (permissionId: string) => void
  }
}

function sendLocal(origin: ChatOrigin, channel: string, payload: unknown): void {
  if (origin.sender && !origin.sender.isDestroyed()) origin.sender.send(channel, payload)
}

function broadcastLocal(channel: string, payload: unknown): void {
  for (const window of BrowserWindow.getAllWindows()) {
    if (!window.isDestroyed() && !window.webContents.isDestroyed()) {
      window.webContents.send(channel, payload)
    }
  }
}

/** Wires one permission request to local and remote clients; first answer wins. */
async function askUser(
  origin: ChatOrigin,
  requestId: string,
  request: PermissionRequest
): Promise<PermissionDecision> {
  const decision = await new Promise<PermissionDecision>((resolve) => {
    const timer = setTimeout(() => {
      permissionResolvers.delete(request.id)
      permissionRequests.delete(request.id)
      resolve('deny')
    }, 10 * 60 * 1000)

    permissionResolvers.set(request.id, (value) => {
      clearTimeout(timer)
      permissionResolvers.delete(request.id)
      permissionRequests.delete(request.id)
      resolve(value)
    })
    permissionRequests.set(request.id, requestId)
    const envelope: PermissionEnvelope = { requestId, request }
    if (origin.remote) {
      origin.remote.onPermission(envelope)
      // The local window sees the same request: a remote turn must never ask
      // for a write the person in front of the computer cannot see.
      broadcastLocal(tr("charliecode:chat:permission"), envelope)
    } else {
      sendLocal(origin, tr("charliecode:chat:permission"), envelope)
    }
  })
  origin.remote?.onPermissionResolved?.(request.id)

  if (decision === 'allow-always') {
    // Reload: the user may have changed a setting in the drawer while the turn
    // was running, and saving the snapshot taken at the start would lose it.
    const { config } = await loadConfig(platform)
    setEngineLanguage(config.language)
    const next: CharlieCodeConfig = structuredClone(config)
    if (request.tool === 'bash' && request.command) {
      const prefix = request.command.trim().split(/\s+/).slice(0, 2).join(' ')
      if (prefix && !next.agents.autoApproveCommands.includes(prefix)) {
        next.agents.autoApproveCommands.push(prefix)
      }
    } else if (!next.agents.autoApprove.includes(request.tool)) {
      next.agents.autoApprove.push(request.tool)
    }
    await saveConfig(platform, next)
  }

  return decision
}

export function respondPermission(permissionId: string, decision: PermissionDecision): void {
  permissionResolvers.get(permissionId)?.(decision)
}

/**
 * Runs one turn for whichever origin asked. The local IPC handler and the
 * remote bridge both call this; there is no second copy of the turn logic.
 */
export async function startChat(
  payload: ChatStartPayload,
  origin: ChatOrigin
): Promise<ChatStartResult> {
    if (!payload || typeof payload.requestId !== 'string' || typeof payload.text !== 'string') {
      return { ok: false, error: tr("Richiesta non valida.") }
    }
    if (inFlight.has(payload.requestId)) {
      return { ok: false, error: tr("Richiesta già in corso") }
    }
    const isRetry = payload.retry === true
    if (!isRetry && !payload.text.trim()) {
      return { ok: false, error: tr("Il messaggio è vuoto.") }
    }
    // A message without files simply has no `attachments` field: only a
    // malformed value is refused, never a plain text turn.
    if (payload.attachments !== undefined && !Array.isArray(payload.attachments)) {
      return { ok: false, error: tr("Allegati non validi.") }
    }
    if (payload.effort && !['none', 'low', 'high', 'max'].includes(payload.effort)) {
      return { ok: false, error: tr("Livello di effort non valido.") }
    }
    if (
      payload.maxOutputTokens !== undefined &&
      (!Number.isFinite(payload.maxOutputTokens) || payload.maxOutputTokens <= 0)
    ) {
      return { ok: false, error: tr("maxOutputTokens non valido.") }
    }

    const controller = new AbortController()
    inFlight.set(payload.requestId, controller)
    const cancellation = new TurnCancellation()
    cancellations.set(payload.requestId, cancellation)
    // Retries of this turn's workers: dropped with the turn, because the
    // parent has already integrated their results by then.
    const retries = new SubagentRetries()
    subagentRetries.set(payload.requestId, retries)

    const { config } = await loadConfig(platform)
    setEngineLanguage(config.language)
    const existing = payload.sessionId ? await readSession(platform, payload.sessionId) : undefined
    // Retry reruns the last user request in the same session: the user message
    // and the failed answer stay where they are on disk, and the new answer
    // replaces the failed message. The context sidecar from the failed turn
    // already ends with that user request, so nothing is duplicated.
    const retryText = isRetry
      ? ([...(existing?.messages ?? [])].reverse().find((message) => message.role === 'user')?.content ?? '')
      : payload.text
    if (isRetry && (!existing || !retryText.trim())) {
      return {
        ok: false,
        error: tr("Impossibile riprovare: nessuna richiesta precedente in questa chat.")
      }
    }
    // Free chat: no project needed. Tools work in the CharlieCode config
    // folder so the agent sees skills, plugins, routing and config (the
    // credentials file stays blocked inside the tools themselves).
    const chatOnly =
      payload.chatOnly === true || (existing?.chatOnly === true && !payload.workspacePath)

    // The renderer is untrusted: only projects the user actually opened are
    // accepted, so a remote page (or a bug) cannot point the agent at `~`.
    const allowed = new Set(
      [config.workspace, ...config.recentWorkspaces]
        .filter((entry): entry is string => Boolean(entry))
        .map((entry) => resolve(entry))
    )
    const requestedWorkspace = payload.workspacePath?.trim()
    if (requestedWorkspace && !allowed.has(resolve(requestedWorkspace))) {
      return {
        ok: false,
        error: tr("Il progetto richiesto non è tra quelli aperti di recente. Riaprilo dal selettore.")
      }
    }
    const sessionWorkspace =
      existing?.workspacePath && allowed.has(resolve(existing.workspacePath))
        ? existing.workspacePath
        : undefined
    const workspace = chatOnly
      ? undefined
      : requestedWorkspace ?? sessionWorkspace ?? config.workspace
    if (!chatOnly && !workspace) {
      return { ok: false, error: tr("Apri un progetto prima di inviare un messaggio.") }
    }
    if (workspace) {
      const workspaceInfo = await stat(workspace).catch(() => undefined)
      if (!workspaceInfo?.isDirectory()) {
        return { ok: false, error: tr("La cartella del progetto non esiste: {0}", [workspace]) }
      }
    }
    const toolWorkspace = chatOnly ? platform.configDir : (workspace as string)

    const session =
      existing ??
      (await createSession(platform, {
        id: payload.sessionId,
        ...(chatOnly ? { chatOnly: true } : { workspacePath: toolWorkspace }),
        modelKey: payload.modelKey,
        effort: payload.effort ?? config.effort
      }))

    // Attachments are validated and written before the stream starts, so a
    // rejected file never leaves a half turn on disk. A retry keeps the
    // original user message and its attachments untouched.
    let attachmentRefs: Awaited<ReturnType<typeof saveAttachments>> = []
    if (!isRetry) {
      try {
        attachmentRefs = await saveAttachments(
          platform,
          session.id,
          payload.userMessageId,
          payload.attachments ?? []
        )
      } catch (error) {
        return {
          ok: false,
          error: error instanceof Error ? error.message : String(error),
          sessionId: session.id
        }
      }

      await appendMessage(platform, session.id, {
        id: payload.userMessageId,
        role: 'user',
        content: payload.text,
        createdAt: new Date().toISOString(),
        ...(attachmentRefs.length > 0 ? { attachments: attachmentRefs } : {})
      })
    }
    await updateSession(platform, session.id, {
      modelKey: payload.modelKey,
      effort: payload.effort ?? config.effort,
      ...(chatOnly ? { chatOnly: true } : { workspacePath: toolWorkspace })
    })

    const turn = (async (): Promise<void> => {
      presence.startTurn(payload.requestId)
      let text = ''
      let usedModel = payload.modelKey
      let meta: string | undefined
      let failure: string | undefined
      let aborted = false
      let logs: ToolLog[] = []
      let fullHistory: import('ai').ModelMessage[] = []
      let newMessages: import('ai').ModelMessage[] | undefined
      let outcome: AgentBackendResult | undefined

      // The answer is persisted while it streams, so a crash or a quit does
      // not lose ten minutes of work. Drafts and the final version share the
      // message id, so the final `upsertMessage` replaces the draft.
      let streamed = ''
      let lastDraftAt = 0
      let draftChain: Promise<void> = Promise.resolve()
      const assistantCreatedAt = new Date().toISOString()

      const flushDraft = (): void => {
        if (!streamed.trim()) return
        const at = Date.now()
        // Rewriting the whole JSONL every 1.5s was O(n²) on long chats.
        if (at - lastDraftAt < 5_000) return
        lastDraftAt = at
        const content = streamed
        draftChain = draftChain
          .then(() =>
            upsertMessage(platform, session.id, {
              id: payload.assistantMessageId,
              role: 'assistant',
              content,
              createdAt: assistantCreatedAt,
              modelKey: usedModel
            })
          )
          .then(() => undefined)
          .catch(() => undefined)
      }

      const emit = (engineEvent: EngineEvent): void => {
        if (engineEvent.type === 'tool-call' || engineEvent.type === 'tool-result') {
          logs = toolLogFromEvent(engineEvent, logs)
        }
        if (engineEvent.type === 'delta' && !engineEvent.agentId) {
          streamed += engineEvent.text
          flushDraft()
        }
        if (engineEvent.type === 'start') usedModel = engineEvent.modelKey
        if (engineEvent.type === 'done') {
          aborted = Boolean(engineEvent.aborted)
          meta = [
            meta,
            engineEvent.steps ? `${engineEvent.steps} step` : undefined,
            engineEvent.toolCalls ? `${engineEvent.toolCalls} tool` : undefined,
            `ttft ${engineEvent.ttftMs}ms`,
            `totale ${engineEvent.ms}ms`,
            engineEvent.usage?.outputTokens
              ? `${engineEvent.usage.outputTokens} token`
              : undefined,
            aborted ? 'interrotto' : undefined
          ]
            .filter(Boolean)
            .join(' · ')
        }
        if (engineEvent.type === 'error') failure = engineEvent.message
        presence.event(payload.requestId, engineEvent)
        const envelope: ChatEventEnvelope = {
          requestId: payload.requestId,
          event: engineEvent
        }
        sendLocal(origin, tr("charliecode:chat:event"), envelope)
        origin.remote?.onEvent(envelope)
      }

      try {
        const stored = (await readSession(platform, session.id)) ?? session
        const savedContext = await readAgentContext(platform, session.id)
        // The sidecar is written at the end of a turn, so it never contains
        // the message that opens the next one: append it explicitly.
        if (isRetry) {
          // The failed assistant message has `error` and is filtered out of
          // toChatHistory; the sidecar from the failed turn ends with the user
          // request, so the retry starts exactly from where it stopped.
          fullHistory =
            savedContext.length > 0
              ? savedContext
              : await materializeModelHistory(platform, toChatHistory(stored))
        } else {
          const currentUser = await materializeModelHistory(platform, [
            {
              role: 'user',
              content: payload.text,
              ...(attachmentRefs.length > 0 ? { attachments: attachmentRefs } : {})
            }
          ])
          fullHistory =
            savedContext.length > 0
              ? appendCurrentUser(savedContext, currentUser)
              : await materializeModelHistory(platform, toChatHistory(stored))
        }
        const projectContext = chatOnly
          ? { system: '' }
          : await loadProjectContext(platform, toolWorkspace)
        const cliTarget = parseCliModelKey(payload.modelKey)
        const cliInfo = await cliStatus()

        if (cliTarget) {
          const savedProfile = cliInfo.profiles.find(
            (entry) => entry.profile.id === cliTarget.profileId
          )?.profile
          // Sending a message must not depend on the picker having been
          // opened first: a profile saved without a way to pass the prompt is
          // repaired here too.
          const profile = savedProfile
            ? await ensureCliArgs(
                platform,
                savedProfile,
                chatOnly ? toolWorkspace : workspace ?? platform.homeDir
              )
            : undefined
          if (!profile) {
            const message = tr("Il profilo CLI \"{0}\" non esiste più. Scegli un altro backend nel selettore.", [cliTarget.profileId])
            failure = message
            emit({ type: 'error', message })
          } else {
            // The briefing summarises older turns itself, so it gets the whole
            // transcript instead of the last forty messages.
            const history = await materializeHistory(
              platform,
              toChatHistory(stored, stored.messages.length)
            )
            // Documents are already inlined in the history by
            // `materializeHistory`, and the files live under the app config
            // dir: a CLI sandboxed to the project cannot open those paths, so
            // handing them over only made it answer that the attachments were
            // unavailable. Images are declared in the briefing instead.

            // A CLI backend has no `charliecode_config` tool, but it still
            // needs the architecture to guide the user instead of inventing.
            const cliRouting = await readRoutingForTeam(
              chatOnly ? undefined : toolWorkspace,
              platform.homeDir,
              typeof payload.teamId === 'string' ? payload.teamId : undefined
            )
            const cliTeamBrief = cliRouting.activeTeam?.instructions?.trim()
            const cliSystem = [
              projectContext.system,
              chatOnly ? buildSystemPrompt('', toolWorkspace, true) : '',
              selfKnowledgePrompt(config, {
                platform,
                appVersion: app.getVersion(),
                modelKey: payload.modelKey,
                ...(chatOnly ? {} : { workspace: toolWorkspace }),
                cliProfiles: cliInfo.profiles,
                routing: cliRouting,
                canApply: false
              }),
              cliTeamBrief
                ? [
                    tr("Istruzioni della squadra «{0}» (seguile quando orchestri il lavoro):", [
                      cliRouting.activeTeam?.name ?? ''
                    ]),
                    cliTeamBrief
                  ].join('\n')
                : ''
            ]
              .filter(Boolean)
              .join('\n\n')

            const result = await cliBackend({
              profile,
              ...(cliTarget.model ? { model: cliTarget.model } : {}),
              ...(payload.effort ? { effort: payload.effort } : {}),
              team: payload.team === true,
              ...(cliTeamBrief ? { teamInstructions: cliTeamBrief } : {}),
              prompt: retryText,
              history,
              system: cliSystem,
              home: platform.homeDir,
              stateDir: platform.configDir,
              // A team turn spawns several CLI processes: the user sees the
              // plan and can stop it before any of them starts.
              askPermission: (request) => askUser(origin, payload.requestId, request),
              cancellation,
              retries
            }).run({
              workspace: chatOnly ? toolWorkspace : workspace ?? platform.homeDir,
              mode: payload.mode ?? 'build',
              signal: controller.signal,
              emit
            })

            outcome = result

            // Import the CLI turn into the canonical context: the current
            // user message is already in `fullHistory`, so only the answer
            // is new.
            newMessages = [
              { role: 'assistant' as const, content: result.text || tr("(nessuna risposta)") }
            ]
          }
        } else {
          const { models } = await loadCatalog(platform, config)
          // The requested model may be gone (provider removed, model
          // retired, session restored from an older install). Falling back
          // here keeps a stale key from dead-ending the chat.
          const requested = findModel(models, payload.modelKey)
          const activeModel = requested ?? pickDefaultModel(models, config)
          const modelKey = activeModel?.key ?? payload.modelKey
          if (modelKey !== payload.modelKey) {
            usedModel = modelKey
            await updateSession(platform, session.id, { modelKey })
          }

          // The model gets a fitted context; the sidecar keeps the full one.
          // Images are dropped when the active model cannot see them, not
          // left in the request to make the provider answer 400.
          const vision = activeModel?.caps.vision ?? true
          const fitted = vision ? fullHistory : stripImages(fullHistory)
          const budget = contextBudget(activeModel?.caps)
          const history = compactMessages(fitted, { budget }).messages
          const system = buildSystemPrompt(projectContext.system, toolWorkspace, chatOnly)
          const routing = await readRoutingForTeam(
            chatOnly ? undefined : toolWorkspace,
            platform.homeDir,
            typeof payload.teamId === 'string' ? payload.teamId : undefined
          )

          outcome = await nativeBackend({
            request: {
              modelKey,
              messages: [],
              system,
              effort: payload.effort,
              // The engine owns the budget (`outputTokenBudget`: a quarter of the
              // model's window). A hard 4096 here cut a long `write` mid-file,
              // which is the exact bug that budget was introduced to fix.
              ...(payload.maxOutputTokens !== undefined
                ? { maxOutputTokens: Math.min(payload.maxOutputTokens, 32_000) }
                : {}),
              signal: controller.signal,
              mode: payload.mode ?? 'build',
              ...(payload.team ? { team: true } : {})
            },
            deps: {
              platform,
              config,
              models,
              cliProfiles: cliInfo.profiles,
              workspace: toolWorkspace,
              projectContext: projectContext.system,
              modelMessages: history,
              maxSteps: config.agents.maxSteps,
              subagentMaxSteps: config.agents.subagentMaxSteps,
              routing,
              appVersion: app.getVersion(),
              applyConfig: applyAgentConfig,
              askPermission: (request) => askUser(origin, payload.requestId, request),
              cancellation,
              retries,
              emit
            }
          }).run({
            workspace: toolWorkspace,
            mode: payload.mode ?? 'build',
            signal: controller.signal,
            emit
          })
        }

        // One result shape for both backends; the backend has already
        // reported its own start/done/error in the stream.
        if (outcome) {
          text = outcome.text
          usedModel = outcome.modelKey || usedModel
          aborted = outcome.aborted
          if (outcome.error) failure = outcome.error
          if (outcome.newMessages?.length) newMessages = outcome.newMessages
        }
      } catch (error) {
        failure = error instanceof Error ? error.message : String(error)
        const errorEnvelope: ChatEventEnvelope = {
          requestId: payload.requestId,
          event: { type: 'error', message: failure }
        }
        sendLocal(origin, tr("charliecode:chat:event"), errorEnvelope)
        origin.remote?.onEvent(errorEnvelope)
      } finally {
        inFlight.delete(payload.requestId)
        presence.endTurn(payload.requestId)
        cancellations.delete(payload.requestId)
        subagentRetries.delete(payload.requestId)

        // A stopped request must not leave the UI waiting for a permission.
        for (const [permissionId, requestId] of permissionRequests) {
          if (requestId !== payload.requestId) continue
          permissionResolvers.get(permissionId)?.('deny')
        }

        try {
          // Wait for a draft already queued, then replace it with the final
          // version: same id, no duplicate in the transcript.
          await draftChain
          await upsertMessage(platform, session.id, {
            id: payload.assistantMessageId,
            role: 'assistant',
            content: text || streamed,
            createdAt: new Date().toISOString(),
            modelKey: usedModel,
            error: failure,
            meta,
            ...(logs.length > 0 ? { tools: logs } : {})
          })
          // Persist the *full* history, not the compacted one the model saw:
          // compaction is a read-time view and must stay reversible. The
          // sidecar is written even when the turn produced no assistant
          // message, so the next turn still starts from the real context.
          const persisted = newMessages ?? []
          if (fullHistory.length > 0 || persisted.length > 0) {
            await writeAgentContext(platform, session.id, [...fullHistory, ...persisted])
          }
          const saved = await readSession(platform, session.id)
          const sessionEnvelope: ChatSessionEnvelope = {
            requestId: payload.requestId,
            sessionId: session.id,
            title: saved?.title ?? session.title,
            updatedAt: saved?.updatedAt ?? new Date().toISOString()
          }
          sendLocal(origin, tr("charliecode:chat:session"), sessionEnvelope)
          origin.remote?.onSession(sessionEnvelope)
        } catch (persistError) {
          console.error(tr("[charliecode] impossibile salvare la sessione:"), persistError)
        }
        turns.delete(payload.requestId)
      }
    })()
    turns.set(payload.requestId, turn)
    void turn

    return { ok: true, sessionId: session.id }
}

export async function stopChat(requestId: string): Promise<void> {
  // Read before aborting: the turn's own `finally` removes the entry.
  const turn = turns.get(requestId)
  inFlight.get(requestId)?.abort()
  inFlight.delete(requestId)
  for (const [permissionId, owner] of permissionRequests) {
    if (owner !== requestId) continue
    permissionResolvers.get(permissionId)?.('deny')
  }
  await turn?.catch(() => undefined)
}

export function registerChatIpc(deps: ChatDeps): void {
  presence = deps.presence
  applyAgentConfig = deps.applyAgentConfig

  ipcMain.handle(tr("charliecode:chat:permission-response"), (_event, permissionId: string, decision: PermissionDecision): void => {
    respondPermission(permissionId, decision)
  })

  ipcMain.handle(
    tr("charliecode:chat:start"),
    async (event, payload: ChatStartPayload): Promise<ChatStartResult> =>
      startChat(payload, { sender: event.sender })
  )

  ipcMain.handle(tr("charliecode:chat:stop"), async (_event, requestId: string): Promise<void> => {
    await stopChat(requestId)
  })

/**
 * Stops one subagent of a running turn. The renderer is untrusted: the ids
 * only address a registry this process created, so an unknown or stale id is
 * simply a late click and answers false.
 */
ipcMain.handle(
  tr("charliecode:chat:cancel-subagent"),
  (_event, payload: { requestId?: unknown; agentId?: unknown }): boolean => {
    if (typeof payload?.requestId !== 'string' || typeof payload?.agentId !== 'string') {
      return false
    }
    return cancellations.get(payload.requestId)?.cancel(payload.agentId) ?? false
  }
)

/**
 * Runs one failed subagent again while its turn is still going. Same agent
 * id, so the card turns from red to running and back. False when the worker
 * is unknown (a late click) or already running (a double click).
 */
ipcMain.handle(
  tr("charliecode:chat:retry-subagent"),
  async (_event, payload: { requestId?: unknown; agentId?: unknown }): Promise<boolean> => {
    if (typeof payload?.requestId !== 'string' || typeof payload?.agentId !== 'string') {
      return false
    }
    const retries = subagentRetries.get(payload.requestId)
    if (!retries) return false
    return retries.run(payload.agentId)
  }
)

}
