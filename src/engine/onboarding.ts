import { existsSync } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
import type { Platform } from './platform'
import { autoApprovePrefixes, scanProject, type ProjectScan } from './project-scan'
import { listSkills, writeLocalSkill } from './skills'
import { tr } from './i18n'
import type {
  OnboardingAnswers,
  OnboardingApplyPayload,
  OnboardingFacts,
  OnboardingPlan,
  OnboardingResult,
  SkillDraft
} from '../shared/ipc'

/**
 * The new-project wizard: ask what the project is, then build the two things
 * that make an agent useful on day one — an `AGENTS.md` and a couple of skills
 * that use the project's *real* commands.
 *
 * Everything here is local and offline: no model call, no network, no download.
 * That is deliberate. A wizard that needs a working model to explain a project
 * cannot be the first thing a new user meets.
 */

const MARKER = join('.charliecode', 'onboarded.json')
const MAX_AGENTS_CHARS = 32_000

const KINDS: { id: string; label: string; hint: string }[] = [
  { id: 'web', label: 'Web app', hint: tr("frontend, componenti, stato") },
  { id: 'api', label: 'API / backend', hint: tr("endpoint, database, servizi") },
  { id: 'cli', label: 'CLI / tool', hint: tr("comandi, argomenti, output") },
  { id: 'library', label: 'Libreria', hint: tr("API pubblica, compatibilità") },
  { id: 'data', label: 'Data / ML', hint: tr("dataset, training, notebook") },
  { id: 'mobile', label: 'Mobile', hint: tr("iOS, Android, schermate") },
  { id: 'other', label: tr("Altro"), hint: tr("descrivilo tu") }
]

function markerPath(workspace: string): string {
  return join(workspace, MARKER)
}

export async function isOnboarded(workspace: string): Promise<boolean> {
  return existsSync(markerPath(workspace))
}

export async function skipOnboarding(workspace: string): Promise<void> {
  await mkdir(join(workspace, '.charliecode'), { recursive: true })
  await writeFile(
    markerPath(workspace),
    `${JSON.stringify({ skipped: true, at: new Date().toISOString() }, null, 2)}\n`,
    'utf8'
  )
}

export async function inspectProject(
  platform: Platform,
  workspace: string
): Promise<OnboardingFacts> {
  const scan = await scanProject(workspace)
  const skills = await listSkills(platform, workspace)
  return {
    workspace,
    languages: scan.languages,
    ...(scan.packageManager ? { packageManager: scan.packageManager } : {}),
    commands: scan.commands,
    files: scan.files.length,
    truncated: scan.truncated,
    isGit: scan.isGit,
    ...(scan.agentsFile ? { agentsFile: scan.agentsFile } : {}),
    hasMemory: scan.hasMemory,
    skillCount: skills.length,
    needsOnboarding: !scan.agentsFile && !(await isOnboarded(workspace))
  }
}

const LEGACY_KINDS = new Map(KINDS.map((kind) => [kind.id, kind.label]))

/** Known ids keep their readable legacy label; any other tag is the user's own word. */
function kindLabels(kinds: string[]): string[] {
  const labels: string[] = []
  const seen = new Set<string>()
  for (const raw of kinds) {
    const value = raw.trim().slice(0, 60)
    if (!value) continue
    const label = LEGACY_KINDS.get(value.toLowerCase()) ?? value
    const key = label.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    labels.push(label)
  }
  return labels
}

/**
 * The draft AGENTS.md. Only facts that were actually detected: an instruction
 * file full of guesses teaches the model to guess.
 */
export function draftAgentsMd(scan: ProjectScan, answers: OnboardingAnswers): string {
  const name = basename(scan.root) || 'progetto'
  const summary = answers.summary.trim()
  const kinds = kindLabels(answers.kinds)
  const kindText = `${answers.kinds.join(' ')} ${summary}`.toLowerCase()

  const lines: string[] = [`# ${name}`, '']
  if (summary) lines.push(summary, '')
  if (kinds.length > 0) lines.push(tr("Tipo: {0}.", [kinds.join(', ')]), '')

  lines.push(tr("## Stack"), '')
  if (scan.languages.length > 0) lines.push(tr("- Linguaggi: {0}", [scan.languages.join(', ')]))
  if (scan.packageManager) lines.push(tr("- Package manager: {0}", [scan.packageManager]))
  if (scan.isGit) lines.push(tr("- Repository git: sì"))
  lines.push('')

  lines.push(tr("## Comandi"), '')
  if (scan.commands.length > 0) {
    for (const command of scan.commands) lines.push(`- \`${command}\``)
  } else {
    lines.push(tr("- (nessun comando rilevato: aggiungi qui come si testa il progetto)"))
  }
  lines.push('')

  lines.push(tr("## Regole"), '')
  lines.push(tr("- Prima di modificare un file, leggilo."))
  lines.push(tr("- Dopo una modifica, verifica con il comando più stretto disponibile."))
  if (scan.commands.some((command) => command.includes('test'))) {
    lines.push(tr("- Non modificare i test per farli passare: correggi il codice."))
  }
  if (scan.isGit) {
    lines.push(tr("- Non fare `git push --force` e non firmare i commit per conto mio."))
  }
  lines.push('')

  lines.push(tr("## Come lavorare"), '')
  lines.push(tr("- Cambi piccoli e verificabili, un problema per volta."))
  lines.push(tr("- Se una richiesta è ambigua, fai una domanda invece di indovinare."))
  if (/web|sito|frontend|api|backend|server|app\b|mobile/.test(kindText)) {
    lines.push(tr("- Rispetta le convenzioni già presenti nel codice invece di introdurne di nuove."))
  }

  return `${lines.join('\n').trimEnd()}\n`
}

const RISKY_COMMAND =
  /(\brm\s+-rf\b|\bsudo\b|\bchmod\s+777\b|--no-verify|\bgit\s+push\s+--force\b|\bcurl\b[^|]*\|\s*(sh|bash))/i

function warningsFor(body: string): string[] {
  const found = new Set<string>()
  for (const line of body.split('\n')) {
    const match = RISKY_COMMAND.exec(line)
    if (match) found.add(match[0].trim())
  }
  return [...found]
}

function skillFromCommand(command: string): SkillDraft | undefined {
  const parts = command.split(' ').filter(Boolean)
  const action = parts[1] ?? parts[0]
  if (!action) return undefined
  const id = action.replace(/[^a-z0-9._-]+/gi, '-').toLowerCase()
  if (!id) return undefined

  const body = [
    `# ${action}`,
    '',
    tr("Esegui `{0}` e leggi l'output per intero prima di rispondere.", [command]),
    '',
    tr("1. Lancia il comando."),
    tr("2. Se fallisce, correggi la causa nel codice: non disattivare la verifica."),
    tr("3. Rilancia lo stesso comando finché non passa."),
    tr("4. Riporta il comando eseguito e l'esito in una riga.")
  ].join('\n')

  return {
    id: `run-${id}`,
    name: `run-${id}`,
    description: tr("Come lanciare e interpretare `{0}` in questo progetto", [command]),
    body,
    origin: 'generated',
    warnings: warningsFor(body)
  }
}

/**
 * Curated templates: short, opinionated procedures that are worth more than
 * "run the test command". Shipped with the app, so installing one is a local
 * file write, not a download.
 */
function catalogSkills(scan: ProjectScan, answers: OnboardingAnswers): SkillDraft[] {
  const drafts: SkillDraft[] = []
  const kindText = `${answers.kinds.join(' ')} ${answers.summary}`.toLowerCase()
  const hasTests = scan.commands.some((command) => command.includes('test'))

  if (hasTests || /library|libreria|api|backend|server|servizio/.test(kindText)) {
    const commands = scan.commands.filter((command) =>
      /(test|typecheck|lint)/.test(command)
    )
    const body = [
      tr("# Prima di consegnare"),
      '',
      tr("Verifica nell'ordine più stretto, fermandoti al primo errore:"),
      '',
      ...(commands.length > 0
        ? commands.map((command) => `- \`${command}\``)
        : [tr("- il comando di test del progetto")]),
      '',
      tr("Se un test fallisce, leggi il messaggio e correggi la causa. Non commentare il test,"),
      tr("non allentare l'asserzione, non aggiungere `skip`.")
    ].join('\n')

    drafts.push({
      id: 'verify-before-commit',
      name: 'verify-before-commit',
      description: tr("La sequenza di verifica da eseguire prima di dire che una modifica è pronta"),
      body,
      origin: 'catalog',
      warnings: warningsFor(body)
    })
  }

  if (scan.isGit) {
    const body = [
      tr("# Revisione di un diff"),
      '',
      tr("1. `git status` e `git diff` per vedere cosa è cambiato davvero."),
      tr("2. Per ogni file: la modifica risponde alla richiesta o è rumore?"),
      tr("3. Cerca i casi limite: input vuoto, errore di rete, path relativo, permessi."),
      tr("4. Elenca i problemi come `file:riga — problema`, dal più grave."),
      tr("5. Se non trovi problemi, dillo in una riga: non inventare."),
      '',
      tr("Non fare commit, non fare push, non toccare lo staging: la revisione è sola lettura.")
    ].join('\n')

    drafts.push({
      id: 'review-diff',
      name: 'review-diff',
      description: tr("Come rivedere un diff prima di consegnarlo, con i problemi in file:riga"),
      body,
      origin: 'catalog',
      warnings: warningsFor(body)
    })
  }

  if (/web|sito|frontend|mobile|app\b|interfaccia/.test(kindText)) {
    const body = [
      tr("# Interfaccia: cosa controllare"),
      '',
      tr("- Gli stati vuoto, caricamento ed errore esistono davvero, o solo quello felice?"),
      tr("- Il testo entra nei contenitori a 320px di larghezza?"),
      tr("- I controlli hanno un nome accessibile (label, aria-label)?"),
      tr("- Il focus resta visibile da tastiera?"),
      '',
      tr("Verifica nel browser o nell'emulatore, non solo nel codice.")
    ].join('\n')

    drafts.push({
      id: 'ui-checklist',
      name: 'ui-checklist',
      description: tr("Controlli minimi prima di dichiarare finita una schermata"),
      body,
      origin: 'catalog',
      warnings: warningsFor(body)
    })
  }

  return drafts
}

export function draftSkills(scan: ProjectScan, answers: OnboardingAnswers): SkillDraft[] {
  const seen = new Set<string>()
  const drafts: SkillDraft[] = []

  for (const draft of [...catalogSkills(scan, answers), ...scan.commands.map(skillFromCommand)]) {
    if (!draft || seen.has(draft.id)) continue
    seen.add(draft.id)
    drafts.push(draft)
  }

  return drafts.slice(0, 5)
}

export async function planOnboarding(
  workspace: string,
  answers: OnboardingAnswers
): Promise<OnboardingPlan> {
  const scan = await scanProject(workspace)
  const agentsPath = join(workspace, 'AGENTS.md')
  const existing = scan.agentsFile

  // Never overwrite instructions the project already has: start from them and
  // let the user see the diff before saving.
  let agentsMd = draftAgentsMd(scan, answers)
  if (existing) {
    const path = join(workspace, existing)
    const current = await readFile(path, 'utf8').catch(() => '')
    const additions = agentsMd
      .split('\n')
      .filter((line) => line.trim() && !current.includes(line.trim()))
      .join('\n')
    agentsMd = tr("{0}\n\n<!-- aggiunto dal wizard di CharlieCode -->\n{1}\n", [current.trimEnd(), additions])
  }

  return {
    agentsMdPath: existing ? join(workspace, existing) : agentsPath,
    agentsMd,
    agentsMdExists: Boolean(existing),
    skills: draftSkills(scan, answers),
    autoApproveCommands: autoApprovePrefixes(scan.commands)
  }
}

export async function applyOnboarding(
  platform: Platform,
  workspace: string,
  payload: OnboardingApplyPayload
): Promise<OnboardingResult> {
  const scan = await scanProject(workspace)
  const written: string[] = []
  const skipped: string[] = []

  if (payload.writeAgentsMd) {
    const text = payload.agentsMd.slice(0, MAX_AGENTS_CHARS).trimEnd()
    if (text) {
      const target = scan.agentsFile ? join(workspace, scan.agentsFile) : join(workspace, 'AGENTS.md')
      await writeFile(target, `${text}\n`, 'utf8')
      written.push(target)
    }
  }

  // Skill bodies are regenerated here, never taken from the renderer: the UI can
  // only pick ids, so it cannot write arbitrary content into a skill.
  const drafts = new Map(draftSkills(scan, payload.answers).map((draft) => [draft.id, draft]))
  const installed = []
  for (const id of payload.skillIds) {
    const draft = drafts.get(id)
    if (!draft) {
      skipped.push(id)
      continue
    }
    const result = await writeLocalSkill(platform, workspace, draft, 'project')
    if (result.created) {
      written.push(result.skill.path)
      installed.push(result.skill)
    } else {
      skipped.push(tr("{0} (già presente)", [id]))
    }
  }

  // Only prefixes that exist in this project: auto-approving an invented command
  // would be a permission granted to nothing.
  const allowed = new Set(autoApprovePrefixes(scan.commands))
  const autoApprove = payload.autoApproveCommands.filter((prefix) => allowed.has(prefix))

  await mkdir(join(workspace, '.charliecode'), { recursive: true })
  await writeFile(
    markerPath(workspace),
    `${JSON.stringify(
      { at: new Date().toISOString(), written: written.length, skills: installed.length },
      null,
      2
    )}\n`,
    'utf8'
  )

  return { written, skipped, skills: installed, autoApprove }
}
