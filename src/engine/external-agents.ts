import { execFile, spawn, type ChildProcess } from 'node:child_process'
import { mkdir, readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, join } from 'node:path'
import { writeFileAtomic } from './atomic-write'
import { spawnTarget } from './cli-shim'
import { modelNamesFromOutput } from './model-list'
import { asRecord, oneLine, sleep } from './util'
import type { CliProfile, EffortLevel } from './types'

import { findBinary, resolveBinaryViaShell } from './cli-discovery'
import { tr } from './i18n'
export { candidatePathsFor, findBinary, resolveBinaryViaShell, searchBinaries } from './cli-discovery'
export type { BinaryMatch } from './cli-discovery'

/**
 * User-defined CLIs as workers.
 *
 * CharlieCode ships no product presets. A CLI is a command with an argv array
 * and a description of how it prints a turn; everything else is the user's
 * business. That keeps the app honest for anyone: a corporate wrapper, a
 * personal script and a well-known agent CLI are all just profiles.
 *
 * Rules that matter:
 *  - `args` is an argv array, never a shell string, so the prompt is data;
 *  - the prompt goes as the last argument by default, or on stdin;
 *  - a non-zero exit, a timeout and an abort are all failures, even when the
 *    CLI printed something before dying;
 *  - the whole process tree is killed: an agent CLI spawns tools of its own.
 */


export interface AgentRunOptions {
  prompt: string
  model?: string
  /** Reasoning effort the user picked for this turn. */
  effort?: EffortLevel
  /**
   * Continue the CLI's own previous session in this workspace instead of
   * paying for the whole briefing again. Only used when the profile declares
   * `continueArgs`.
   */
  continueSession?: boolean
  /** Let the CLI modify files and run commands. Off unless the user opts in. */
  auto?: boolean
  /** Read-only exploration. */
  plan?: boolean
  workspace: string
}

export interface ExternalRunResult {
  text: string
  /**
   * Everything the CLI wrote to stdout, before any format parsing. A plan or
   * any other structured answer must be read from here: `text` is the chat
   * text a format may have extracted (and a JSON line may extract nothing).
   */
  raw: string
  /** Exit code, or -1 when the process was killed. */
  code: number
  stderr: string
  ms: number
  /** The process had to be killed for exceeding the timeout. */
  timedOut: boolean
  /** The user stopped the turn. */
  aborted: boolean
  /** Human-readable failure, when there is one. */
  error?: string
  /**
   * The command line that ran, with the prompt shortened. A CLI that answers
   * with a bare `ERROR` gives the user nothing to act on; the command is what
   * lets them reproduce the failure in their own terminal.
   */
  command?: string
  /** A note for the user when the turn succeeded after a fallback. */
  warning?: string
}

const MAX_OUTPUT = 2 * 1024 * 1024
/**
 * No default timeout: a reasoning model can think for a long time without
 * printing anything, and killing it at 10 minutes cut real work in half.
 * The user can still set `timeoutSeconds` on a profile (or hooks.timeoutMs)
 * when a CLI must be bounded.
 */
/** How many times a models command that printed nothing is repeated. */
const MODEL_LIST_ATTEMPTS = 3
/** A cold CLI answers with an empty list; a couple of seconds later it knows. */
const MODEL_LIST_RETRY_MS = 2_500
/** A probe slower than this is not a cold start: repeating it wastes time. */
const MODEL_LIST_RETRY_MAX_MS = 30_000
/**
 * How fast a failure must be to read as "the arguments were rejected". A CLI
 * that does not accept the model flag dies before doing anything; a turn that
 * ran for a minute did real work and must not be repeated.
 */
const FAST_FAILURE_WINDOW_MS = 20_000
const PLACEHOLDER = /\{(prompt|workspace|model|effort)\}/g

/* ------------------------------- argv ---------------------------------- */

interface ExpandOptions extends AgentRunOptions {
  effortValue?: string
}

/** Separators a variant is joined with: `provider/model#high`, `model:high`. */
const EFFORT_JOINERS = /[#:@/,]+$/

function expand(value: string, options: ExpandOptions): string | undefined {
  let missing = false
  let emptiedEffort = false
  // `{effort}` alone is the value of the effort flag: with no effort the flag
  // goes away with it. Inside a larger argument it is a suffix on something
  // else (`{model}#{effort}`), so it disappears on its own and the model the
  // user picked still reaches the CLI.
  const wholeArgument = value.trim() === '{effort}'
  const expanded = value.replace(PLACEHOLDER, (_match, name: string) => {
    if (name === 'prompt') return options.prompt
    if (name === 'workspace') return options.workspace
    if (name === 'model') {
      if (options.model) return options.model
      missing = true
      return ''
    }
    if (options.effortValue) return options.effortValue
    if (wholeArgument) {
      missing = true
      return ''
    }
    emptiedEffort = true
    return ''
  })
  // An argument that only makes sense with a model or an effort disappears
  // instead of being sent as an empty string the CLI would reject.
  if (missing) return undefined
  // A joiner left behind by the absent variant (`acme/uno#`) would be a broken
  // model name, not an empty suffix.
  return emptiedEffort ? expanded.replace(EFFORT_JOINERS, '') : expanded
}

function expandAll(values: string[], options: ExpandOptions): string[] {
  const output: string[] = []
  for (const value of values) {
    const expanded = expand(value, options)
    if (expanded === undefined) {
      // An argument that only makes sense with a model disappears together
      // with the flag that introduced it: `--model {model}` must not become
      // `--model` followed by the prompt.
      const previous = output[output.length - 1]
      if (previous && previous.startsWith('-')) output.pop()
      continue
    }
    output.push(expanded)
  }
  return output
}

/**
 * Maps CharlieCode's four levels to the values a CLI advertises in `--help`.
 * `none` means "do not pass anything": the CLI default is the default.
 */
export function effortValue(profile: CliProfile, effort: EffortLevel): string {
  if (effort === 'none') return ''
  const values = profile.effortValues ?? []
  if (values.length === 0) return effort
  if (effort === 'low') return values[0] ?? effort
  if (effort === 'max') return values[values.length - 1] ?? effort
  const high = values.find((value) => /high|strong|deep/i.test(value))
  return high ?? values[Math.max(0, values.length - 2)] ?? effort
}

/** True when `{effort}` is part of the model string (`provider/model#variant`). */
export function effortInModel(profile: CliProfile): boolean {
  return [...(profile.modelArgs ?? []), ...profile.args].some((arg) => arg.includes('{effort}'))
}

/** True when the profile can carry an effort at all: a flag or a variant. */
export function usesEffort(profile: CliProfile): boolean {
  return Boolean(profile.effortArgs?.length) || effortInModel(profile)
}

/** The effort levels the picker offers for this profile. */
export function profileEfforts(profile: CliProfile): EffortLevel[] {
  return usesEffort(profile) ? ['none', 'low', 'high', 'max'] : ['none']
}

/** The optional argv groups a profile adds to a turn. */
export type FlagGroup =
  | 'model'
  | 'effort'
  | 'plan'
  | 'auto'
  | 'continue'
  | 'output'
  | 'thinking'

/**
 * Where a group sits in the argv. `after` is the default, after the profile's
 * own arguments (`cli run --yolo`). `before` puts it in front of them, which is
 * where a CLI that only knows the flag globally expects it (`cli --yolo run`).
 * `off` leaves the group out of this turn.
 */
export type FlagPlacement = 'after' | 'before' | 'off'

export type FlagPlacements = Partial<Record<FlagGroup, FlagPlacement>>

/** Everything a turn knows about the flags the CLI already refused. */
export interface ArgvAdjustments {
  placements?: FlagPlacements
  /** Flags the CLI refused that sat in the profile's own `args`. */
  refusedArgs?: string[]
}

/**
 * Takes the prompt out of an argv, also inside a flag that wraps it
 * (`-p {prompt}`), so stdin is the only place it travels.
 */
function withoutPrompt(args: string[], prompt: string): string[] {
  if (!prompt) return args
  const output: string[] = []
  for (const arg of args) {
    if (arg === prompt) continue
    if (arg.includes(prompt)) {
      const cleaned = arg.split(prompt).join('').trimEnd()
      if (cleaned.length > 0) output.push(cleaned)
      continue
    }
    output.push(arg)
  }
  return output
}

/**
 * Builds the argv for one task. Exported because the settings panel shows the
 * exact command before the user saves it: no surprises at spawn time.
 *
 * `placements` exists because a CLI can document a flag at the top level and
 * reject it after the subcommand that runs the prompt: the same flag has to
 * move in front of `args`, or disappear.
 */
export function buildCliArgs(
  profile: CliProfile,
  options: AgentRunOptions,
  adjustments: ArgvAdjustments = {}
): string[] {
  const placements = adjustments.placements ?? {}
  // `{effort}` can sit here too, next to the model or in the model name.
  const effort = options.effort ? effortValue(profile, options.effort) : ''
  const base = withoutRefusedArgs(
    expandAll(profile.args, { ...options, effortValue: effort }),
    adjustments.refusedArgs ?? []
  )
  const hasPrompt = profile.args.some((arg) => arg.includes('{prompt}'))
  const before: string[] = []
  const after: string[] = []

  const place = (group: FlagGroup, args: string[]): void => {
    const where = placements[group] ?? 'after'
    if (where === 'off' || args.length === 0) return
    if (where === 'before') before.push(...args)
    else after.push(...args)
  }

  if (options.model) {
    const alreadyPlaced = profile.args.some((arg) => arg.includes('{model}'))
    if (profile.modelArgs?.length) {
      // The effort can live here instead of in a flag of its own:
      // `--model provider/model#variant`.
      place('model', expandAll(profile.modelArgs, { ...options, effortValue: effort }))
    } else if (!alreadyPlaced) {
      // Almost every coding CLI spells this flag the same way. The profile
      // editor overrides it when a CLI disagrees, so a missing `modelArgs`
      // never turns the model picker into a dead control.
      place('model', ['--model', options.model])
    }
  }

  if (effort && profile.effortArgs?.length) {
    place('effort', expandAll(profile.effortArgs, { ...options, effortValue: effort }))
  }

  if (options.continueSession && profile.continueArgs?.length) {
    place('continue', expandAll(profile.continueArgs, options))
  }

  if (options.plan && profile.planArgs?.length) {
    place('plan', expandAll(profile.planArgs, options))
  }
  if (options.auto && profile.autoArgs?.length) {
    place('auto', expandAll(profile.autoArgs, options))
  }

  // The structured format belongs to the turn that prints it, so it is added
  // even when the user did not choose a model or a mode.
  if (profile.outputArgs?.length) {
    place('output', expandAll(profile.outputArgs, options))
  }

  if (profile.thinkingArgs?.length) {
    place('thinking', expandAll(profile.thinkingArgs, options))
  }

  const argv = [...before, ...base, ...after]
  if (profile.promptMode !== 'stdin' && !hasPrompt) argv.push(options.prompt)
  return argv
}

/** True when the prompt must be written to stdin instead of argv. */
export function promptOnStdin(profile: CliProfile): boolean {
  return profile.promptMode === 'stdin'
}

/** Display form of a command, quoted only for reading. */
export function formatCommand(command: string, args: string[]): string {
  const quote = (value: string): string =>
    /[\s"'$`\\]/.test(value) ? `"${value.replace(/(["\\$`])/g, '\\$1')}"` : value
  return [command, ...args.map(quote)].join(' ')
}

/* ------------------------ flags the CLI rejected ------------------------ */

/**
 * Every CLI spells "I do not know this flag" a little differently. These are
 * the shapes seen in the wild (`Unknown flag: --yolo`, `unexpected argument
 * '--x'`, `--x is not a valid option`), never a product name.
 */
const UNKNOWN_FLAG_PATTERNS: RegExp[] = [
  /unknown\s+(?:flag|option|argument)s?\s*[:=]?\s*["'`]?(-{1,2}[A-Za-z0-9][\w-]*)/gi,
  /unrecogni[sz]ed\s+(?:flag|option|argument)\s*[:=]?\s*["'`]?(-{1,2}[A-Za-z0-9][\w-]*)/gi,
  /(?:invalid|illegal|bad)\s+(?:flag|option)\s*[:=]?\s*["'`]?(-{1,2}[A-Za-z0-9][\w-]*)/gi,
  /(?:unexpected|unsupported)\s+(?:argument|flag|option)\s*["'`]?(-{1,2}[A-Za-z0-9][\w-]*)/gi,
  /(-{1,2}[A-Za-z0-9][\w-]*)\s+(?:is\s+)?not\s+(?:a\s+)?(?:valid|recogni[sz]ed|known|supported)\s+(?:flag|option)/gi,
  /(?:flag|option)\s+["'`]?(-{1,2}[A-Za-z0-9][\w-]*)["'`]?\s+(?:is\s+)?not\s+(?:recogni[sz]ed|known|supported|defined)/gi
]

function normalizeFlag(raw: string): string | undefined {
  const value =
    raw
      .replace(/["'`.,;:!?)\]}]+$/g, '')
      .split('=')[0]
      ?.trim() ?? ''
  return /^-{1,2}[A-Za-z][\w-]*$/.test(value) ? value.toLowerCase() : undefined
}

/** The flags a CLI's own error message names as unknown. */
export function rejectedFlags(output: string): string[] {
  const found = new Set<string>()
  for (const pattern of UNKNOWN_FLAG_PATTERNS) {
    for (const match of output.matchAll(pattern)) {
      const flag = normalizeFlag(match[1] ?? '')
      if (flag) found.add(flag)
    }
  }
  return [...found]
}

/**
 * Only a fast failure that produced no answer reads as "the arguments were
 * rejected": a turn that ran for a minute did real work and is never repeated.
 */
/**
 * A failure that produced no answer and came back immediately: the arguments
 * were rejected before the CLI did any work. Exported because the caller that
 * built the prompt (a CLI turn) needs the same judgement to decide whether a
 * lost session is worth retrying with the full briefing.
 */
export function failedFast(result: ExternalRunResult): boolean {
  if (result.aborted || result.timedOut) return false
  if (result.code === 0 || !result.error) return false
  if (result.text.trim()) return false
  return result.ms < FAST_FAILURE_WINDOW_MS
}

function groupFlags(profile: CliProfile, options: AgentRunOptions): [FlagGroup, string[]][] {
  return [
    ['model', profile.modelArgs?.length ? profile.modelArgs : options.model ? ['--model'] : []],
    ['effort', profile.effortArgs ?? []],
    ['continue', profile.continueArgs ?? []],
    ['plan', profile.planArgs ?? []],
    ['auto', profile.autoArgs ?? []],
    ['output', profile.outputArgs ?? []],
    ['thinking', profile.thinkingArgs ?? []]
  ]
}

/**
 * Takes a refused flag out of the profile's own argv, with the value that
 * follows it: leaving `--yolo` out of `run --yolo` is the fix, leaving its
 * value behind would be a new error. A plain word is never touched.
 */
function withoutRefusedArgs(args: string[], refused: string[]): string[] {
  if (refused.length === 0) return args
  const output: string[] = []
  for (let index = 0; index < args.length; index++) {
    const arg = args[index] ?? ''
    const flag = normalizeFlag(arg)
    if (!flag || !refused.includes(flag)) {
      output.push(arg)
      continue
    }
    const next = args[index + 1]
    if (!arg.includes('=') && next !== undefined && !next.startsWith('-')) index++
  }
  return output
}

/** One flag the CLI said it does not know, and where it came from. */
export interface RefusedFlag {
  /** The group we added it with, or `args` when the profile's argv has it. */
  group: FlagGroup | 'args'
  flag: string
}

/**
 * The flags we added that the CLI says it does not know, with the group they
 * belong to. A flag written by the user inside `args` is not ours to remove:
 * it never matches a group, so it never triggers a repeat.
 */
export function rejectedGroups(
  profile: CliProfile,
  options: AgentRunOptions,
  result: ExternalRunResult,
  adjustments: ArgvAdjustments = {}
): RefusedFlag[] {
  if (!failedFast(result)) return []
  const output = `${result.stderr}\n${result.raw}`.slice(-4_000)
  const flags = rejectedFlags(output)
  if (flags.length === 0) return []

  const placements = adjustments.placements ?? {}
  const refusedArgs = adjustments.refusedArgs ?? []
  const matches: RefusedFlag[] = []
  for (const [group, args] of groupFlags(profile, options)) {
    if ((placements[group] ?? 'after') === 'off') continue
    for (const arg of args) {
      const flag = normalizeFlag(arg)
      if (flag && flags.includes(flag)) matches.push({ group, flag })
    }
  }

  // The same flag can sit in the profile's own argv instead: the user copied
  // it from the CLI's help, or an older connect step put it there.
  for (const arg of profile.args) {
    const flag = normalizeFlag(arg)
    if (!flag || !flags.includes(flag) || refusedArgs.includes(flag)) continue
    matches.push({ group: 'args', flag })
  }
  return matches
}

/**
 * Flags a CLI already refused, remembered per profile signature: the next turn
 * does not pay the failed process again. Editing the profile changes the
 * signature, so a corrected profile is never stuck with an old decision.
 *
 * The decision also survives a restart (see `rememberFlags`): the first turn
 * after every launch used to pay the failed process again, which on a slow CLI
 * is most of the wait before the first token.
 */
const refusedFlagsByProfile = new Map<string, ArgvAdjustments>()

/** Where the learned decisions live, inside the app config dir. */
const LEARNED_FILE = 'cli-learned.json'

interface LearnedEntry {
  /** The profile as it was when the flag was refused: an edit invalidates it. */
  signature: string
  placements?: FlagPlacements
  refusedArgs?: string[]
}

function learnedFilePath(stateDir: string): string {
  return join(stateDir, LEARNED_FILE)
}

function readPlacements(value: unknown): FlagPlacements {
  const placements: FlagPlacements = {}
  if (typeof value !== 'object' || value === null) return placements
  for (const [group, where] of Object.entries(value as Record<string, unknown>)) {
    if (!['model', 'effort', 'plan', 'auto', 'continue'].includes(group)) continue
    if (where !== 'after' && where !== 'before' && where !== 'off') continue
    placements[group as FlagGroup] = where
  }
  return placements
}

function readRefused(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return value
    .filter((entry): entry is string => typeof entry === 'string')
    .filter((entry) => normalizeFlag(entry) !== undefined)
    .slice(0, 16)
}

/** One read per state dir per run: the file is small, the launch is not. */
const learnedLoads = new Map<string, Promise<void>>()

async function loadLearned(stateDir?: string): Promise<void> {
  if (!stateDir) return
  const pending = learnedLoads.get(stateDir)
  if (pending) return pending

  const load = (async (): Promise<void> => {
    try {
      const parsed: unknown = JSON.parse(await readFile(learnedFilePath(stateDir), 'utf8'))
      if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return
      for (const entry of Object.values(parsed as Record<string, unknown>)) {
        const record = entry as Record<string, unknown> | null
        if (!record || typeof record.signature !== 'string') continue
        refusedFlagsByProfile.set(record.signature, {
          placements: readPlacements(record.placements),
          refusedArgs: readRefused(record.refusedArgs)
        })
      }
    } catch {
      // No file yet, or one we cannot read: memory only. Learning again costs
      // a single failed process, never a broken turn.
    }
  })()
  learnedLoads.set(stateDir, load)
  return load
}

/** Writes are serialised: a team turn learns the same flag from three CLIs. */
let learnedWrites: Promise<void> = Promise.resolve()

function rememberFlags(
  stateDir: string | undefined,
  profile: CliProfile,
  signature: string,
  adjustments: ArgvAdjustments
): Promise<void> {
  refusedFlagsByProfile.set(signature, adjustments)
  if (!stateDir) return Promise.resolve()

  const placements = adjustments.placements ?? {}
  const refusedArgs = adjustments.refusedArgs ?? []
  const entry: LearnedEntry = {
    signature,
    ...(Object.keys(placements).length > 0 ? { placements } : {}),
    ...(refusedArgs.length > 0 ? { refusedArgs } : {})
  }
  const path = learnedFilePath(stateDir)

  learnedWrites = learnedWrites
    .then(async () => {
      let all: Record<string, LearnedEntry> = {}
      try {
        const parsed: unknown = JSON.parse(await readFile(path, 'utf8'))
        if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) {
          all = parsed as Record<string, LearnedEntry>
        }
      } catch {
        // First time: the file is created below.
      }
      all[profile.id] = entry
      await mkdir(stateDir, { recursive: true })
      await writeFileAtomic(path, `${JSON.stringify(all, null, 2)}\n`)
    })
    .catch(() => undefined)
  return learnedWrites
}

function profileSignature(profile: CliProfile): string {
  return JSON.stringify([
    profile.id,
    profile.command,
    profile.args,
    profile.modelArgs ?? [],
    profile.effortArgs ?? [],
    profile.planArgs ?? [],
    profile.autoArgs ?? [],
    profile.continueArgs ?? []
  ])
}

/* ------------------------------- parsing -------------------------------- */

/**
 * Escape sequences a CLI writes even when it was asked for plain text: colours,
 * cursor moves, hyperlinks, spinner frames rewritten with `\r`.
 */
const ANSI_PATTERNS: RegExp[] = [
  /\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)?/g, // OSC: window title, hyperlinks
  /\u001b[P^_][\s\S]*?\u001b\\/g, // DCS/PM/APC strings
  /\u001b\[[0-9;?]*[ -/]*[@-~]/g, // CSI: colours, cursor, erase-line
  /\u001b[@-_]/g // single-character escapes
]

/**
 * Output as the human saw it in a terminal.
 *
 * A CLI prints progress on one line and rewrites it with `\r`; the raw stream
 * carries every frame. Left in place, the escapes reached the transcript, where
 * they broke the Markdown block parser: a heading behind `\u001b[1m` stayed a
 * paragraph with a literal `##` in it, and a spinner's frames ran into the
 * answer. Only the last frame of a rewritten line is what anybody saw.
 */
export function cleanCliText(text: string): string {
  let stripped = text
  for (const pattern of ANSI_PATTERNS) stripped = stripped.replace(pattern, '')
  return stripped
    .split('\n')
    .map((line) => {
      const cr = line.lastIndexOf('\r')
      return cr >= 0 ? line.slice(cr + 1) : line
    })
    .join('\n')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '')
}

/** One line of output, cleaned. Leading spaces are kept: they are indentation. */
export function cleanCliLine(line: string): string {
  return cleanCliText(line).trimEnd()
}

function parseJson(line: string): Record<string, unknown> | undefined {
  const trimmed = line.trim()
  if (!trimmed.startsWith('{') && !trimmed.startsWith('[')) return undefined
  try {
    return asRecord(JSON.parse(trimmed))
  } catch {
    return undefined
  }
}

/** Reads a dot path (`message.content`) from a parsed object. */
function readPath(value: unknown, path: string): unknown {
  let current: unknown = value
  for (const segment of path.split('.')) {
    const record = asRecord(current)
    if (!record) return undefined
    current = record[segment]
  }
  return current
}

function textOfContent(content: unknown): string | undefined {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return undefined
  const pieces = content
    .map((part) => {
      const record = asRecord(part)
      return record?.type === 'text' && typeof record.text === 'string' ? record.text : ''
    })
    .filter(Boolean)
  return pieces.length > 0 ? pieces.join('') : undefined
}

/**
 * Pulls visible text out of one parsed line. Covers the shapes agent CLIs
 * actually emit, without naming any of them: plain `text`, OpenAI-style
 * `choices[].delta.content`, assistant messages with content parts, and final
 * `run_result`/`result` objects.
 */
export function extractText(event: Record<string, unknown>, textPath?: string): string | undefined {
  if (textPath) {
    const value = readPath(event, textPath)
    if (typeof value === 'string' && value) return value
  }

  if (typeof event.text === 'string' && event.text) return event.text
  if (typeof event.delta === 'string' && event.delta) return event.delta
  if (typeof event.content === 'string' && event.content) return event.content
  if (typeof event.result === 'string' && event.result) return event.result
  if (typeof event.response === 'string' && event.response) return event.response
  if (typeof event.message === 'string' && event.message) return event.message

  const part = asRecord(event.part)
  if (part && typeof part.text === 'string' && part.text) return part.text

  const message = asRecord(event.message)
  if (message) {
    const fromParts = textOfContent(message.content)
    if (fromParts) return fromParts
    if (typeof message.content === 'string' && message.content) return message.content
  }

  const choices = Array.isArray(event.choices) ? event.choices : []
  for (const choice of choices) {
    const record = asRecord(choice)
    const delta = asRecord(record?.delta)
    if (typeof delta?.content === 'string' && delta.content) return delta.content
    const choiceMessage = asRecord(record?.message)
    if (typeof choiceMessage?.content === 'string' && choiceMessage.content) {
      return choiceMessage.content
    }
  }

  return undefined
}

/**
 * Pulls the reasoning a CLI streams before its answer.
 *
 * Every agent CLI shows the model thinking, and each one names it differently:
 * a `reasoning_content` field, a `thinking` part, an `analysis` delta. Reading
 * only the answer left the panel blank for the whole wait, which reads as a
 * stuck app. Thinking is never mixed into `text`: it is the model's monologue
 * and must not enter the answer, the session or the next briefing.
 */
export function extractThinking(
  event: Record<string, unknown>,
  thinkingPath?: string
): string | undefined {
  if (thinkingPath) {
    const value = readPath(event, thinkingPath)
    if (typeof value === 'string' && value) return value
  }

  for (const key of ['reasoning_content', 'reasoning', 'thinking', 'thought']) {
    const value = event[key]
    if (typeof value === 'string' && value) return value
  }

  const part = asRecord(event.part)
  if (part && typeof part.type === 'string' && /think|reason|analysis/i.test(part.type)) {
    const text = thinkingText(part)
    if (text) return text
  }

  const message = asRecord(event.message)
  if (message) {
    for (const key of ['reasoning_content', 'reasoning', 'thinking', 'thought']) {
      const value = message[key]
      if (typeof value === 'string' && value) return value
    }
  }
  if (message && Array.isArray(message.content)) {
    const pieces = message.content
      .map((entry) => {
        const record = asRecord(entry)
        if (!record || typeof record.type !== 'string') return ''
        return /think|reason|analysis/i.test(record.type) ? (thinkingText(record) ?? '') : ''
      })
      .filter(Boolean)
    if (pieces.length > 0) return pieces.join('')
  }

  const choices = Array.isArray(event.choices) ? event.choices : []
  for (const choice of choices) {
    const delta = asRecord(asRecord(choice)?.delta)
    if (!delta) continue
    for (const key of ['reasoning_content', 'reasoning']) {
      const value = delta[key]
      if (typeof value === 'string' && value) return value
    }
  }

  // A line that declares itself as reasoning carries the chunk elsewhere.
  const type = typeof event.type === 'string' ? event.type : ''
  if (/^(thinking|reasoning|analysis|thought)([_-]?(delta|chunk|part))?$/i.test(type)) {
    return thinkingText(event)
  }

  return undefined
}

/** The text of a reasoning object, whatever it calls the field. */
function thinkingText(value: unknown): string | undefined {
  const record = asRecord(value)
  if (!record) return undefined
  for (const key of ['text', 'thinking', 'reasoning', 'content', 'delta']) {
    const inner = record[key]
    if (typeof inner === 'string' && inner) return inner
  }
  return undefined
}

/** Pulls a tool/activity name out of one parsed line. */
export function extractActivity(
  event: Record<string, unknown>,
  activityPath?: string
): string | undefined {
  if (activityPath) {
    const value = readPath(event, activityPath)
    if (typeof value === 'string' && value) return value
  }

  const type = typeof event.type === 'string' ? event.type : ''
  if (typeof event.tool === 'string' && event.tool) return event.tool
  if (typeof event.name === 'string' && /tool|function|action/i.test(type)) return event.name

  const part = asRecord(event.part)
  if (typeof part?.tool === 'string' && part.tool) return part.tool
  if (typeof part?.name === 'string' && /tool/i.test(type)) return part.name

  const message = asRecord(event.message)
  if (Array.isArray(message?.content)) {
    for (const entry of message.content) {
      const record = asRecord(entry)
      if (record?.type === 'tool_use' && typeof record.name === 'string') return record.name
      if (record?.type === 'tool_call' && typeof record.name === 'string') return record.name
    }
  }

  return undefined
}

/* ----------------------------- tool events ------------------------------ */

/**
 * One tool call a CLI reported, already normalised.
 *
 * A CLI that prints structured events says what it is doing — a shell command,
 * a file it reads or writes, a worker it delegated to. Turned into a row, that
 * is the difference between "sta scrivendo" for two minutes and a transcript
 * that shows the work as it happens.
 */
export interface CliToolEvent {
  /** Stable id of the call inside the CLI's stream. */
  id: string
  /** Canonical name, so the row gets its icon (`shell` → `bash`). */
  name: string
  title: string
  status: 'running' | 'ok' | 'error'
  input?: Record<string, unknown>
  output?: string
  summary?: string
  ms?: number
  /** A delegated worker, when the tool is a subagent rather than a command. */
  subagent?: { name: string; description: string }
}

/** The names different CLIs give the same tool. */
const TOOL_ALIASES: Record<string, string> = {
  shell: 'bash',
  bash: 'bash',
  exec: 'bash',
  execute: 'bash',
  terminal: 'bash',
  command: 'bash',
  read: 'read',
  readfile: 'read',
  read_file: 'read',
  view: 'read',
  write: 'write',
  writefile: 'write',
  write_file: 'write',
  create: 'write',
  edit: 'edit',
  patch: 'edit',
  multiedit: 'edit',
  multi_edit: 'edit',
  apply_patch: 'edit',
  replace: 'edit',
  grep: 'grep',
  search: 'grep',
  ripgrep: 'grep',
  glob: 'glob',
  find: 'glob',
  list: 'ls',
  ls: 'ls',
  listdir: 'ls',
  webfetch: 'webfetch',
  fetch: 'webfetch',
  task: 'task',
  subagent: 'task',
  agent: 'task',
  delegate: 'task'
}

function canonicalTool(name: string): string {
  const cleaned = name.trim().toLowerCase()
  return TOOL_ALIASES[cleaned] ?? cleaned
}

/** The text of a tool result, whatever shape the CLI used for it. */
function textOfOutput(value: unknown): string | undefined {
  if (typeof value === 'string') return value || undefined
  if (Array.isArray(value)) {
    const pieces = value
      .map((entry) => textOfOutput(entry))
      .filter((entry): entry is string => Boolean(entry))
    return pieces.length > 0 ? pieces.join('\n') : undefined
  }
  const record = asRecord(value)
  if (!record) return undefined
  for (const key of ['text', 'content', 'output', 'message', 'result']) {
    const inner = record[key]
    if (typeof inner === 'string' && inner) return inner
    const nested = Array.isArray(inner) ? textOfOutput(inner) : undefined
    if (nested) return nested
  }
  return undefined
}

/** Arguments a CLI printed as a JSON string instead of an object. */
function parseArguments(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'string' ? parseJson(value) : undefined
}

function toolStatus(value: unknown): 'running' | 'ok' | 'error' {
  const status = typeof value === 'string' ? value.toLowerCase() : ''
  if (/^(completed|complete|ok|success|succeeded|done)$/.test(status)) return 'ok'
  if (/^(error|failed|failure|denied|cancelled|canceled)$/.test(status)) return 'error'
  return 'running'
}

/**
 * The one line that says what a tool is doing: the command for a shell, the
 * path for a read or a write, the pattern for a search. Anything else falls
 * back to the CLI's own title instead of an empty row.
 */
function toolTitle(
  name: string,
  input: Record<string, unknown> | undefined,
  fallback?: string
): string {
  const pick = (...keys: string[]): string | undefined => {
    for (const key of keys) {
      const value = input?.[key]
      if (typeof value === 'string' && value.trim()) return value.trim()
    }
    return undefined
  }

  const command = pick('command', 'cmd', 'script')
  if (command) return oneLine(command)
  const path = pick('path', 'file_path', 'filePath', 'file', 'filename', 'notebook_path')
  const pattern = pick('pattern', 'query', 'regex')
  if (pattern) return oneLine(path ? `${pattern} in ${path}` : pattern)
  if (path) return oneLine(path)
  const description = pick('description', 'title', 'summary')
  if (description) return oneLine(description)
  const prompt = pick('prompt', 'instructions')
  if (prompt) return oneLine(prompt)
  const url = pick('url', 'uri')
  if (url) return oneLine(url)
  return fallback && fallback.trim() && fallback.trim() !== name ? oneLine(fallback) : name
}

/**
 * A delegated worker, recognised by its shape: it carries what it must do.
 * The name alone is not enough, because a CLI can call the tool `task`, `agent`
 * or `subagent` — and a tool named `agent` could also be a plain command.
 */
function subagentOf(
  name: string,
  input: Record<string, unknown> | undefined
): CliToolEvent['subagent'] {
  if (!input) return undefined
  const description = typeof input.description === 'string' ? input.description.trim() : ''
  const prompt = typeof input.prompt === 'string' ? input.prompt.trim() : ''
  const agent =
    typeof input.agent === 'string'
      ? input.agent
      : typeof input.subagent_type === 'string'
        ? input.subagent_type
        : ''
  if (!description && !prompt) return undefined
  if (!agent && !/^(task|subagent|agent|delegate)$/i.test(name)) return undefined
  return {
    name: oneLine(description || agent || prompt, 80),
    description: oneLine(prompt || description, 240)
  }
}

function callEvent(record: Record<string, unknown>): CliToolEvent | undefined {
  const fn = asRecord(record.function)
  const raw = record.tool ?? record.name ?? fn?.name
  if (typeof raw !== 'string' || !raw.trim()) return undefined

  const state = asRecord(record.state)
  const rawInput = record.input ?? record.arguments ?? record.args ?? fn?.arguments ?? state?.input
  const input = asRecord(rawInput) ?? parseArguments(rawInput)
  const output = textOfOutput(state?.output ?? record.output ?? record.result)
  const time = asRecord(state?.time)
  const start = typeof time?.start === 'number' ? time.start : undefined
  const end = typeof time?.end === 'number' ? time.end : undefined
  const subagent = subagentOf(raw, input)

  return {
    id:
      typeof record.id === 'string' && record.id
        ? record.id
        : `${raw}-${start ?? '1'}`,
    name: canonicalTool(raw),
    title: toolTitle(raw, input, typeof state?.title === 'string' ? state.title : undefined),
    status: toolStatus(record.status ?? state?.status),
    ...(input ? { input } : {}),
    ...(output ? { output } : {}),
    ...(start !== undefined && end !== undefined ? { ms: Math.max(0, end - start) } : {}),
    ...(subagent ? { subagent } : {})
  }
}

/**
 * A result on its own line, keyed by the id of the call it closes. The name is
 * often missing here; the emitter already knows it from the call.
 */
function resultEvent(record: Record<string, unknown>): CliToolEvent | undefined {
  const id = record.tool_use_id ?? record.toolUseId ?? record.id ?? record.call_id
  if (typeof id !== 'string' || !id) return undefined

  const output = textOfOutput(record.output ?? record.content ?? record.result)
  const raw = record.name ?? record.tool
  const failed =
    record.is_error === true || record.ok === false || toolStatus(record.status) === 'error'

  return {
    id,
    name: typeof raw === 'string' ? canonicalTool(raw) : '',
    title: '',
    status: failed ? 'error' : 'ok',
    ...(output ? { output } : {})
  }
}

/**
 * Pulls a tool call out of one parsed line, across the shapes agent CLIs use:
 * a `part` with a `tool` and its `state`, assistant messages with `tool_use`
 * parts, and flat `tool_call`/`tool_result` events.
 */
export function extractToolEvent(
  event: Record<string, unknown>
): CliToolEvent | undefined {
  const part = asRecord(event.part)
  if (part && (typeof part.tool === 'string' || part.type === 'tool')) {
    return callEvent(part)
  }

  const message = asRecord(event.message)
  const content = message?.content
  if (Array.isArray(content)) {
    for (const entry of content) {
      const record = asRecord(entry)
      if (!record || typeof record.type !== 'string') continue
      if (/^(tool_use|tool_call|function_call)$/i.test(record.type)) return callEvent(record)
      if (/^(tool_result|function_result|tool_response)$/i.test(record.type)) {
        return resultEvent(record)
      }
    }
  }

  const type = typeof event.type === 'string' ? event.type : ''
  if (/^(tool_call|tool_use|function_call|tool_start|tool)$/i.test(type)) return callEvent(event)
  if (/^(tool_result|function_result|tool_end|tool_response)$/i.test(type)) {
    return resultEvent(event)
  }
  return undefined
}

/**
 * One line of output, interpreted according to the profile.
 *
 * `line` says the text was the CLI's prose, not a fragment of a structured
 * stream: prose is a whole line and keeps its newline, while a JSON delta is
 * concatenated. Without that distinction every line of a plain-text answer ran
 * into the next one, and the Markdown the model wrote arrived as a single
 * paragraph — literal `##`, lists glued together, all on one row.
 */
function lineText(
  profile: CliProfile,
  line: string
): { text: string; line: boolean } | undefined {
  const format = profile.output ?? 'auto'

  if (format === 'text') return { text: line, line: true }

  const event = parseJson(line)
  if (!event) return format === 'auto' ? { text: line, line: true } : undefined

  if (format === 'auto') {
    const text = extractText(event, profile.textPath)
    return text ? { text, line: false } : undefined
  }

  if (format === 'run-result') {
    const type = typeof event.type === 'string' ? event.type : ''
    if (type === 'run_result' || type === 'result' || type === 'final') {
      const text = extractText(event, profile.textPath)
      return text ? { text, line: false } : undefined
    }
    return undefined
  }

  const text = extractText(event, profile.textPath)
  return text ? { text, line: false } : undefined
}

function lineThinking(profile: CliProfile, line: string): string | undefined {
  // `text` is a plain stream: every line is the answer, and guessing which
  // lines are reasoning would cut words out of it.
  if ((profile.output ?? 'auto') === 'text') return undefined
  const event = parseJson(line)
  return event ? extractThinking(event, profile.thinkingPath) : undefined
}

function lineActivity(profile: CliProfile, line: string): string | undefined {
  if ((profile.output ?? 'auto') === 'text') return undefined
  const event = parseJson(line)
  return event ? extractActivity(event, profile.activityPath) : undefined
}

function lineTool(profile: CliProfile, line: string): CliToolEvent | undefined {
  if ((profile.output ?? 'auto') === 'text') return undefined
  const event = parseJson(line)
  return event ? extractToolEvent(event) : undefined
}

/* ------------------------------- models --------------------------------- */

export function modelNames(value: unknown, path?: string): string[] {
  const target = path ? readPath(value, path) : value
  if (!Array.isArray(target)) return []

  const names: string[] = []
  for (const entry of target) {
    if (typeof entry === 'string') {
      names.push(entry)
      continue
    }
    const record = asRecord(entry)
    const name = record?.id ?? record?.name ?? record?.model
    if (typeof name === 'string') names.push(name)
  }
  return names
}



/**
 * Models the CLI already has access to. No key ever reaches this process: the
 * command runs inside the CLI's own environment.
 */
export async function profileModels(
  profile: CliProfile,
  home = homedir(),
  workspace?: string
): Promise<string[]> {
  if (!profile.modelsArgs?.length) return []
  // A profile saved with a bare command (or an older profile) may only be
  // resolvable through the user's shell; without this the list comes back
  // empty and the model selector has nothing to show.
  const binary =
    findBinary(profile.command, home, workspace) ??
    (await resolveBinaryViaShell(profile.command, { home, timeoutMs: 4_000 }))
  if (!binary) return []

  const args = profile.modelsArgs.map((arg) =>
    arg.replace(/\{workspace\}/g, workspace ?? '').replace(/\{model\}/g, '')
  )

  // A `.cmd` shim on Windows cannot be execFile'd directly; its JS entry can.
  const node = findBinary('node', home)
  const target = spawnTarget(binary, args, { ...(node ? { node } : {}), allowShell: true })
  if (!target) return []

  // A models command may print its list to stderr, or print it and then exit
  // non-zero over an unrelated warning (a missing telemetry key, an update
  // check). Reading only a clean stdout turned a working list into an empty
  // picker, which is exactly what the user sees as "there is no list".
  const probe = (): Promise<string> =>
    new Promise<string>((resolve) => {
      execFile(
        target.file,
        target.args,
        {
          // A cold Windows start of an agent CLI loads its whole runtime before
          // the first id: a minute was still not enough on some machines.
          timeout: 120_000,
          killSignal: 'SIGKILL',
          windowsHide: true,
          maxBuffer: 4 * 1024 * 1024,
          env: { ...process.env, ...target.env },
          ...(workspace ? { cwd: workspace } : {})
        },
        (_error, stdout, stderr) => {
          const out = String(stdout ?? '')
          resolve(out.trim() ? out : String(stderr ?? ''))
        }
      )
    })

  const format = profile.modelsFormat ?? 'lines'
  const parse = (output: string): string[] => {
    if (format === 'json') {
      try {
        const parsed: unknown = JSON.parse(output)
        return [...new Set(modelNames(parsed, profile.modelsPath))].slice(0, 400)
      } catch {
        return []
      }
    }
    return [...new Set(modelNamesFromOutput(output))].slice(0, 400)
  }

  // Some CLIs load their provider list in the background and answer the models
  // command before that list exists: `opencode models` prints nothing and exits
  // 0 on a cold start, while the same command works seconds later. Without the
  // retry the picker stays empty and the CLI looks like it has no models.
  for (let attempt = 0; attempt < MODEL_LIST_ATTEMPTS; attempt += 1) {
    const started = Date.now()
    const output = await probe()
    if (output.trim()) return parse(output)
    if (Date.now() - started > MODEL_LIST_RETRY_MAX_MS) break
    if (attempt < MODEL_LIST_ATTEMPTS - 1) await sleep(MODEL_LIST_RETRY_MS * (attempt + 1))
  }
  return []
}

/* ------------------------------- process -------------------------------- */

/**
 * Kills the CLI and everything it started. A coding CLI spawns builds, tests
 * and language servers: killing only the parent leaves them running and the
 * user's next turn races with a zombie.
 */
function killTree(child: ChildProcess, signal: NodeJS.Signals): void {
  if (!child.pid) return
  if (process.platform === 'win32') {
    try {
      spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], {
        windowsHide: true,
        stdio: 'ignore'
      })
    } catch {
      child.kill()
    }
    return
  }

  try {
    // Negative pid = process group, because the child is spawned detached.
    process.kill(-child.pid, signal)
  } catch {
    try {
      child.kill(signal)
    } catch {
      // Already gone.
    }
  }
}

export interface RunHooks {
  onText?: (text: string) => void
  /** Reasoning the CLI streamed, in order, before its answer. */
  onThinking?: (text: string) => void
  onActivity?: (activity: string) => void
  /** A tool call the CLI reported, with its own status, input and output. */
  onTool?: (tool: CliToolEvent) => void
  onStderr?: (line: string) => void
  signal?: AbortSignal
  timeoutMs?: number
  home?: string
  /** App config dir: where a learned flag decision survives a restart. */
  stateDir?: string
}

/**
 * Only a fast failure with no answer looks like a rejected argument. Repeating
 * the turn is what turns "axet-code è uscita con codice 1" into a working turn
 * on the CLI's default model, with a note saying why.
 */
function shouldRetryWithoutModel(
  options: AgentRunOptions,
  result: ExternalRunResult
): boolean {
  if (!options.model) return false
  return failedFast(result)
}

/**
 * A variant is the effort written inside the model string
 * (`provider/model#variant`). The CLI resolves it before any request and
 * answers with its own message, which is specific enough to read on its own:
 * the model the user picked must not be dropped because of the variant.
 */
const VARIANT_REJECTED: RegExp[] = [
  /variant\s+(?:unavailable|unknown|invalid|unsupported|not\s+(?:available|supported|found))/i,
  /(?:unknown|invalid|unsupported|unavailable)\s+variant/i,
  /variant\s+["'`]?[\w.-]+["'`]?\s+(?:is\s+)?not\s+(?:available|supported|found)/i
]

export function variantRejected(result: ExternalRunResult): boolean {
  if (result.aborted || result.timedOut) return false
  if (result.code === 0 || !result.error) return false
  if (result.text.trim()) return false
  const output = `${result.stderr}\n${result.raw}`.slice(-4_000)
  return VARIANT_REJECTED.some((pattern) => pattern.test(output))
}

/**
 * Runs one task through a CLI profile.
 *
 * Resolves with a result even on a non-zero exit, timeout or abort: the agent
 * decides what to do with it, and the UI shows the real reason instead of a
 * generic rejection. Only a spawn failure (binary missing, permissions)
 * rejects.
 */
export async function runExternalAgent(
  profile: CliProfile,
  options: AgentRunOptions,
  hooks: RunHooks = {}
): Promise<ExternalRunResult> {
  if (hooks.signal?.aborted) {
    return {
      text: '',
      raw: '',
      code: -1,
      stderr: '',
      ms: 0,
      timedOut: false,
      aborted: true,
      error: `${profile.label} interrotta`
    }
  }

  const binary = findBinary(profile.command, hooks.home ?? homedir(), options.workspace)
  if (!binary) {
    return {
      text: '',
      raw: '',
      code: -1,
      stderr: '',
      ms: 0,
      timedOut: false,
      aborted: false,
      error: tr("{0}: comando \"{1}\" non trovato. Controlla il percorso nel profilo.", [profile.label, profile.command])
    }
  }

  const signature = profileSignature(profile)
  await loadLearned(hooks.stateDir)
  const remembered = refusedFlagsByProfile.get(signature) ?? {}
  const adjustments: ArgvAdjustments = {
    placements: { ...(remembered.placements ?? {}) },
    refusedArgs: [...(remembered.refusedArgs ?? [])]
  }
  const placements = adjustments.placements ?? {}
  const refusedArgs = adjustments.refusedArgs ?? []
  let result: ExternalRunResult
  try {
    result = await attempt(profile, options, hooks, binary, adjustments)
  } catch (caught) {
    const code = (caught as { code?: string } | null)?.code
    if (code !== 'ENAMETOOLONG') throw caught
    // The briefing was too long for the OS command line: retry with the prompt
    // on stdin, which has no length cap.
    result = await attempt(profile, options, hooks, binary, adjustments, {
      forceStdin: true
    })
  }

  // A CLI can document a flag at the top level and refuse it in the subcommand
  // that runs the prompt (`cli run --yolo` answers "Unknown flag: --yolo"):
  // the flag is global and belongs before the subcommand, or the CLI never had
  // it. Its own error names the flag, so the turn is repeated with the flag
  // moved and then without it, instead of dying on something the user never
  // typed. Only a flag the CLI itself named is ever touched.
  let refused: RefusedFlag[] = []
  let refusedCode = 0
  for (let round = 0; round < 4; round++) {
    const rejected = rejectedGroups(profile, options, result, adjustments)
    if (rejected.length === 0) break
    refused = rejected
    refusedCode = result.code
    for (const entry of rejected) {
      if (entry.group === 'args') {
        if (!refusedArgs.includes(entry.flag)) refusedArgs.push(entry.flag)
      } else {
        placements[entry.group] = placements[entry.group] === undefined ? 'before' : 'off'
      }
    }
    try {
      result = await attempt(profile, options, hooks, binary, adjustments)
    } catch (caught) {
      if ((caught as { code?: string } | null)?.code !== 'ENAMETOOLONG') throw caught
      result = await attempt(profile, options, hooks, binary, adjustments, {
        forceStdin: true
      })
    }
    if (result.aborted || result.timedOut) return result
  }
  // Awaited so the decision is on disk before the turn is reported: the next
  // launch of the app is exactly the case this memory exists for.
  if (refused.length > 0) await rememberFlags(hooks.stateDir, profile, signature, adjustments)

  const notes: string[] = []
  if (refused.length > 0) {
    const flags = [...new Set(refused.map((entry) => `"${entry.flag}"`))].join(', ')
    const removed = refused.some((entry) =>
      entry.group === 'args' ? true : placements[entry.group] === 'off'
    )
    const how = removed ? tr("senza quel flag") : tr("con il flag prima del sottocomando")
    const outcome =
      result.code === 0 && !result.error
        ? tr("e il turno è andato a buon fine")
        : tr("ma la CLI è ancora uscita con codice {0}", [result.code])
    notes.push(
      tr("{0} ha rifiutato {1} (uscita {2}): ho ripetuto il turno {3}, {4}.{5}", [profile.label, flags, refusedCode, how, outcome, removed ? ' La scelta resta memorizzata: i prossimi turni non riprovano il flag.' : ''])
    )
  }

  // A model the CLI cannot resolve with this variant fails before any request.
  // Repeating the turn without the whole model would lose the choice the user
  // made, so the same model is kept and only the variant is left out.
  if (
    options.effort &&
    usesEffort(profile) &&
    variantRejected(result) &&
    (placements.effort ?? 'after') !== 'off' &&
    (placements.model ?? 'after') !== 'off'
  ) {
    const retry = await attempt(
      profile,
      { ...options, effort: undefined },
      hooks,
      binary,
      adjustments
    )
    if (!retry.error && !retry.aborted) {
      notes.push(
        tr("{0} non ha accettato l'effort \"{1}\" per \"{2}\" (uscita {3}): ho ripetuto il turno con lo stesso modello e la variant predefinita.", [profile.label, options.effort, options.model ?? 'il modello predefinito', result.code])
      )
      return { ...retry, warning: notes.join(' ') }
    }
  }

  if (shouldRetryWithoutModel(options, result) && (placements.model ?? 'after') !== 'off') {
    // The CLI rejected the model instead of doing the work. Retrying without it
    // costs one process and keeps the turn usable; the note says the model was
    // not applied, so nothing is hidden from the user.
    const retry = await attempt(
      profile,
      { ...options, model: undefined },
      hooks,
      binary,
      adjustments
    )
    if (!retry.error && !retry.aborted) {
      notes.push(
        tr("{0} non ha accettato il modello \"{1}\" (uscita {2}): ho ripetuto il turno con il modello predefinito della CLI.", [profile.label, options.model, result.code])
      )
      return { ...retry, warning: notes.join(' ') }
    }
  }

  return notes.length > 0 ? { ...result, warning: notes.join(' ') } : result
}

/** Resolved run timeout in ms; 0 means no timeout. */
export function externalTimeoutMs(profile: CliProfile, hooks: RunHooks = {}): number {
  if (hooks.timeoutMs !== undefined) return hooks.timeoutMs
  return profile.timeoutSeconds ? profile.timeoutSeconds * 1_000 : 0
}

/** One CLI process: the argv, the spawn, the streams and the timeout. */
function attempt(
  profile: CliProfile,
  options: AgentRunOptions,
  hooks: RunHooks,
  binary: string,
  adjustments: ArgvAdjustments = {},
  attemptOptions: { forceStdin?: boolean } = {}
): Promise<ExternalRunResult> {
  const argv = buildCliArgs(profile, options, adjustments)
  const started = Date.now()
  const forceStdin = attemptOptions.forceStdin === true
  const timeoutMs = externalTimeoutMs(profile, hooks)
  // On some platforms (Windows in particular) the whole command line has a hard
  // cap (~32k). A full briefing can exceed it, so the prompt is moved to stdin
  // when argv gets too long: the flags stay on the command line, the prompt
  // travels as data through the pipe. `forceStdin` is the retry path used when
  // the spawn itself reported ENAMETOOLONG.
  const MAX_ARGV = process.platform === 'win32' ? 28000 : 100000
  // POSIX also caps a single argument (MAX_ARG_STRLEN, 128k bytes): one huge
  // prompt gives ENAMETOOLONG even when the total is fine.
  const MAX_ARG = process.platform === 'win32' ? 28000 : 64000
  let workingArgv = argv
  let useStdin = promptOnStdin(profile) || forceStdin
  if (!useStdin) {
    const total = workingArgv.reduce((n, a) => n + a.length, 0) + workingArgv.length
    if (total > MAX_ARGV || workingArgv.some((arg) => arg.length > MAX_ARG)) {
      useStdin = true
    }
  }
  // The prompt travels either on argv or through stdin, never both: a profile
  // whose `args` carry `{prompt}` would otherwise hit the same limit again.
  if (useStdin) workingArgv = withoutPrompt(workingArgv, options.prompt)

  // On Windows an npm/pnpm CLI is a `.cmd` shim, which node cannot spawn
  // without a shell — and a shell would re-parse the prompt. The JS entry the
  // shim points at is run instead, so the prompt stays data.
  const node = findBinary('node', hooks.home ?? homedir())
  const target = spawnTarget(binary, workingArgv, node ? { node } : {})
  if (!target) {
    return Promise.resolve({
      text: '',
      raw: '',
      code: -1,
      stderr: '',
      ms: 0,
      timedOut: false,
      aborted: false,
      error: tr("{0}: \"{1}\" è uno script .cmd senza entry JavaScript. Installa la versione nativa della CLI o indica il percorso del suo eseguibile nel profilo.", [profile.label, basename(binary)])
    })
  }

  return new Promise<ExternalRunResult>((resolve) => {
    const child = spawn(target.file, target.args, {
      cwd: options.workspace,
      shell: false,
      windowsHide: true,
      // A process group of its own, so the whole tree can be killed.
      // When the prompt travels on argv, stdin is closed immediately: an agent
      // CLI such as opencode reads stdin to EOF even with a message arg and
      // would otherwise hang on the open pipe. `ignore` gives it an immediate
      // EOF (like /dev/null) without a pipe to keep open.
      stdio: useStdin ? ['pipe', 'pipe', 'pipe'] : ['ignore', 'pipe', 'pipe'],
      detached: process.platform !== 'win32',
      env: { ...process.env, ...target.env, CI: '1', NO_COLOR: '1', FORCE_COLOR: '0' }
    })

    let text = ''
    let raw = ''
    let stderr = ''
    let buffer = ''
    let timedOut = false
    let aborted = false
    let settled = false

    const timer =
      timeoutMs > 0
        ? setTimeout(() => {
            timedOut = true
            killTree(child, 'SIGTERM')
            // Some CLIs ignore SIGTERM while a tool is running.
            setTimeout(() => killTree(child, 'SIGKILL'), 5_000).unref?.()
          }, timeoutMs)
        : undefined

    const stop = (): void => {
      aborted = true
      killTree(child, 'SIGTERM')
      setTimeout(() => killTree(child, 'SIGKILL'), 3_000).unref?.()
    }
    hooks.signal?.addEventListener('abort', stop, { once: true })

    const consume = (line: string): void => {
      if (!line.trim()) return
      // Reasoning first: a thinking line also carries a `text` field, and read
      // as an answer it would end up in the message and in the next briefing.
      const thinking = lineThinking(profile, line)
      if (thinking) {
        const cleanThinking = cleanCliText(thinking)
        if (cleanThinking) hooks.onThinking?.(cleanThinking)
        return
      }

      // A tool call is a row of its own: read as an activity line it would
      // lose the command, the path and the output the user came to see.
      const tool = lineTool(profile, line)
      if (tool) {
        hooks.onTool?.({
          ...tool,
          title: cleanCliLine(tool.title),
          ...(tool.output ? { output: cleanCliText(tool.output) } : {})
        })
        return
      }

      const activity = lineActivity(profile, line)
      if (activity) {
        const cleanActivity = cleanCliLine(activity)
        if (cleanActivity) hooks.onActivity?.(cleanActivity)
      }

      const piece = lineText(profile, line)
      if (piece) {
        const clean = cleanCliLine(piece.text)
        if (!clean) return
        // A prose line is a whole line: without its newline the answer arrived
        // as one long paragraph. A JSON delta is a fragment and must not get
        // one, or streaming text would gain a blank line per token.
        const delta = piece.line ? `${clean}\n` : clean
        text += delta
        hooks.onText?.(delta)
      }
    }

    child.stdout?.setEncoding('utf8')
    child.stdout?.on('data', (chunk: string) => {
      raw = (raw + chunk).slice(-MAX_OUTPUT)
      buffer += chunk
      if (buffer.length > MAX_OUTPUT) buffer = buffer.slice(-MAX_OUTPUT)
      let index = buffer.indexOf('\n')
      while (index >= 0) {
        consume(buffer.slice(0, index))
        buffer = buffer.slice(index + 1)
        index = buffer.indexOf('\n')
      }
    })

    child.stderr?.setEncoding('utf8')
    child.stderr?.on('data', (chunk: string) => {
      stderr = (stderr + chunk).slice(-MAX_OUTPUT)
      for (const line of chunk.split('\n')) {
        const clean = cleanCliLine(line)
        if (clean.trim()) hooks.onStderr?.(clean)
      }
    })

    if (useStdin && child.stdin) {
      // A CLI that exits before reading stdin must not crash the app with EPIPE.
      child.stdin.on('error', () => undefined)
      child.stdin.end(options.prompt)
    } else {
      // In argument mode the prompt is already in argv: close stdin, or a CLI
      // that also watches it waits forever for an EOF that never comes.
      child.stdin?.on('error', () => undefined)
      child.stdin?.end()
    }

    const finish = (code: number | null): void => {
      if (settled) return
      settled = true
      if (timer) clearTimeout(timer)
      hooks.signal?.removeEventListener('abort', stop)
      if (buffer.trim()) consume(buffer)

      // A CLI may print one pretty-printed JSON document instead of one event
      // per line: the whole stdout is then the event.
      if (!text.trim() && (profile.output ?? 'auto') !== 'text' && raw.trim()) {
        const whole = parseJson(raw)
        if (whole) {
          const tool = extractToolEvent(whole)
          if (tool) hooks.onTool?.(tool)
          const extracted = extractText(whole, profile.textPath)
          const piece = extracted ? cleanCliText(extracted) : undefined
          if (piece) {
            text = piece
            hooks.onText?.(piece)
          }
        }
      }

      const exitCode = code ?? -1
      // The CLI's own words are the only useful diagnosis: without them the
      // user reads "codice 1" and has nothing to act on. A CLI that logs a bare
      // `ERROR` and the reason on the next line needs more than the first line.
      const stderrLines = stderr
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean)
      // Some CLIs explain the failure on stdout and leave a bare `ERROR` on
      // stderr: both are read, and the last line of stdout usually carries the
      // real reason.
      const stdoutTail = raw
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean)
        .slice(-1)[0]
      const detail = [...new Set([...stderrLines.slice(0, 3), ...(stdoutTail ? [stdoutTail] : [])])]
        .join(' | ')
        .slice(0, 400)

      // The prompt is the bulk of the argv: shortening it keeps the command
      // readable and still reproducible by pasting the prompt back in.
      const displayCommand = formatCommand(
        binary,
        workingArgv.map((arg) => (arg === options.prompt ? '…' : arg))
      ).slice(0, 400)

      const failure = timedOut
        ? tr("{0} non ha risposto entro {1}s", [profile.label, Math.round(timeoutMs / 1000)])
        : aborted
          ? `${profile.label} interrotta`
          : exitCode !== 0
            ? tr("{0} è uscita con codice {1}{2}\nComando: {3}", [profile.label, exitCode, detail ? `: ${detail}` : '', displayCommand])
            : undefined

      resolve({
        text: text.trim(),
        raw: raw.trim(),
        code: exitCode,
        stderr: stderr.trim(),
        ms: Date.now() - started,
        timedOut,
        aborted,
        command: displayCommand,
        ...(failure ? { error: failure } : {})
      })
    }

    child.on('error', (error) => {
      if (settled) return
      settled = true
      if (timer) clearTimeout(timer)
      hooks.signal?.removeEventListener('abort', stop)
      // The command line itself was too long for the OS (ENAMETOOLONG on
      // Windows, E2BIG on POSIX), not the binary: the prompt is the bulk of
      // the argv, so the turn is repeated with the prompt on stdin instead of
      // failing with an error the user cannot read. The retry always uses
      // stdin, so this cannot loop.
      const code = (error as NodeJS.ErrnoException).code
      if (!useStdin && (code === 'ENAMETOOLONG' || code === 'E2BIG')) {
        resolve(attempt(profile, options, hooks, binary, adjustments, { forceStdin: true }))
        return
      }
      // Any other spawn failure (EACCES, ENOENT that slipped past the
      // lookup) is reported as a result instead of rejecting: callers such as
      // the turn runner have no catch around a single process and a rejection
      // would leave the turn hanging with no message.
      resolve({
        text: '',
        raw: '',
        code: -1,
        stderr: error.message,
        ms: Date.now() - started,
        timedOut: false,
        aborted: false,
        command: formatCommand(binary, workingArgv).slice(0, 400),
        error: `${profile.label}: ${error.message}`
      })
    })

    child.on('close', (code) => finish(code))
  })
}
