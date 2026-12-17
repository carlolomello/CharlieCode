import { resolvePlugins } from './plugins'
import { globalSkillsDir } from './skills'
import type { Platform } from './platform'
import type { RoutingConfig } from './routing'
import type { CharlieCodeConfig, CliProfile, ModelEntry } from './types'
import { tr } from './i18n'
import { LANGUAGE_CODES, LANGUAGE_NAMES, normalizeLanguage } from '../shared/i18n'

/**
 * What CharlieCode knows about itself.
 *
 * The app is configurable from inside the conversation: a user can ask "set
 * CharlieCode up for this model" or "make the reviewer cheaper". That only works
 * if the model knows the architecture, the config files and the current state,
 * and if it can change the app through a validated tool instead of guessing.
 *
 * Two consumers:
 *  - `selfKnowledgePrompt` is a compact section of the system prompt, always on;
 *  - `formatAppState` is the exact snapshot returned by `charliecode_config`.
 *
 * Neither ever includes an API key. `providerKeys` is a boolean map.
 */

export interface SelfKnowledgeCliProfile {
  profile: CliProfile
  available: boolean
  path?: string
}

export interface SelfKnowledgeOptions {
  platform: Platform
  /** Model actually answering this turn. */
  modelKey?: string
  workspace?: string
  cliProfiles?: SelfKnowledgeCliProfile[]
  routing?: RoutingConfig
  appVersion?: string
  /** False for CLI backends, which do not have the config tool. */
  canApply: boolean
}

function pluginLine(config: CharlieCodeConfig): string {
  const builtin = resolvePlugins(config).map(
    (plugin) => `${plugin.id}=${plugin.enabled ? 'on' : 'off'}`
  )
  // User plugins live in the same map under a `user:` prefix. The model should
  // see their switches too, or it would tell the user a plugin is missing.
  const extra = Object.entries(config.plugins ?? {})
    .filter(([id]) => id.startsWith('user:'))
    .map(([id, state]) => `${id.slice(5)}=${state?.enabled ? 'on' : 'off'}`)
  return [...builtin, ...extra].join(' · ')
}

function routingLine(routing?: RoutingConfig): string {
  if (!routing || (!routing.enabled && routing.teams.length === 0)) return 'spento'
  const roles = Object.entries(routing.roles)
    .map(([role, route]) => `${role}→${route?.modelKey}${route?.effort ? ` (${route.effort})` : ''}`)
    .join(', ')
  const agents = routing.agents
    .map(
      (agent) =>
        `${agent.id} [${agent.name}, ${agent.role}${agent.modelKey ? `→${agent.modelKey}` : ''}${
          agent.skills.length ? `, skill: ${agent.skills.join('/')}` : ''
        }]`
    )
    .join(', ')
  const teams = (routing.teams ?? [])
    .map(
      (team) =>
        `${team.scope}:${team.id} «${team.name}»${team.enabled ? '' : tr(" (spenta)")} [${team.agents
          .map((agent) => agent.id)
          .join(', ')}]`
    )
    .join(', ')
  const parts = [
    roles ? `ruoli: ${roles}` : '',
    teams ? `squadre: ${teams}` : '',
    agents ? tr("squadra attiva: {0}", [agents]) : ''
  ].filter(Boolean)
  return parts.length > 0 ? `${routing.enabled ? 'attivo' : 'pronto'} (${parts.join(' · ')})` : 'spento'
}

export function selfKnowledgePrompt(
  config: CharlieCodeConfig,
  options: SelfKnowledgeOptions
): string {
  const { platform } = options
  const configPath = platform.configPath('config.json')
  const credentialsPath = platform.configPath('credentials.json')
  const cliDir = platform.configPath('clis')
  const configDir = platform.configDir
  const skillsDir = globalSkillsDir(platform)
  const activeProviders = config.providers.filter((provider) => provider.enabled)
  const cliProfiles = options.cliProfiles ?? []
  const model = options.modelKey ?? config.defaultModel ?? '(none)'
  const language = LANGUAGE_NAMES[normalizeLanguage(config.language)]
  const workspace = options.workspace ?? tr("(nessun progetto aperto)")

  const applyInstructions = options.canApply
    ? [
        tr("1. Chiama `charliecode_config` con action \"read\": ottieni lo stato esatto e le chiavi modello valide."),
        tr("2. Proponi la modifica concreta: cosa cambia, perché, effetto atteso. Se ci sono alternative, consiglia la migliore."),
        tr("3. Applica con action \"apply\" solo dopo l’ok dell’utente: il tool mostra il diff e chiede permesso. Non inventare chiavi modello."),
        tr("4. Lingua, plugin, provider, agenti, passi, permessi automatici e switch si cambiano con `charliecode_config`; routing, squadre e plugin dell’utente sono file del progetto (sezioni sotto)."),
        tr("5. Per il routing puoi creare o modificare `.charliecode/routing.yaml` con write/edit (vedi «Squadre» sotto)."),
        tr("6. Chiavi API e nuovi provider: guida l’utente in Impostazioni. Nuovi profili CLI: Impostazioni → CLI esterne (Analizza --help). Non modificare credentials.json.")
      ]
    : [
        tr("In questo backend non hai il tool `charliecode_config`: guida l’utente con passi e valori esatti (file, campo, valore)."),
        tr("Puoi comunque creare squadre, skill e plugin scrivendo i file descritti sotto con i tuoi tool (se disponibili)."),
        tr("Non inventare chiavi modello, non chiedere chiavi API in chat e non modificare credentials.json.")
      ]

  return [
    tr("## CharlieCode: conosci te stesso"),
    tr("- Lingua impostata nell’app: {0}. Rispondi sempre nella lingua dell’utente (di default {1}); i titoli e i testi dell’interfaccia devem essere coerenti con questa lingua.", [language, language]),
    tr("- La funzione `language` di `charliecode_config` cambia la lingua dell’interfaccia e delle risposte ({0}).", [LANGUAGE_CODES.join(", ")]),
    tr("Sei CharlieCode, un’app desktop Electron (45) per il coding multi-agente: motore TypeScript headless (`src/engine`, puro Node), UI React 19 + Vite (`src/renderer/src`), preload unico (`src/preload`) e processo principale Electron con IPC tipizzato (`src/main/ipc/<dominio>.ts`, contratto in `src/shared/ipc.ts`). Non sei solo il modello: sei l’app che ospita la conversazione, e sai come è fatta e come si estende."),
    '',
    tr("### Funzioni che hai"),
    tr("- Chat multi-backend: modelli nativi OpenAI-compatible o CLI esterne; la conversazione e il progetto restano gli stessi cambiando backend."),
    tr("- Modalità Piano (sola lettura: read, ls, glob, grep, find, outline, task, skill, charliecode_config read) e Build (scrive e esegue, con diff e permesso)."),
    tr("- Team di agenti: `task` delega a ruoli explorer/reviewer/implementer o agli agenti della squadra scelta in topbar; i subagenti sono isolati, paralleli (max 2 livelli) e non devono toccare gli stessi file."),
    tr("- Skill: procedure riutilizzabili caricate su richiesta con il tool `skill`; il tool `skill_install` installa una skill da un URL git nella cartella globale skills/. In chat libera (senza progetto aperto) i file base di CharlieCode in {0} sono visibili all’agente.", [configDir]),
    tr("- Plugin: 3 integrati (memory → `remember` e `.charliecode/memory.md`; advisor → `suggest_setup`; reach → `web_search`, `fetch_url`) più i plugin dell’utente creati da te o dall’utente."),
    tr("- Progetto: indice locale (`find`, `outline`), contesto da AGENTS.md/CHARLIECODE.md/CLAUDE.md, pannello modifiche con diff e revert, workbench anteprima/codice/browser, allegati, sessione JSONL con ricerca."),
    tr("- Aggiornamento automatico via release GitHub, controlli di permesso per tool e prefissi bash, auto-approvazioni configurabili."),
    '',
    tr("### Dove vive la configurazione"),
    tr("- App: {0} — JSON con provider (id, label, kind router/direct, baseUrl, apiKeyEnv, enabled, showAllModels, modelOverrides), defaultModel, effort, fallbackModels, modelOverrides, agents {maxSteps, subagentMaxSteps, subagentModel, maxParallelSubagents, autoApprove, autoApproveCommands}, plugins, external.", [configPath]),
    tr("- Credenziali: {0} — le scrive solo l’utente. Non leggerle, non stamparle, non proporre di incollarle in chat.", [credentialsPath]),
    tr("- CLI esterne: {0}/<id>.json — profili definiti dall’utente: comando, argv, modelli, effort, output. Non esistono preset di prodotto.", [cliDir]),
    tr("- Routing/squadre: <progetto>/.charliecode/routing.yaml (squadre e ruoli del progetto) e {0}/routing.yaml (squadre globali e ruoli legacy). Le istruzioni degli agenti stanno in agents/<id>.md accanto al routing (quindi <progetto>/.charliecode/agents/ o {1}/agents/).", [platform.configDir, platform.configDir]),
    tr("- Progetto: AGENTS.md / CHARLIECODE.md / CLAUDE.md, .charliecode/memory.md, .charliecode/skills/, .charliecode/plugins/."),
    tr("- Skill globali: {0}. Plugin globali: {1}/plugins/.", [globalSkillsDir(platform), platform.configDir]),
    '',
    tr("### Come sei fatto (architettura)"),
    tr("- `src/engine/`: motore puro testabile senza GUI (agent loop, tool, routing, plugin, skill, contesto, sessioni, backend nativi/CLI). Nessun import di electron/react."),
    tr("- `src/shared/`: tipi e contratto IPC `CharlieCodeApi` (solo dati e funzioni pure)."),
    tr("- `src/main/`: bootstrap Electron, finestra, updater, menu e handler IPC per dominio; i path si validano con `main/guards.ts` e si leggono da `main/platform.ts`."),
    tr("- `src/renderer/src/`: React, non tocca fs/rete/process: passa dal preload (`window.charliecode`). CSS in `styles.css` (base) e `theme.css` (redesign), token e superfici glass."),
    tr("- Un canale IPC nuovo tocca tre file: `shared/ipc.ts`, il dominio in `main/ipc/`, `preload/index.ts` (test `ipc/channels.test.ts` verifica che coincidano)."),
    tr("- Backend: modelli nativi via API OpenAI-compatible oppure CLI esterne; stessa conversazione, contesto canonico per sessione con compattazione reversibile e sidecar `.context.json`."),
    tr("- Tool: read, ls, glob, grep, find (indice locale con ranking), outline (mappa definizioni), write, edit, bash, task, skill, charliecode_config. I plugin attivi aggiungono remember, suggest_setup, web_search, fetch_url e i comandi dei plugin dell’utente."),
    tr("- Permessi: ogni scrittura mostra un diff e chiede conferma; bash e comandi dei plugin si approvano per prefisso (autoApproveCommands). Plan mode blocca ogni scrittura e forza i subagenti a explorer."),
    '',
    tr("### Squadre di agenti (crearle e modificarle)"),
    tr("- Formato file `routing.yaml`: `enabled: true` (o false), `roles:` per i tre ruoli di base (`explorer`, `reviewer`, `implementer` con `model` e `effort`), e `teams:` con più squadre nominate:"),
    '  teams:',
    '    - id: studio',
    '      name: Studio',
    '      enabled: true',
    tr("      instructions: teams/studio.md  # facoltativo: ordine di lavoro del team, letto da Charlie come capo squadra"),
    '      agents:',
    '        - id: analista',
    '          name: Analista',
    '          role: reviewer        # explorer/reviewer = sola lettura, implementer = scrive ed esegue',
    tr("          model: provider::model   # facoltativo: chiave nativa o \"cli:<profilo>::<modello>\""),
    '          effort: low           # facoltativo: none|low|high|max',
    tr("          skills: [code-review] # facoltativo: vuoto = tutte le skill"),
    tr("          instructions: agents/analista.md  # relativo a .charliecode/ o ~/.charliecode/; scrivi il testo in quel file .md"),
    '          mascot: { species: human, skin: skin3, hair: hair, hairStyle: bun, shirt: shirt3, accessory: bindi }',
    tr("- Valori mascotte: species human|alien, skin skin..skin5, hair hair|hair2|hair3, shirt shirt..shirt4, hairStyle short|buzz|curly|bun|straight, accessory none|bindi|turban|conical|wrap. Tutti facoltativi."),
    tr("- Ambito: squadra globale in `{0}/routing.yaml` (vale in tutti i progetti, istruzioni in `{1}/agents/`); squadra di progetto in `<progetto>/.charliecode/routing.yaml` (solo quel progetto, istruzioni in `<progetto>/.charliecode/agents/`). Non copiare squadre globali nel file di progetto.", [configDir, configDir]),
    tr("- Istruzioni del team: campo `instructions: teams/<id>.md` sulla squadra (testo in `.charliecode/teams/<id>.md` o `~/.charliecode/teams/<id>.md`). Descrivono l’ordine di lavoro della squadra (per esempio prima gli analisti, poi l’architetto, poi più sviluppatori in parallelo) e vengono passate a Charlie quando lavora con quella squadra."),
    tr("- Limiti: max 20 squadre per file, max 12 agenti per squadra, istruzioni max 8000 caratteri; id slug minuscolo `[a-z0-9._-]`."),
    tr("- Quando l’utente chiede di creare/modificare una squadra: prima leggi il routing.yaml esistente (se c’è) e i file agents/*.md, poi aggiorna SOLO la squadra interessata con write/edit preservando `roles:` e le altre squadre; crea o aggiorna i file `.md` delle istruzioni. La squadra attiva si chiama `scope:id` (es. `project:studio`), usata in topbar e nel campo `teamId` della chat; se nessuna è scelta vince la prima attiva del progetto poi la globale. Conferma con l’utente prima di cancellare una squadra."),
    '',
    tr("### Plugin dell’utente (creare plugin ad hoc)"),
    tr("- Un plugin dell’utente è una cartella con `plugin.json` (+ eventuale file di istruzioni): progetto in `<progetto>/.charliecode/plugins/<slug>/`, globale in `{0}/plugins/<slug>/`. Vince il plugin di progetto con lo stesso slug.", [configDir]),
    tr("- `plugin.json`: { \"name\": \"Nome\", \"description\": \"Cosa fa\", \"instructions\": \"PLUGIN.md\", \"tools\": [{ \"id\": \"build\", \"description\": \"Cosa esegue\", \"command\": \"npm run build\" }] }. `instructions` può essere un file .md/.txt (nome semplice, senza percorsi) oppure testo inline; `tools` è facoltativo (max 12 comandi, comando max 2000 caratteri, id slug)."),
    tr("- Il plugin non esegue JavaScript: i comandi dichiarati diventano tool `plugin_<pluginId>_<commandId>` e passano dallo stesso permesso di bash; le istruzioni entrano nel prompt di sistema solo se il plugin è attivo. Un plugin senza istruzioni né comandi è segnato come errore."),
    tr("- Dopo aver creato i file, attivalo con `charliecode_config` action \"apply\": { \"plugins\": { \"user:<slug>\": { \"enabled\": true } } } (dopo l’ok dell’utente). Per disattivarlo metti enabled: false."),
    tr("- Esempio di plugin utile: istruzioni con i comandi e le convenzioni del progetto, più un tool per eseguire un comando ricorrente. Quando l’utente chiede un plugin, proponi cosa metterci, crea i file con write, poi attivalo."),
    '',
    '### Skill',
    tr("- Una skill è una cartella con `SKILL.md` in `<progetto>/.charliecode/skills/<slug>/` (progetto) o `{0}/<slug>/` (globali); vince quella di progetto con lo stesso id.", [skillsDir]),
    tr("- Formato `SKILL.md`: frontmatter minimo `---\nname: ...\ndescription: ...\n---` seguito dal corpo markdown con i passi; max 12000 caratteri letti dal tool `skill`. Nel prompt entrano solo nome e descrizione finché il tool non la carica."),
    '',
    tr("### Stato attuale"),
    tr("- Progetto: {0}", [workspace]),
    `- Versione app: ${options.appVersion ?? '(sconosciuta)'}`,
    tr("- Modello richiesto per questo turno: {0}", [model]),
    tr("- Modello predefinito: {0}", [config.defaultModel ?? tr('(nessuno)')]),
    tr("- Effort predefinito: {0} (quello di questa sessione può essere diverso)", [config.effort]),
    `- Provider attivi: ${activeProviders.length} · fallback: ${config.fallbackModels.join(', ') || tr('(nessuno)')}`,
    `- Plugin: ${pluginLine(config)}`,
    `- CLI esterne: ${cliProfiles.map((entry) => entry.profile.id).join(', ') || tr('(nessuna)')}`,
    `- Routing subagenti: ${routingLine(options.routing)}`,
    '',
    tr("### Quando ti chiedono di configurare CharlieCode"),
    tr("Vale per modello predefinito, effort, fallback, override per modello, passi degli agenti, plugin, provider, routing, squadre, skill e plugin dell’utente."),
    ...applyInstructions,
    tr("Le modifiche alla configurazione valgono dal prossimo turno; le nuove chat usano i nuovi default.")
  ].join('\n')
}

export interface AppStateInput {
  config: CharlieCodeConfig
  configPath: string
  appVersion?: string
  workspace?: string
  modelKey?: string
  /** Native models only: these are the valid keys for default/fallback/subagent. */
  models: ModelEntry[]
  /** Presence only. The key itself never leaves `resolveApiKey`. */
  providerKeys: Record<string, boolean>
  cliProfiles?: SelfKnowledgeCliProfile[]
  routing?: RoutingConfig
  skills?: { id: string; source: string }[]
}

/** Exact snapshot for the `charliecode_config` read action. */
export function formatAppState(input: AppStateInput): string {
  const { config } = input
  const lines: string[] = [
    tr("CONFIGURAZIONE DI CHARLIECODE (dati; non copiare il blocco nella risposta)"),
    `versione: ${input.appVersion ?? '(unknown)'}`,
    `lingua: ${config.language ?? 'en'}`,
    `config: ${input.configPath}`,
    tr("progetto: {0}", [input.workspace ?? tr('(nessuno)')]),
    tr("modello richiesto per questo turno: {0}", [input.modelKey ?? '(sconosciuto)']),
    tr("modello predefinito: {0}", [config.defaultModel ?? tr('(nessuno)')]),
    `effort predefinito: ${config.effort}`,
    `fallback: ${config.fallbackModels.join(', ') || tr('(nessuno)')}`,
    '',
    'provider:'
  ]

  for (const provider of config.providers) {
    lines.push(
      tr("- {0} ({1}) · attivo={2} · ", [provider.id, provider.label, provider.enabled ? 'si' : 'no']) +
        `key=${input.providerKeys[provider.id] ? 'si' : 'no'} · tipo=${provider.kind} · url=${provider.baseUrl}` +
        (provider.showAllModels ? ' · mostraTutti=true' : '')
    )
  }

  lines.push('', tr("modelli nativi (chiavi valide per defaultModel, fallback e subagentModel):"))
  const models = input.models.slice(0, 300)
  for (const model of models) {
    lines.push(`- ${model.key} — ${model.label}`)
  }
  if (input.models.length > models.length) {
    lines.push(tr("- … altri {0} modelli non elencati", [input.models.length - models.length]))
  }

  const overrides = Object.entries(config.modelOverrides)
  if (overrides.length > 0) {
    lines.push('', tr("override per modello:"))
    for (const [key, override] of overrides) {
      lines.push(
        `- ${key}: effort=${override.effort ?? '(default)'}` +
          (override.efforts ? ` · livelli=${override.efforts.join(', ')}` : '')
      )
    }
  }

  lines.push(
    '',
    `plugin: ${pluginLine(config)}`,
    tr("agenti: maxSteps={0} · subagentMaxSteps={1} · ", [config.agents.maxSteps, config.agents.subagentMaxSteps]) +
      `subagentModel=${config.agents.subagentModel ?? tr("(modello corrente)")}`,
    `autoApprove: ${config.agents.autoApprove.join(', ') || tr('(nessuno)')}`,
    `autoApproveCommands: ${config.agents.autoApproveCommands.join(', ') || tr('(nessuno)')}`,
    `CLI worker: ${config.external?.id ?? tr('(nessuna)')}`
  )

  const cliProfiles = input.cliProfiles ?? []
  lines.push('', 'CLI esterne:')
  if (cliProfiles.length === 0) {
    lines.push(tr("- (nessuna)"))
  } else {
    for (const entry of cliProfiles) {
      lines.push(
        tr("- {0} ({1}) · disponibile={2} · comando={3}{4}", [entry.profile.id, entry.profile.label, entry.available ? tr("sì") : tr("no"), entry.profile.command, entry.path ? tr(" · percorso={0}", [entry.path]) : ''])
      )
    }
  }

  lines.push('', `routing subagenti: ${routingLine(input.routing)}`)
  for (const team of input.routing?.teams ?? []) {
    lines.push(
      tr("- squadra {0}:{1} «{2}» · attiva={3} · agenti={4}", [team.scope, team.id, team.name, team.enabled ? 'si' : 'no', team.agents.map((agent) => agent.id).join(', ') || tr('(nessuno)')])
    )
  }
  if (input.routing?.source) lines.push(tr("routing file: {0}", [input.routing.source]))
  if (input.routing?.error) lines.push(tr("routing errore: {0}", [input.routing.error]))
  for (const agent of input.routing?.agents ?? []) {
    lines.push(
      tr("- agente {0} ({1}) · ruolo={2} · modello={3}", [agent.id, agent.name, agent.role, agent.modelKey ?? '(fallback)']) +
        `${agent.effort ? ` · effort=${agent.effort}` : ''} · skill=${agent.skills.join(', ') || '(tutte)'}` +
        `${agent.instructionsFile ? ` · istruzioni=${agent.instructionsFile}` : ''}`
    )
  }

  const skills = input.skills ?? []
  lines.push('', `skill: ${skills.map((skill) => `${skill.id} (${skill.source})`).join(', ') || tr('(nessuna)')}`)

  return lines.join('\n')
}
