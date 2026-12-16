import { resolvePlugins } from './plugins'
import { globalSkillsDir } from './skills'
import type { Platform } from './platform'
import type { RoutingConfig } from './routing'
import type { CharlieCodeConfig, CliProfile, ModelEntry } from './types'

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
        `${team.scope}:${team.id} «${team.name}»${team.enabled ? '' : ' (spenta)'} [${team.agents
          .map((agent) => agent.id)
          .join(', ')}]`
    )
    .join(', ')
  const parts = [
    roles ? `ruoli: ${roles}` : '',
    teams ? `squadre: ${teams}` : '',
    agents ? `squadra attiva: ${agents}` : ''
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
  const model = options.modelKey ?? config.defaultModel ?? '(nessuno)'
  const workspace = options.workspace ?? '(nessun progetto aperto)'

  const applyInstructions = options.canApply
    ? [
        '1. Chiama `charliecode_config` con action "read": ottieni lo stato esatto e le chiavi modello valide.',
        '2. Proponi la modifica concreta: cosa cambia, perché, effetto atteso. Se ci sono alternative, consiglia la migliore.',
        '3. Applica con action "apply" solo dopo l’ok dell’utente: il tool mostra il diff e chiede permesso. Non inventare chiavi modello.',
        '4. Plugin, provider, agenti, passi, permessi automatici e switch si cambiano con `charliecode_config`; routing, squadre e plugin dell’utente sono file del progetto (sezioni sotto).',
        '5. Per il routing puoi creare o modificare `.charliecode/routing.yaml` con write/edit (vedi «Squadre» sotto).',
        '6. Chiavi API e nuovi provider: guida l’utente in Impostazioni. Nuovi profili CLI: Impostazioni → CLI esterne (Analizza --help). Non modificare credentials.json.'
      ]
    : [
        'In questo backend non hai il tool `charliecode_config`: guida l’utente con passi e valori esatti (file, campo, valore).',
        'Puoi comunque creare squadre, skill e plugin scrivendo i file descritti sotto con i tuoi tool (se disponibili).',
        'Non inventare chiavi modello, non chiedere chiavi API in chat e non modificare credentials.json.'
      ]

  return [
    '## CharlieCode: conosci te stesso',
    'Sei CharlieCode, un’app desktop Electron (45) per il coding multi-agente: motore TypeScript headless (`src/engine`, puro Node), UI React 19 + Vite (`src/renderer/src`), preload unico (`src/preload`) e processo principale Electron con IPC tipizzato (`src/main/ipc/<dominio>.ts`, contratto in `src/shared/ipc.ts`). Non sei solo il modello: sei l’app che ospita la conversazione, e sai come è fatta e come si estende.',
    '',
    '### Funzioni che hai',
    '- Chat multi-backend: modelli nativi OpenAI-compatible o CLI esterne; la conversazione e il progetto restano gli stessi cambiando backend.',
    '- Modalità Piano (sola lettura: read, ls, glob, grep, find, outline, task, skill, charliecode_config read) e Build (scrive e esegue, con diff e permesso).',
    '- Team di agenti: `task` delega a ruoli explorer/reviewer/implementer o agli agenti della squadra scelta in topbar; i subagenti sono isolati, paralleli (max 2 livelli) e non devono toccare gli stessi file.',
    '- Skill: procedure riutilizzabili caricate su richiesta con il tool `skill`.',
    '- Plugin: 3 integrati (memory → `remember` e `.charliecode/memory.md`; advisor → `suggest_setup`; reach → `web_search`, `fetch_url`) più i plugin dell’utente creati da te o dall’utente.',
    '- Progetto: indice locale (`find`, `outline`), contesto da AGENTS.md/CHARLIECODE.md/CLAUDE.md, pannello modifiche con diff e revert, workbench anteprima/codice/browser, allegati, sessione JSONL con ricerca.',
    '- Aggiornamento automatico via release GitHub, controlli di permesso per tool e prefissi bash, auto-approvazioni configurabili.',
    '',
    '### Dove vive la configurazione',
    `- App: ${configPath} — JSON con provider (id, label, kind router/direct, baseUrl, apiKeyEnv, enabled, showAllModels, modelOverrides), defaultModel, effort, fallbackModels, modelOverrides, agents {maxSteps, subagentMaxSteps, subagentModel, maxParallelSubagents, autoApprove, autoApproveCommands}, plugins, external.`,
    `- Credenziali: ${credentialsPath} — le scrive solo l’utente. Non leggerle, non stamparle, non proporre di incollarle in chat.`,
    `- CLI esterne: ${cliDir}/<id>.json — profili definiti dall’utente: comando, argv, modelli, effort, output. Non esistono preset di prodotto.`,
    `- Routing/squadre: <progetto>/.charliecode/routing.yaml (squadre e ruoli del progetto) e ${platform.configDir}/routing.yaml (squadre globali e ruoli legacy). Le istruzioni degli agenti stanno in agents/<id>.md accanto al routing (quindi <progetto>/.charliecode/agents/ o ${platform.configDir}/agents/).`,
    '- Progetto: AGENTS.md / CHARLIECODE.md / CLAUDE.md, .charliecode/memory.md, .charliecode/skills/, .charliecode/plugins/.',
    `- Skill globali: ${globalSkillsDir(platform)}. Plugin globali: ${platform.configDir}/plugins/.`,
    '',
    '### Come sei fatto (architettura)',
    '- `src/engine/`: motore puro testabile senza GUI (agent loop, tool, routing, plugin, skill, contesto, sessioni, backend nativi/CLI). Nessun import di electron/react.',
    '- `src/shared/`: tipi e contratto IPC `CharlieCodeApi` (solo dati e funzioni pure).',
    '- `src/main/`: bootstrap Electron, finestra, updater, menu e handler IPC per dominio; i path si validano con `main/guards.ts` e si leggono da `main/platform.ts`.',
    '- `src/renderer/src/`: React, non tocca fs/rete/process: passa dal preload (`window.charliecode`). CSS in `styles.css` (base) e `theme.css` (redesign), token e superfici glass.',
    '- Un canale IPC nuovo tocca tre file: `shared/ipc.ts`, il dominio in `main/ipc/`, `preload/index.ts` (test `ipc/channels.test.ts` verifica che coincidano).',
    '- Backend: modelli nativi via API OpenAI-compatible oppure CLI esterne; stessa conversazione, contesto canonico per sessione con compattazione reversibile e sidecar `.context.json`.',
    '- Tool: read, ls, glob, grep, find (indice locale con ranking), outline (mappa definizioni), write, edit, bash, task, skill, charliecode_config. I plugin attivi aggiungono remember, suggest_setup, web_search, fetch_url e i comandi dei plugin dell’utente.',
    '- Permessi: ogni scrittura mostra un diff e chiede conferma; bash e comandi dei plugin si approvano per prefisso (autoApproveCommands). Plan mode blocca ogni scrittura e forza i subagenti a explorer.',
    '',
    '### Squadre di agenti (crearle e modificarle)',
    '- Formato file `routing.yaml`: `enabled: true` (o false), `roles:` per i tre ruoli di base (`explorer`, `reviewer`, `implementer` con `model` e `effort`), e `teams:` con più squadre nominate:',
    '  teams:',
    '    - id: studio',
    '      name: Studio',
    '      enabled: true',
    '      agents:',
    '        - id: analista',
    '          name: Analista',
    '          role: reviewer        # explorer/reviewer = sola lettura, implementer = scrive ed esegue',
    '          model: provider::model   # facoltativo: chiave nativa o "cli:<profilo>::<modello>"',
    '          effort: low           # facoltativo: none|low|high|max',
    '          skills: [code-review] # facoltativo: vuoto = tutte le skill',
    '          instructions: agents/analista.md  # relativo a .charliecode/ o ~/.charliecode/; scrivi il testo in quel file .md',
    '          mascot: { species: human, skin: skin3, hair: hair, hairStyle: bun, shirt: shirt3, accessory: bindi }',
    '- Valori mascotte: species human|alien, skin skin..skin5, hair hair|hair2|hair3, shirt shirt..shirt4, hairStyle short|buzz|curly|bun|straight, accessory none|bindi|turban|conical|wrap. Tutti facoltativi.',
    `- Ambito: squadra globale in \`${configDir}/routing.yaml\` (vale in tutti i progetti, istruzioni in \`${configDir}/agents/\`); squadra di progetto in \`<progetto>/.charliecode/routing.yaml\` (solo quel progetto, istruzioni in \`<progetto>/.charliecode/agents/\`). Non copiare squadre globali nel file di progetto.`,
    '- Limiti: max 20 squadre per file, max 12 agenti per squadra, istruzioni max 8000 caratteri; id slug minuscolo `[a-z0-9._-]`.',
    '- Quando l’utente chiede di creare/modificare una squadra: prima leggi il routing.yaml esistente (se c’è) e i file agents/*.md, poi aggiorna SOLO la squadra interessata con write/edit preservando `roles:` e le altre squadre; crea o aggiorna i file `.md` delle istruzioni. La squadra attiva si chiama `scope:id` (es. `project:studio`), usata in topbar e nel campo `teamId` della chat; se nessuna è scelta vince la prima attiva del progetto poi la globale. Conferma con l’utente prima di cancellare una squadra.',
    '',
    '### Plugin dell’utente (creare plugin ad hoc)',
    `- Un plugin dell’utente è una cartella con \`plugin.json\` (+ eventuale file di istruzioni): progetto in \`<progetto>/.charliecode/plugins/<slug>/\`, globale in \`${configDir}/plugins/<slug>/\`. Vince il plugin di progetto con lo stesso slug.`,
    '- `plugin.json`: { "name": "Nome", "description": "Cosa fa", "instructions": "PLUGIN.md", "tools": [{ "id": "build", "description": "Cosa esegue", "command": "npm run build" }] }. `instructions` può essere un file .md/.txt (nome semplice, senza percorsi) oppure testo inline; `tools` è facoltativo (max 12 comandi, comando max 2000 caratteri, id slug).',
    '- Il plugin non esegue JavaScript: i comandi dichiarati diventano tool `plugin_<pluginId>_<commandId>` e passano dallo stesso permesso di bash; le istruzioni entrano nel prompt di sistema solo se il plugin è attivo. Un plugin senza istruzioni né comandi è segnato come errore.',
    '- Dopo aver creato i file, attivalo con `charliecode_config` action "apply": { "plugins": { "user:<slug>": { "enabled": true } } } (dopo l’ok dell’utente). Per disattivarlo metti enabled: false.',
    '- Esempio di plugin utile: istruzioni con i comandi e le convenzioni del progetto, più un tool per eseguire un comando ricorrente. Quando l’utente chiede un plugin, proponi cosa metterci, crea i file con write, poi attivalo.',
    '',
    '### Skill',
    `- Una skill è una cartella con \`SKILL.md\` in \`<progetto>/.charliecode/skills/<slug>/\` (progetto) o \`${skillsDir}/<slug>/\` (globali); vince quella di progetto con lo stesso id.`,
    '- Formato `SKILL.md`: frontmatter minimo `---\nname: ...\ndescription: ...\n---` seguito dal corpo markdown con i passi; max 12000 caratteri letti dal tool `skill`. Nel prompt entrano solo nome e descrizione finché il tool non la carica.',
    '',
    '### Stato attuale',
    `- Progetto: ${workspace}`,
    `- Versione app: ${options.appVersion ?? '(sconosciuta)'}`,
    `- Modello richiesto per questo turno: ${model}`,
    `- Modello predefinito: ${config.defaultModel ?? '(nessuno)'}`,
    `- Effort predefinito: ${config.effort} (quello di questa sessione può essere diverso)`,
    `- Provider attivi: ${activeProviders.length} · fallback: ${config.fallbackModels.join(', ') || '(nessuno)'}`,
    `- Plugin: ${pluginLine(config)}`,
    `- CLI esterne: ${cliProfiles.map((entry) => entry.profile.id).join(', ') || '(nessuna)'}`,
    `- Routing subagenti: ${routingLine(options.routing)}`,
    '',
    '### Quando ti chiedono di configurare CharlieCode',
    'Vale per modello predefinito, effort, fallback, override per modello, passi degli agenti, plugin, provider, routing, squadre, skill e plugin dell’utente.',
    ...applyInstructions,
    'Le modifiche alla configurazione valgono dal prossimo turno; le nuove chat usano i nuovi default.'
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
    'CONFIGURAZIONE DI CHARLIECODE (dati; non copiare il blocco nella risposta)',
    `versione: ${input.appVersion ?? '(sconosciuta)'}`,
    `config: ${input.configPath}`,
    `progetto: ${input.workspace ?? '(nessuno)'}`,
    `modello richiesto per questo turno: ${input.modelKey ?? '(sconosciuto)'}`,
    `modello predefinito: ${config.defaultModel ?? '(nessuno)'}`,
    `effort predefinito: ${config.effort}`,
    `fallback: ${config.fallbackModels.join(', ') || '(nessuno)'}`,
    '',
    'provider:'
  ]

  for (const provider of config.providers) {
    lines.push(
      `- ${provider.id} (${provider.label}) · attivo=${provider.enabled ? 'si' : 'no'} · ` +
        `key=${input.providerKeys[provider.id] ? 'si' : 'no'} · tipo=${provider.kind} · url=${provider.baseUrl}` +
        (provider.showAllModels ? ' · mostraTutti=true' : '')
    )
  }

  lines.push('', 'modelli nativi (chiavi valide per defaultModel, fallback e subagentModel):')
  const models = input.models.slice(0, 300)
  for (const model of models) {
    lines.push(`- ${model.key} — ${model.label}`)
  }
  if (input.models.length > models.length) {
    lines.push(`- … altri ${input.models.length - models.length} modelli non elencati`)
  }

  const overrides = Object.entries(config.modelOverrides)
  if (overrides.length > 0) {
    lines.push('', 'override per modello:')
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
    `agenti: maxSteps=${config.agents.maxSteps} · subagentMaxSteps=${config.agents.subagentMaxSteps} · ` +
      `subagentModel=${config.agents.subagentModel ?? '(modello corrente)'}`,
    `autoApprove: ${config.agents.autoApprove.join(', ') || '(nessuno)'}`,
    `autoApproveCommands: ${config.agents.autoApproveCommands.join(', ') || '(nessuno)'}`,
    `CLI worker: ${config.external?.id ?? '(nessuna)'}`
  )

  const cliProfiles = input.cliProfiles ?? []
  lines.push('', 'CLI esterne:')
  if (cliProfiles.length === 0) {
    lines.push('- (nessuna)')
  } else {
    for (const entry of cliProfiles) {
      lines.push(
        `- ${entry.profile.id} (${entry.profile.label}) · disponibile=${entry.available ? 'si' : 'no'} · ` +
          `comando=${entry.profile.command}${entry.path ? ` · percorso=${entry.path}` : ''}`
      )
    }
  }

  lines.push('', `routing subagenti: ${routingLine(input.routing)}`)
  for (const team of input.routing?.teams ?? []) {
    lines.push(
      `- squadra ${team.scope}:${team.id} «${team.name}» · attiva=${team.enabled ? 'si' : 'no'} · agenti=${
        team.agents.map((agent) => agent.id).join(', ') || '(nessuno)'
      }`
    )
  }
  if (input.routing?.source) lines.push(`routing file: ${input.routing.source}`)
  if (input.routing?.error) lines.push(`routing errore: ${input.routing.error}`)
  for (const agent of input.routing?.agents ?? []) {
    lines.push(
      `- agente ${agent.id} (${agent.name}) · ruolo=${agent.role} · modello=${agent.modelKey ?? '(fallback)'}` +
        `${agent.effort ? ` · effort=${agent.effort}` : ''} · skill=${agent.skills.join(', ') || '(tutte)'}` +
        `${agent.instructionsFile ? ` · istruzioni=${agent.instructionsFile}` : ''}`
    )
  }

  const skills = input.skills ?? []
  lines.push('', `skill: ${skills.map((skill) => `${skill.id} (${skill.source})`).join(', ') || '(nessuna)'}`)

  return lines.join('\n')
}
