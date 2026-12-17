import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ModelOption } from './ModelPicker'
import { ModelPicker } from './ModelPicker'
import { GuideBox } from './GuideBox'
import { MascotAvatar, MascotDesk, MascotTeam, TEAM_LOOKS, resolveLook } from './Mascot'
import type {
  SkillInfo,
  SubagentRole,
  TeamMascot,
  TeamSavePayload,
  TeamScope,
  TeamStatus
} from '../../../shared/ipc'
import type { EffortLevel } from '../../../engine/types'
import { cliModelKey } from '../../../shared/cli-key'
import { ConfirmDialog } from './ConfirmDialog'
import { t } from '../i18n'

/**
 * The team manager: build, edit and delete agent teams visually.
 *
 * A team lives in either the global routing file (usable in every project) or
 * the project's own `.charliecode/routing.yaml` (only that project). The first
 * step lists both sets, separated by scope, so a team is never saved in the
 * wrong place by accident. Nothing is written until "Salva squadra": then the
 * agent `.md` files and the team entry are saved and the main agent can
 * delegate to each member by id with `task`.
 */

interface Draft {
  id: string
  name: string
  role: SubagentRole
  modelKey: string
  effort: EffortLevel | ''
  skills: string[]
  instructions: string
  mascot: TeamMascot
}

interface TeamDraft {
  /** Existing team key (`scope:id`); empty for a team being created. */
  key: string
  id: string
  name: string
  scope: TeamScope
  enabled: boolean
  agents: Draft[]
  /** Orchestration brief for the lead agent, saved as `teams/<id>.md`. */
  instructions: string
}

const ROLE_INFO: Record<SubagentRole, { label: string; hint: string; glyph: string }> = {
  explorer: {
    label: t("Esploratore"),
    hint: t("Legge il codice e riferisce. Non modifica file né esegue comandi."),
    glyph: '⌕'
  },
  reviewer: {
    label: t("Analista / revisore"),
    hint: t("Analizza, trova problemi e propone correzioni. Non modifica file."),
    glyph: '◎'
  },
  implementer: {
    label: t("Operativo"),
    hint: t("Scrive file e documenti, crea fogli o testi, esegue comandi e verifica."),
    glyph: '✦'
  }
}

const ROLES: SubagentRole[] = ['explorer', 'reviewer', 'implementer']
const EFFORT_LABELS: Record<EffortLevel, string> = {
  none: t("nessuno"),
  low: t("basso"),
  high: t("alto"),
  max: t("massimo")
}

const SKIN_OPTIONS: { value: NonNullable<TeamMascot['skin']>; label: string }[] = [
  { value: 'skin', label: t("Chiara") },
  { value: 'skin2', label: t("Ambrata") },
  { value: 'skin3', label: t("Calda") },
  { value: 'skin4', label: t("Scura") },
  { value: 'skin5', label: t("Lunare") }
]
const HAIR_OPTIONS: { value: NonNullable<TeamMascot['hair']>; label: string }[] = [
  { value: 'hair', label: t("Castano") },
  { value: 'hair2', label: t("Nero") },
  { value: 'hair3', label: t("Rame") }
]
const SHIRT_OPTIONS: { value: NonNullable<TeamMascot['shirt']>; label: string }[] = [
  { value: 'shirt', label: t("Blu") },
  { value: 'shirt2', label: t("Menta") },
  { value: 'shirt3', label: t("Sole") },
  { value: 'shirt4', label: t("Viola") }
]
const HAIR_STYLE_OPTIONS: { value: NonNullable<TeamMascot['hairStyle']>; label: string }[] = [
  { value: 'short', label: t("Corto") },
  { value: 'buzz', label: t("Rasato") },
  { value: 'curly', label: t("Riccio") },
  { value: 'bun', label: t("Chignon") },
  { value: 'straight', label: t("Liscio") }
]
const ACCESSORY_OPTIONS: { value: NonNullable<TeamMascot['accessory']>; label: string }[] = [
  { value: 'none', label: t("Nessuno") },
  { value: 'bindi', label: t("Bindi") },
  { value: 'turban', label: t("Turbante") },
  { value: 'conical', label: t("Cappello") },
  { value: 'wrap', label: t("Fascia") }
]
const SPECIES_OPTIONS: { value: NonNullable<TeamMascot['species']>; label: string }[] = [
  { value: 'human', label: t("Umano") },
  { value: 'alien', label: t("Collega") }
]

interface Preset {
  id: string
  label: string
  tagline: string
  role: SubagentRole
  instructions: string
  lookIndex: number
}

const PRESETS: Preset[] = [
  {
    id: 'analista',
    label: t("Analista"),
    tagline: t("Legge, capisce e riporta"),
    role: 'reviewer',
    lookIndex: 2,
    instructions: [
      t("# Analista"),
      '',
      t("Analizzi il codice e i requisiti e riporti solo fatti verificati."),
      t("- Parti dai file indicati e da chi li usa; cita sempre `file:riga`."),
      t("- Elenca problemi concreti, ordinati per impatto, con la correzione proposta."),
      t("- Non modificare file: il tuo risultato è un’analisi chiara."),
      t("- Se qualcosa non è chiaro, dichiara cosa manca invece di indovinare.")
    ].join('\n')
  },
  {
    id: 'sviluppatore',
    label: t("Sviluppatore"),
    tagline: t("Implementa e verifica"),
    role: 'implementer',
    lookIndex: 0,
    instructions: [
      t("# Sviluppatore"),
      '',
      t("Implementi la modifica richiesta nel progetto, con cambi minimi e coerenti."),
      t("- Leggi il file prima di modificarlo e segui lo stile esistente."),
      t("- Tieni il perimetro sui file dichiarati: non toccare altro senza motivo."),
      t("- Esegui il controllo più piccolo che copre la modifica (typecheck, test mirati o build)."),
      t("- Chiudi con un riassunto breve: cosa hai cambiato, come l’hai verificato.")
    ].join('\n')
  },
  {
    id: 'revisore',
    label: t("Revisore"),
    tagline: t("Cerca bug e rischi"),
    role: 'reviewer',
    lookIndex: 3,
    instructions: [
      t("# Revisore"),
      '',
      t("Fai review del codice indicato come farebbe un collega senior."),
      t("- Cerca bug, casi limite, regressioni e rischi di sicurezza."),
      t("- Ogni rilievo deve avere `file:riga`, perché è un problema e come si corregge."),
      t("- Distingui ciò che è certo da ciò che è un’ipotesi."),
      t("- Non modificare file.")
    ].join('\n')
  },
  {
    id: 'esploratore',
    label: t("Esploratore"),
    tagline: t("Mappa il progetto"),
    role: 'explorer',
    lookIndex: 4,
    instructions: [
      t("# Esploratore"),
      '',
      t("Esplori il progetto e costruisci una mappa utile per chi lavora dopo di te."),
      t("- Usa `find` e `outline` per orientarti, poi `read` sui file rilevanti."),
      t("- Rispondi con percorsi, simboli e flusso del codice, non con impressioni."),
      t("- Non modificare file né eseguire comandi che cambiano lo stato.")
    ].join('\n')
  },
  {
    id: 'tester',
    label: t("Tester"),
    tagline: t("Scrive ed esegue i test"),
    role: 'implementer',
    lookIndex: 1,
    instructions: [
      t("# Tester"),
      '',
      t("Scrivi ed esegui test per verificare la modifica richiesta."),
      t("- Prima capisci il comportamento atteso, poi scrivi test mirati e leggibili."),
      t("- Esegui solo i test pertinenti e riporta l’esito reale, senza nascondere fallimenti."),
      t("- Se un test fallisce, spiega la causa: non indebolire l’asserzione per farlo passare.")
    ].join('\n')
  },
  {
    id: 'ricercatore-web',
    label: t("Ricercatore web"),
    tagline: t("Cerca e legge pagine web"),
    role: 'explorer',
    lookIndex: 2,
    instructions: [
      t("# Ricercatore web"),
      '',
      t("Cerchi informazioni aggiornate sul web e prepari una sintesi con le fonti."),
      t("- Parti con `web_search` usando parole chiave precise; se una ricerca non basta, riformulala o restringila."),
      t("- Apri le pagine più affidabili con `fetch_url` prima di riportarne il contenuto."),
      t("- Preferisci fonti ufficiali, primarie e recenti; indica sempre titolo e URL."),
      t("- Se una pagina non si apre o i dati non bastano, dillo: non inventare fatti, date o numeri."),
      t("- Chiudi con una risposta breve in italiano e l’elenco delle fonti usate.")
    ].join('\n')
  },
  {
    id: 'foglio-di-calcolo',
    label: t("Foglio di calcolo"),
    tagline: t("Crea e aggiorna CSV ed Excel"),
    role: 'implementer',
    lookIndex: 0,
    instructions: [
      t("# Foglio di calcolo"),
      '',
      t("Crei e aggiorni fogli di calcolo (CSV/TSV o Excel `.xlsx`) in base a ciò che chiede l’utente."),
      t("- Chiarisci prima colonne, righe e ordine dei dati; se manca un dettaglio, fai una scelta sensata e spiegalo."),
      t("- Per tabelle semplici scrivi un CSV/TSV con intestazioni chiare. Per un vero `.xlsx` usa un breve script Python con `openpyxl` se è disponibile; altrimenti consegna il CSV e spiega come aprirlo in Excel."),
      t("- Prima di scrivere controlla il contenuto (righe, colonne, totali) e non inventare dati: segna i valori mancanti come «da verificare»."),
      t("- Salva il file nella cartella del progetto e chiudi dicendo nome del file, colonne e cosa contiene.")
    ].join('\n')
  },
  {
    id: 'riassunto-documenti',
    label: t("Riassunto documenti"),
    tagline: t("Legge file e prepara sintesi"),
    role: 'explorer',
    lookIndex: 4,
    instructions: [
      t("# Riassunto documenti"),
      '',
      t("Leggi documenti e file di testo e ne prepari un riassunto chiaro e fedele."),
      t("- Trova i file giusti con `glob`/`grep` e leggili con `read`; se sono lunghi, leggi a pezzi."),
      t("- Scrivi in italiano semplice: prima una sintesi di 3-5 righe, poi i punti chiave e le eventuali azioni o scadenze."),
      t("- Cita i nomi dei file e, quando utile, la sezione o la riga; segnala ciò che non è chiaro o manca."),
      t("- Non modificare i file: il tuo risultato è il riassunto.")
    ].join('\n')
  }
]

/** Starter playbook offered in the team instructions box. */
const TEAM_TEMPLATE = t(
  "# Come lavora la squadra\n\n1. Analisi (analisti): raccogli i requisiti, studia cosa esiste già e valuta la fattibilità. Passa al passo successivo solo quando l’analisi è chiara.\n2. Architettura (architetto): definisci l’architettura e scomponi il lavoro in task indipendenti, ognuno con file e criteri di verifica.\n3. Sviluppo in parallelo (sviluppatori): assegna i task indipendenti; un file appartiene a un solo agente.\n4. Verifica e integrazione: controlla i risultati, esegui i test e chiudi tu il turno.\n\n- Rispetta l’ordine: un passo parte solo quando il precedente è finito.\n- Parallelizza solo i task che non condividono file.\n- Se un ruolo manca nella squadra, fai tu quel passo.\n- Passa a ogni agente le decisioni e i risultati dei passi precedenti."
)

function slug(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48)
}

function uniqueId(base: string, list: Draft[]): string {
  const root = slug(base) || t("agente")
  let id = root
  let suffix = 2
  while (list.some((agent) => agent.id === id)) id = `${root.slice(0, 40)}-${suffix++}`
  return id
}

function mascotFromLook(index: number): TeamMascot {
  const look = TEAM_LOOKS[index % TEAM_LOOKS.length] ?? TEAM_LOOKS[0]!
  const mascot: TeamMascot = {
    skin: look.skin,
    hair: look.hair,
    shirt: look.shirt,
    hairStyle: look.hairStyle,
    accessory: look.accessory
  }
  if (look.species) mascot.species = look.species
  return mascot
}

function draftFromStatus(agent: {
  id: string
  name: string
  role: SubagentRole
  modelKey?: string
  effort?: EffortLevel
  skills: string[]
  instructions?: string
  mascot?: TeamMascot
}): Draft {
  return {
    id: agent.id,
    name: agent.name,
    role: agent.role,
    modelKey: agent.modelKey ?? '',
    effort: agent.effort ?? '',
    skills: [...agent.skills],
    instructions: agent.instructions ?? '',
    mascot: agent.mascot ?? {}
  }
}

function teamDraftFromStatus(team: TeamStatus): TeamDraft {
  return {
    key: team.key,
    id: team.id,
    name: team.name,
    scope: team.scope,
    enabled: team.enabled,
    agents: team.agents.map(draftFromStatus),
    instructions: team.instructions ?? ''
  }
}

const SCOPE_LABEL: Record<TeamScope, string> = {
  project: t("Questo progetto"),
  global: t("Tutti i progetti")
}

export function TeamWizard({
  onClose,
  initialTeamKey
}: {
  onClose: () => void
  initialTeamKey?: string
}): React.JSX.Element {
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [teams, setTeams] = useState<TeamStatus[]>([])
  const [leadModel, setLeadModel] = useState('')
  const [workspace, setWorkspace] = useState<string | undefined>()
  const [modelOptions, setModelOptions] = useState<ModelOption[]>([])
  const [memberModelOptions, setMemberModelOptions] = useState<ModelOption[]>([])
  const [skills, setSkills] = useState<SkillInfo[]>([])
  const [view, setView] = useState<'library' | 'team' | 'edit'>('library')
  const [editingTeam, setEditingTeam] = useState<TeamDraft | null>(null)
  const [editIndex, setEditIndex] = useState<number | null>(null)
  const [newName, setNewName] = useState('')
  const [newScope, setNewScope] = useState<TeamScope>('project')
  const [confirmDelete, setConfirmDelete] = useState<{
    id: string
    name: string
    scope: TeamScope
  } | null>(null)
  const openedInitial = useRef(false)

  const applyTeam = useCallback((team: TeamStatus): void => {
    setEditingTeam(teamDraftFromStatus(team))
    setEditIndex(null)
    setView('team')
  }, [])

  useEffect(() => {
    let cancelled = false
    void (async () => {
      try {
        const [routing, modelsResponse, skillList, info] = await Promise.all([
          window.charliecode.routing(),
          window.charliecode.models(),
          window.charliecode.skills(),
          window.charliecode.info()
        ])
        if (cancelled) return

        const leadOptions: ModelOption[] = modelsResponse.models.map((model) => ({
          key: model.key,
          label: model.label,
          group: model.providerLabel
        }))
        const memberOptions: ModelOption[] = [
          {
            key: '',
            label: t("Eredita (worker o predefinito)"),
            group: t("Predefinito")
          }
        ]
        for (const model of modelsResponse.models) {
          if (model.providerId === 'cli') {
            memberOptions.push({
              key: model.key,
              label: t("{0} · predefinito", [model.label]),
              group: t("CLI esterne")
            })
            for (const cliModel of model.cliModels ?? []) {
              memberOptions.push({
                key: cliModelKey(model.id, cliModel),
                label: `${model.label} · ${cliModel}`,
                group: t("CLI esterne")
              })
            }
          } else {
            memberOptions.push({
              key: model.key,
              label: model.label,
              group: model.providerLabel
            })
          }
        }

        const ws = info.workspacePath ?? routing.source?.replace(/\/\.charliecode\/routing\.yaml$/, '')
        setModelOptions(leadOptions)
        setMemberModelOptions(memberOptions)
        setSkills(skillList)
        setLeadModel(info.defaultModel ?? '')
        setWorkspace(ws)
        setNewScope(ws ? 'project' : 'global')
        setTeams(routing.teams)
        setLoading(false)

        if (initialTeamKey && !openedInitial.current) {
          openedInitial.current = true
          const match = routing.teams.find((team) => team.key === initialTeamKey)
          if (match) {
            setEditingTeam(teamDraftFromStatus(match))
            setView('team')
          }
        }
      } catch (cause) {
        if (!cancelled) {
          setError(cause instanceof Error ? cause.message : String(cause))
          setLoading(false)
        }
      }
    })()
    return () => {
      cancelled = true
    }
  }, [initialTeamKey])

  const editingAgent = useMemo(
    () => (view === 'edit' && editIndex !== null ? editingTeam?.agents[editIndex] : undefined),
    [editIndex, editingTeam, view]
  )

  const patchAgent = useCallback(
    (index: number, patch: Partial<Draft>): void => {
      setEditingTeam((current) =>
        current
          ? {
              ...current,
              agents: current.agents.map((agent, i) =>
                i === index ? { ...agent, ...patch } : agent
              )
            }
          : current
      )
    },
    []
  )

  const patchTeam = useCallback((patch: Partial<TeamDraft>): void => {
    setEditingTeam((current) => (current ? { ...current, ...patch } : current))
  }, [])

  const openAgent = (index: number): void => {
    setEditIndex(index)
    setView('edit')
  }

  const addBlankAgent = (): void => {
    if (!editingTeam) return
    const duplicateNames = editingTeam.agents.filter((agent) =>
      agent.name.startsWith(t("Nuovo agente"))
    ).length
    const name = duplicateNames > 0 ? t("Nuovo agente {0}", [duplicateNames + 1]) : t("Nuovo agente")
    const draft: Draft = {
      id: '',
      name,
      // "implementer" is the permission level that may write files and run
      // commands: a blank agent needs it to do any real work, and the user can
      // switch to read-only in the editor.
      role: 'implementer',
      modelKey: '',
      effort: '',
      skills: [],
      instructions: '',
      mascot: mascotFromLook(editingTeam.agents.length)
    }
    setEditingTeam((current) => {
      if (!current) return current
      const next = [...current.agents, draft]
      setEditIndex(next.length - 1)
      return { ...current, agents: next }
    })
    setView('edit')
  }

  const addPreset = (preset: Preset): void => {
    if (!editingTeam) return
    const id = uniqueId(preset.id, editingTeam.agents)
    const duplicateNames = editingTeam.agents.filter((agent) =>
      agent.name.startsWith(preset.label)
    ).length
    const name = duplicateNames > 0 ? `${preset.label} ${duplicateNames + 1}` : preset.label
    const draft: Draft = {
      id,
      name,
      role: preset.role,
      modelKey: '',
      effort: '',
      skills: [],
      instructions: preset.instructions,
      mascot: mascotFromLook(preset.lookIndex)
    }
    setEditingTeam((current) => {
      if (!current) return current
      const next = [...current.agents, draft]
      setEditIndex(next.length - 1)
      return { ...current, agents: next }
    })
    setView('edit')
  }

  const removeAgent = (index: number): void => {
    setEditingTeam((current) =>
      current ? { ...current, agents: current.agents.filter((_, i) => i !== index) } : current
    )
  }

  const toggleSkill = (index: number, skillId: string): void => {
    const agent = editingTeam?.agents[index]
    if (!agent) return
    const has = agent.skills.includes(skillId)
    patchAgent(index, {
      skills: has ? agent.skills.filter((id) => id !== skillId) : [...agent.skills, skillId]
    })
  }

  const createTeam = (): void => {
    const name = newName.trim()
    if (!name) {
      setError(t("Dai un nome alla nuova squadra."))
      return
    }
    if (newScope === 'project' && !workspace) {
      setError(t("Apri un progetto per creare una squadra del progetto."))
      return
    }
    setError(null)
    setEditingTeam({
      key: '',
      id: '',
      name,
      scope: newScope,
      enabled: true,
      agents: [],
      instructions: ''
    })
    setNewName('')
    setView('team')
  }

  const save = async (): Promise<void> => {
    if (!editingTeam) return
    if (!editingTeam.name.trim()) {
      setError(t("La squadra non ha un nome."))
      setView('team')
      return
    }
    if (editingTeam.scope === 'project' && !workspace) {
      setError(t("Apri un progetto per salvare una squadra del progetto."))
      return
    }
    const invalid = editingTeam.agents.findIndex((agent) => !agent.name.trim())
    if (invalid >= 0) {
      setError(t("L’agente {0} non ha un nome.", [invalid + 1]))
      setEditIndex(invalid)
      setView('edit')
      return
    }
    setSaving(true)
    setError(null)
    try {
      const payload: TeamSavePayload = {
        ...(editingTeam.id ? { teamId: editingTeam.id } : {}),
        name: editingTeam.name.trim(),
        scope: editingTeam.scope,
        enabled: editingTeam.enabled && editingTeam.agents.length > 0,
        ...(editingTeam.instructions.trim() ? { instructions: editingTeam.instructions } : {}),
        agents: editingTeam.agents.map((agent) => ({
          id: agent.id || agent.name,
          name: agent.name.trim(),
          role: agent.role,
          ...(agent.modelKey ? { modelKey: agent.modelKey } : {}),
          ...(agent.effort ? { effort: agent.effort } : {}),
          skills: agent.skills,
          instructions: agent.instructions,
          ...(Object.keys(agent.mascot).length > 0 ? { mascot: agent.mascot } : {})
        })),
        leadModel: leadModel || null
      }
      const next = await window.charliecode.saveTeam(payload)
      setTeams(next.teams)
      setNotice(t("Squadra «{0}» salvata in {1}.", [editingTeam.name.trim(), SCOPE_LABEL[editingTeam.scope].toLowerCase()]))
      setEditingTeam(null)
      setEditIndex(null)
      setView('library')
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setSaving(false)
    }
  }

  const removeTeam = async (team: { id: string; name: string; scope: TeamScope }): Promise<void> => {
    setConfirmDelete(null)
    setError(null)
    try {
      const next = await window.charliecode.deleteTeam({ scope: team.scope, id: team.id })
      setTeams(next.teams)
      setNotice(t("Squadra «{0}» eliminata.", [team.name]))
      if (editingTeam?.key === `${team.scope}:${team.id}`) {
        setEditingTeam(null)
        setView('library')
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    }
  }

  const projectTeams = teams.filter((team) => team.scope === 'project')
  const globalTeams = teams.filter((team) => team.scope === 'global')

  const step = view === 'library' ? 1 : view === 'team' ? 2 : 3

  return (
    <div className="overlay tw-overlay" onClick={onClose}>
      <div
        className="tw"
        role="dialog"
        aria-modal="true"
        aria-label={t("Squadre di agenti")}
        onClick={(event) => event.stopPropagation()}
      >
        <header className="tw-head">
          <div className="tw-head-title">
            <span className="tw-badge" aria-hidden="true">
              ✦
            </span>
            <div>
              <h2>{t("Squadre di agenti")}</h2>
              <p className="muted small">
                {t("Una squadra è un gruppo di aiutanti a cui Charlie può passare un pezzo di lavoro. Ti guido in tre passi: crea la squadra, aggiungi gli aiutanti, dai a ciascuno il suo mestiere. Non serve sapere cos’è un «subagente»: pensa a chi vorresti affiancare.")}</p>
            </div>
          </div>
          <button className="ghost small" onClick={onClose} aria-label={t("Chiudi")} title={t("Chiudi")}>
            ✕
          </button>
        </header>

        <ol className="tw-steps">
          <li className={step === 1 ? 'active' : 'done'}>
            <span>1</span> {t("Le squadre")}</li>
          <li className={step === 2 ? 'active' : step > 2 ? 'done' : ''}>
            <span>2</span> {editingTeam?.name || t("Squadra")}
          </li>
          <li className={step === 3 ? 'active' : ''}>
            <span>3</span> {editingAgent?.name || t("Agente")}
          </li>
        </ol>

        {error && <div className="message-error tw-error">{error}</div>}
        {notice && <div className="tw-notice">{notice}</div>}

        {loading ? (
          <div className="tw-body tw-loading">
            <MascotDesk width={118} mood="thinking" />
            <span className="muted small">{t("Preparo le squadre…")}</span>
          </div>
        ) : view === 'library' ? (
          <div className="tw-body tw-library">
            <GuideBox title={t("Come funziona una squadra (in parole semplici)")} glyph="✦">
              <p>
                {t("Quando il lavoro è grande, Charlie può chiamare altri aiutanti e dare a ciascuno un compito: uno cerca informazioni, uno scrive, uno controlla. Ogni aiutante è un «agente» con un nome, un mestiere, le sue istruzioni e la sua faccia. Tu decidi chi c’è nella squadra; Charlie lo chiamerà quando serve.")}</p>
              <ol className="guide-steps">
                <li>
                  <strong>{t("1. Crea la squadra")}</strong> {t("qui sotto: scegli un nome e decidi se vale solo per questo progetto o per tutti i tuoi progetti.")}</li>
                <li>
                  <strong>{t("2. Aggiungi gli aiutanti")}</strong> {t("partendo da un’idea pronta (Analista, Sviluppatore, Ricercatore web, Foglio di calcolo, Riassunto documenti…) oppure da zero, con «Crea un agente da zero»: decidi tu nome, mestiere e istruzioni. Un aiutante può fare ricerca sul web, scrivere su un foglio di calcolo o riassumere documenti, non solo codice.")}</li>
                <li>
                  <strong>{t("3. Compila la scheda di ogni aiutante")}</strong>{t(": cosa fa, quale modello usa, quali skill vede e quali istruzioni scritte seguire. Ti spiego ogni campo nella schermata successiva.")}</li>
              </ol>
              <p>
                <strong>{t("Come si usa poi?")}</strong> {t("In alto nella chat scegli la squadra dal selettore e premi «Squadra» quando vuoi che Charlie divida il lavoro; oppure in chat chiedi di usare un certo aiutante. La squadra «Automatica» usa la prima attiva.")}</p>
            </GuideBox>
            <section className="tw-new">
              <div className="tw-new-copy">
                <span className="tw-eyebrow">{t("Nuova squadra · passo 1")}</span>
                <h3>{t("Dai un nome alla squadra")}</h3>
                <p className="muted small">
                  {t("Un nome semplice che ti ricordi, per esempio «Squadra del negozio» o «Studio». Poi scegli")}<strong>{t("Progetto")}</strong> {t("se vale solo per la cartella aperta (la scelta giusta per un lavoro specifico) oppure")}<strong>{t("Globale")}</strong> {t("se vuoi ritrovarla in tutte le tue cartelle. Puoi cambiare tutto dopo.")}</p>
              </div>
              <div className="tw-new-form">
                <input
                  className="tw-input"
                  value={newName}
                  placeholder={t("Nome della squadra (es. Backend API)")}
                  maxLength={80}
                  onChange={(event) => setNewName(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') createTeam()
                  }}
                />
                <div className="tw-scope-switch" role="group" aria-label={t("Ambito della squadra")}>
                  <button
                    type="button"
                    className={newScope === 'project' ? 'active' : ''}
                    aria-pressed={newScope === 'project'}
                    disabled={!workspace}
                    title={
                      workspace
                        ? t("Vale solo per il progetto aperto")
                        : t("Apri un progetto per creare una squadra di progetto")
                    }
                    onClick={() => setNewScope('project')}
                  >
                    {t("Progetto")}</button>
                  <button
                    type="button"
                    className={newScope === 'global' ? 'active' : ''}
                    aria-pressed={newScope === 'global'}
                    onClick={() => setNewScope('global')}
                  >
                    {t("Globale")}</button>
                </div>
                <button className="primary" onClick={createTeam} disabled={!newName.trim()}>
                  {newScope === 'project' ? t("+ Crea squadra nel progetto") : t("+ Crea squadra globale")}
                </button>
                <span className="tw-new-hint muted small">
                  {newScope === 'project'
                    ? t("Progetto: la squadra compare solo quando apri questa cartella.")
                    : t("Globale: la squadra compare in ogni progetto.")}
                </span>
              </div>
            </section>

            <TeamGroup
              title={t("Questo progetto")}
              hint={
                workspace
                  ? t("Visibili solo in questo progetto.")
                  : t("Apri un progetto per creare squadre dedicate.")
              }
              teams={projectTeams}
              empty={t("Nessuna squadra per questo progetto.")}
              onEdit={applyTeam}
              onDelete={(team) => setConfirmDelete({ id: team.id, name: team.name, scope: team.scope })}
            />
            <TeamGroup
              title={t("Tutti i progetti")}
              hint={t("Disponibili in ogni progetto.")}
              teams={globalTeams}
              empty={t("Nessuna squadra globale.")}
              onEdit={applyTeam}
              onDelete={(team) => setConfirmDelete({ id: team.id, name: team.name, scope: team.scope })}
            />
          </div>
        ) : view === 'team' && editingTeam ? (
          <div className="tw-body tw-team">
            <section className="tw-hero">
              <div className="tw-hero-art">
                {editingTeam.agents.length > 0 ? (
                  <MascotTeam
                    width={460}
                    members={editingTeam.agents.map((agent, index) => ({
                      id: agent.id || `agent-${index}`,
                      label: agent.name,
                      look: resolveLook(agent.mascot, index)
                    }))}
                  />
                ) : (
                  <MascotDesk width={128} mood="thinking" />
                )}
              </div>
              <div className="tw-lead">
                <span className="tw-eyebrow">{t("Squadra")}</span>
                <div className="tw-team-title-row">
                  <input
                    className="tw-input tw-team-name"
                    value={editingTeam.name}
                    placeholder={t("Nome della squadra")}
                    maxLength={80}
                    aria-label={t("Nome della squadra")}
                    onChange={(event) => patchTeam({ name: event.target.value })}
                  />
                  <span className={`scope-badge ${editingTeam.scope}`}>
                    {SCOPE_LABEL[editingTeam.scope]}
                  </span>
                </div>
                <p className="muted small">
                  {t("Qui sotto scegli chi aiuta Charlie in questa squadra. Quando Charlie deve delegare qualcosa, chiama ogni aiutante con il suo nome o con l’«id» (una sigla corta che scegli nella scheda). Non devi fare niente di speciale in chat: basta chiedere un lavoro.")}</p>
                <label className="tw-field">
                  <span>{t("Modello di Charlie (predefinito per le nuove chat)")}</span>
                  <ModelPicker
                    options={modelOptions}
                    value={leadModel}
                    onChange={setLeadModel}
                    disabled={modelOptions.length === 0}
                    title={modelOptions.find((option) => option.key === leadModel)?.label ?? ''}
                  />
                </label>
                <p className="tw-lead-note muted small">
                  {t("Per questa chat puoi sempre cambiarlo dalla barra in alto.")}</p>
              </div>
            </section>

            <GuideBox title={t("Passo 2: chi sono i tuoi aiutanti?")} glyph="✎" tone="tip">
              <p>
                {t("Non devi riempire tutto. Per ogni aiutante bastano un nome e un mestiere: le altre cose sono facoltative e hanno valori sensati già pronti. Puoi partire da zero con")}{' '}
                <strong>{t("Crea un agente da zero")}</strong> {t("(decidi tu tutto), oppure toccare una delle")}{' '}
                <strong>{t("idee pronte")}</strong> {t("in fondo alla pagina (Analista, Sviluppatore, Revisore, Esploratore, Tester, Ricercatore web, Foglio di calcolo, Riassunto documenti): creo io la scheda e poi la modifichi cliccandoci sopra.")}</p>
            </GuideBox>

            <section className="tw-roster">
              <div className="tw-roster-head">
                <div>
                  <h3>{t("Membri della squadra")}</h3>
                  <p className="muted small">
                    {editingTeam.agents.length === 0
                      ? t("Nessun agente: aggiungi il primo da un’idea qui sotto.")
                      : t("{0} agente{1} · clicca una scheda per modificarla.", [editingTeam.agents.length, editingTeam.agents.length === 1 ? '' : 'i'])}
                  </p>
                </div>
                <label className="tw-enable">
                  <input
                    type="checkbox"
                    checked={editingTeam.enabled && editingTeam.agents.length > 0}
                    disabled={editingTeam.agents.length === 0}
                    onChange={(event) => patchTeam({ enabled: event.target.checked })}
                  />
                  <span>{t("Squadra attiva")}</span>
                </label>
              </div>

              {editingTeam.agents.length > 0 && (
                <div className="tw-grid">
                  {editingTeam.agents.map((agent, index) => {
                    const info = ROLE_INFO[agent.role]
                    const modelLabel =
                      agent.modelKey ||
                      (memberModelOptions.find((option) => option.key === '')?.label ?? t("Eredita"))
                    return (
                      <div key={`${agent.id}-${index}`} className="tw-card">
                        <button
                          type="button"
                          className="tw-card-main"
                          onClick={() => openAgent(index)}
                          title={t("Modifica questo agente")}
                        >
                          <MascotAvatar
                            look={resolveLook(agent.mascot, index)}
                            size={64}
                            className="tw-card-avatar"
                          />
                          <span className="tw-card-body">
                            <span className="tw-card-name">{agent.name || t("Senza nome")}</span>
                            <span className={`tw-role ${agent.role}`}>
                              {info.glyph} {info.label}
                            </span>
                            <span className="tw-card-model">{modelLabel}</span>
                            <span className="tw-card-meta muted">
                              {agent.skills.length > 0
                                ? t("{0} skill", [agent.skills.length])
                                : t("tutte le skill")}
                              {agent.instructions.trim() ? t(" · .md") : ''}
                            </span>
                          </span>
                        </button>
                        <button
                          type="button"
                          className="tw-card-remove"
                          onClick={() => removeAgent(index)}
                          title={t("Togli {0}", [agent.name || 'agente'])}
                          aria-label={t("Togli {0}", [agent.name || 'agente'])}
                        >
                          ✕
                        </button>
                      </div>
                    )
                  })}
                </div>
              )}

              <div className="tw-blank">
                <span className="tw-eyebrow">{t("Da zero")}</span>
                <button type="button" className="tw-blank-card" onClick={addBlankAgent}>
                  <span className="tw-blank-glyph" aria-hidden="true">
                    ＋
                  </span>
                  <span className="tw-blank-copy">
                    <strong>{t("Crea un agente da zero")}</strong>
                    <small>
                      {t("Non parti da un’idea: scegli tu nome, mestiere, istruzioni e cosa può fare. Va bene anche per ricerca sul web, fogli di calcolo o riassunti di file.")}</small>
                  </span>
                </button>
              </div>

              <div className="tw-presets">
                <span className="tw-eyebrow">{t("Oppure parti da un’idea (tocca per aggiungere)")}</span>
                <div className="tw-preset-row">
                  {PRESETS.map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      className="tw-preset"
                      onClick={() => addPreset(preset)}
                    >
                      <span>{preset.label}</span>
                      <small>{preset.tagline}</small>
                    </button>
                  ))}
                </div>
              </div>
            </section>

            <section className="tw-team-brief">
              <div className="tw-roster-head">
                <div>
                  <h3>{t("Istruzioni per il team")}</h3>
                  <p className="muted small">
                    {t("Qui scrivi come vuoi che Charlie orchestri la squadra: chi parte prima, cosa consegna e quando passare al passo dopo. Charlie legge queste istruzioni quando lavora con la squadra.")}</p>
                </div>
                <button
                  type="button"
                  className="ghost small"
                  onClick={() => patchTeam({ instructions: TEAM_TEMPLATE })}
                  title={t("Inserisci uno schema di orchestrazione")}
                >
                  {t("Inserisci uno schema di orchestrazione")}</button>
              </div>
              <textarea
                className="tw-textarea"
                value={editingTeam.instructions}
                rows={9}
                spellCheck={false}
                aria-label={t("Istruzioni per il team")}
                placeholder={t("Scrivi qui l’ordine di lavoro della squadra…\n\nEsempio:\n1. Gli analisti raccolgono i requisiti e valutano la fattibilità.\n2. L’architetto definisce l’architettura e scompone il lavoro in task.\n3. Gli sviluppatori implementano i task indipendenti in parallelo.\n4. Tu verifichi, integri e chiudi il turno.")}
                onChange={(event) => patchTeam({ instructions: event.target.value })}
              />
              <p className="muted small">
                {t("Facoltativo. Se lo lasci vuoto, Charlie decide l’ordine da sé. Salvato in {0}.", [
                  `.charliecode/teams/${slug(editingTeam.id || editingTeam.name) || 'squadra'}.md`
                ])}</p>
            </section>
          </div>
        ) : view === 'edit' && editingAgent && editIndex !== null && editingTeam ? (
          <div className="tw-body tw-edit">
            <aside className="tw-edit-aside">
              <div className="tw-preview">
                <MascotAvatar
                  look={resolveLook(editingAgent.mascot, editIndex)}
                  size={128}
                  className="tw-preview-avatar"
                />
                <span className="tw-preview-name">{editingAgent.name || t("Nuovo agente")}</span>
                <span className={`tw-role ${editingAgent.role}`}>
                  {ROLE_INFO[editingAgent.role].label}
                </span>
              </div>

              <div className="tw-mascot">
                <span className="tw-eyebrow">{t("Mascotte")}</span>
                <MascotRow
                  label={t("Specie")}
                  options={SPECIES_OPTIONS}
                  value={editingAgent.mascot.species ?? 'human'}
                  onChange={(value) =>
                    patchAgent(editIndex, { mascot: { ...editingAgent.mascot, species: value } })
                  }
                />
                <MascotRow
                  label={t("Carnagione")}
                  options={SKIN_OPTIONS}
                  value={editingAgent.mascot.skin ?? resolveLook(editingAgent.mascot, editIndex).skin}
                  onChange={(value) =>
                    patchAgent(editIndex, { mascot: { ...editingAgent.mascot, skin: value } })
                  }
                />
                <MascotRow
                  label={t("Capelli")}
                  options={HAIR_STYLE_OPTIONS}
                  value={
                    editingAgent.mascot.hairStyle ?? resolveLook(editingAgent.mascot, editIndex).hairStyle
                  }
                  onChange={(value) =>
                    patchAgent(editIndex, { mascot: { ...editingAgent.mascot, hairStyle: value } })
                  }
                />
                <MascotRow
                  label={t("Colore")}
                  options={HAIR_OPTIONS}
                  value={editingAgent.mascot.hair ?? resolveLook(editingAgent.mascot, editIndex).hair}
                  onChange={(value) =>
                    patchAgent(editIndex, { mascot: { ...editingAgent.mascot, hair: value } })
                  }
                />
                <MascotRow
                  label={t("Accessorio")}
                  options={ACCESSORY_OPTIONS}
                  value={
                    editingAgent.mascot.accessory ??
                    resolveLook(editingAgent.mascot, editIndex).accessory
                  }
                  onChange={(value) =>
                    patchAgent(editIndex, { mascot: { ...editingAgent.mascot, accessory: value } })
                  }
                />
                <MascotRow
                  label={t("Maglia")}
                  options={SHIRT_OPTIONS}
                  value={editingAgent.mascot.shirt ?? resolveLook(editingAgent.mascot, editIndex).shirt}
                  onChange={(value) =>
                    patchAgent(editIndex, { mascot: { ...editingAgent.mascot, shirt: value } })
                  }
                />
              </div>
            </aside>

            <section className="tw-form">
              <GuideBox title={t("Passo 3: come descrivere questo aiutante")} glyph="✦">
                <ol className="guide-steps">
                  <li>
                    <strong>{t("Nome e mestiere.")}</strong> {t("Scegli un nome che capisci («Redattore», «Ricercatore») e la cosa che sa fare meglio. L’«id» è una sigla corta senza spazi che serve a Charlie per chiamarlo: se lo lasci vuoto lo ricavo dal nome.")}</li>
                  <li>
                    <strong>{t("Modello e ragionamento (facoltativi).")}</strong> {t("Puoi lasciare «eredita»: l’aiutante userà lo stesso modello di Charlie e non devi scegliere niente. Scegli un modello diverso solo se ne hai uno più adatto per quel mestiere.")}</li>
                  <li>
                    <strong>{t("Skill.")}</strong> {t("Le skill sono piccole istruzioni riutilizzabili (per esempio «come preparare un preventivo»). Se non spunti niente, l’aiutante vede tutte le skill installate: va benissimo per iniziare. Le skill si creano come file")}<code>SKILL.md</code> {t("in")}{' '}<code>.charliecode/skills/nome/</code> {t("oppure da")}{' '}
                    <strong>{t("Impostazioni → Skill")}</strong>.
                  </li>
                  <li>
                    <strong>{t("Istruzioni (file .md).")}</strong> {t("È un semplice appunto di testo su come deve lavorare questo aiutante. Lo salvo in")}{' '}
                    <code>.charliecode/agents/&lt;id&gt;.md</code>{t(": puoi scriverlo qui o aprirlo e modificarlo con qualsiasi editor di testo (Blocco note, TextEdit…).")}</li>
                </ol>
                <p>
                  {t("A sinistra scegli la")}{' '}<strong>{t("faccia")}</strong> {t("dell’aiutante: è solo per rendere la squadra più facile da riconoscere mentre lavora. Puoi cambiarla quando vuoi.")}</p>
              </GuideBox>
              <div className="tw-row">
                <label className="tw-field">
                  <span>{t("Nome (come lo chiami tu)")}</span>
                  <input
                    className="tw-input"
                    value={editingAgent.name}
                    placeholder={t("es. Analista")}
                    maxLength={80}
                    onChange={(event) => patchAgent(editIndex, { name: event.target.value })}
                  />
                </label>
                <label className="tw-field">
                  <span>{t("Id per Charlie (facoltativo)")}</span>
                  <input
                    className="tw-input"
                    value={editingAgent.id}
                    placeholder={t("es. analista")}
                    maxLength={48}
                    onChange={(event) =>
                      patchAgent(editIndex, { id: slug(event.target.value) })
                    }
                  />
                  <small className="wizard-help-inline">
                    {t("Sigla corta senza spazi: serve a Charlie per chiamare l’aiutante. Vuoto = lo ricavo dal nome.")}</small>
                </label>
              </div>

              <div className="tw-field">
                <span>{t("Cosa fa")}</span>
                <div className="tw-roles">
                  {ROLES.map((role) => {
                    const info = ROLE_INFO[role]
                    return (
                      <button
                        key={role}
                        type="button"
                        className={`tw-role-option ${editingAgent.role === role ? 'active' : ''}`}
                        aria-pressed={editingAgent.role === role}
                        onClick={() => patchAgent(editIndex, { role })}
                      >
                        <strong>
                          {info.glyph} {info.label}
                        </strong>
                        <small>{info.hint}</small>
                      </button>
                    )
                  })}
                </div>
              </div>

              <div className="tw-row">
                <label className="tw-field tw-field-wide">
                  <span>{t("Modello (facoltativo — «eredita» usa quello di Charlie)")}</span>
                  <ModelPicker
                    options={memberModelOptions}
                    value={editingAgent.modelKey}
                    onChange={(key) => patchAgent(editIndex, { modelKey: key })}
                    title={editingAgent.modelKey || 'eredita'}
                  />
                </label>
                <label className="tw-field">
                  <span>{t("Quanto ragionare (facoltativo)")}</span>
                  <select
                    className="select tw-input"
                    value={editingAgent.effort}
                    onChange={(event) =>
                      patchAgent(editIndex, {
                        effort: event.target.value as EffortLevel | ''
                      })
                    }
                  >
                    <option value="">{t("eredita")}</option>
                    {(['none', 'low', 'high', 'max'] as EffortLevel[]).map((level) => (
                      <option key={level} value={level}>
                        {EFFORT_LABELS[level]}
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              <div className="tw-field">
                <span>{t("Skill")}</span>
                {skills.length === 0 ? (
                  <p className="muted small">
                    {t("Nessuna skill installata. Aggiungile da Impostazioni → Skill, oppure lascia vuoto per dare accesso a tutte quelle future.")}</p>
                ) : (
                  <>
                    <div className="tw-skill-chips">
                      {skills.map((skill) => {
                        const active = editingAgent.skills.includes(skill.id)
                        return (
                          <button
                            key={skill.id}
                            type="button"
                            className={`tw-skill-chip ${active ? 'active' : ''}`}
                            aria-pressed={active}
                            title={skill.description}
                            onClick={() => toggleSkill(editIndex, skill.id)}
                          >
                            {active ? '✓ ' : '+ '}
                            {skill.id}
                          </button>
                        )
                      })}
                    </div>
                    <p className="muted small">
                      {editingAgent.skills.length === 0
                        ? t("Nessuna scelta: l’agente vede tutte le skill installate.")
                        : t("L’agente vede e carica solo le skill selezionate.")}
                    </p>
                  </>
                )}
              </div>

              <label className="tw-field">
                <span>
                  {t("Istruzioni (un semplice file di testo .md)")}{' '}
                  <code className="tw-path">
                    .charliecode/agents/{slug(editingAgent.id || editingAgent.name) || t("agente")}.md
                  </code>
                </span>
                <p className="wizard-help">
                  {t("Scrivi qui come deve lavorare: cosa sa fare, come parla, cosa deve riportarti. Sono frasi normali, non codice. Il testo viene salvato nel file qui sopra: puoi aprirlo e modificarlo anche con il Blocco note o TextEdit.")}</p>
                <textarea
                  className="tw-textarea"
                  value={editingAgent.instructions}
                  rows={9}
                  spellCheck={false}
                  placeholder={t("# Ruolo\n\nCosa sa, come lavora, cosa deve riportare.\n\nEsempio:\n- Rispondi in italiano, in modo breve.\n- Prima di proporre una modifica, spiega perché.\n- Alla fine elenca i file che hai toccato.")}
                  onChange={(event) =>
                    patchAgent(editIndex, { instructions: event.target.value })
                  }
                />
              </label>
            </section>
          </div>
        ) : (
          <div className="tw-body tw-loading">
            <p className="muted small">{t("Questa squadra non esiste più.")}</p>
            <button
              className="ghost"
              onClick={() => {
                setEditingTeam(null)
                setView('library')
              }}
            >
              {t("Torna alle squadre")}</button>
          </div>
        )}

        <footer className="tw-foot">
          {view === 'edit' ? (
            <button
              className="ghost"
              onClick={() => setView('team')}
              disabled={saving}
              title={t("Torna alla squadra")}
            >
              {t("← Squadra")}</button>
          ) : view === 'team' ? (
            <div className="tw-foot-left">
              <button
                className="ghost"
                onClick={() => {
                  setEditingTeam(null)
                  setEditIndex(null)
                  setView('library')
                }}
                disabled={saving}
                title={t("Torna all’elenco delle squadre")}
              >
                {t("← Squadre")}</button>
              {editingTeam?.key && (
                <button
                  className="ghost danger-text"
                  onClick={() => {
                    if (!editingTeam) return
                    setConfirmDelete({
                      id: editingTeam.id,
                      name: editingTeam.name,
                      scope: editingTeam.scope
                    })
                  }}
                  disabled={saving}
                  title={t("Elimina questa squadra")}
                >
                  {t("Elimina squadra")}</button>
              )}
            </div>
          ) : (
            <span className="muted small tw-foot-hint">
              {t("Ogni squadra resta nel file del suo ambito. Puoi modificarla o eliminarla anche da Impostazioni → Progetto.")}</span>
          )}
          <div className="tw-foot-actions">
            {view === 'library' ? (
              <button className="ghost" onClick={onClose} disabled={saving}>
                {t("Chiudi")}</button>
            ) : (
              <>
                <button className="ghost" onClick={onClose} disabled={saving}>
                  {t("Annulla")}</button>
                <button
                  className="primary"
                  onClick={() => void save()}
                  disabled={saving || loading || !editingTeam}
                >
                  {saving ? t("Salvo…") : t("Salva squadra")}
                </button>
              </>
            )}
          </div>
        </footer>
      </div>
      {confirmDelete && (
        <ConfirmDialog
          title={t("Eliminare la squadra «{0}»?", [confirmDelete.name])}
          message={t("Gli agenti e i file .md usati solo da questa squadra vengono rimossi. L’operazione non si può annullare.")}
          onCancel={() => setConfirmDelete(null)}
          onConfirm={() => void removeTeam(confirmDelete)}
        />
      )}
    </div>
  )
}

function TeamGroup({
  title,
  hint,
  teams,
  empty,
  onEdit,
  onDelete
}: {
  title: string
  hint: string
  teams: TeamStatus[]
  empty: string
  onEdit: (team: TeamStatus) => void
  onDelete: (team: TeamStatus) => void
}): React.JSX.Element {
  return (
    <section className="tw-group">
      <div className="tw-group-head">
        <div>
          <h3>{title}</h3>
          <p className="muted small">{hint}</p>
        </div>
        <span className="tw-group-count">{teams.length}</span>
      </div>
      {teams.length === 0 ? (
        <p className="tw-group-empty muted small">{empty}</p>
      ) : (
        <div className="tw-team-grid">
          {teams.map((team) => (
            <article key={team.key} className={`tw-team-card ${team.enabled ? '' : 'off'}`}>
              <div className="tw-team-card-head">
                <div className="tw-team-avatars" aria-hidden="true">
                  {team.agents.slice(0, 4).map((agent, index) => (
                    <MascotAvatar
                      key={`${agent.id}-${index}`}
                      look={resolveLook(agent.mascot, index)}
                      size={36}
                    />
                  ))}
                  {team.agents.length === 0 && <span className="tw-team-empty-art">＋</span>}
                </div>
                <span className={`scope-badge ${team.scope}`}>{SCOPE_LABEL[team.scope]}</span>
              </div>
              <h4>{team.name}</h4>
              <p className="muted small">
                {team.agents.length === 0
                  ? t("Nessun agente")
                  : t("{0} agente{1} · {2}", [team.agents.length, team.agents.length === 1 ? '' : 'i', team.agents
                      .map((agent) => agent.name)
                      .join(' · ')])}
                {!team.enabled && t(" · spenta")}
              </p>
              <div className="tw-team-card-actions">
                <button className="primary small" onClick={() => onEdit(team)}>
                  {t("Modifica")}</button>
                <button
                  className="ghost small danger-text"
                  onClick={() => onDelete(team)}
                  title={t("Elimina questa squadra")}
                >
                  {t("Elimina")}</button>
              </div>
            </article>
          ))}
        </div>
      )}
    </section>
  )
}

function MascotRow<T extends string>({
  label,
  options,
  value,
  onChange
}: {
  label: string
  options: { value: T; label: string }[]
  value: T
  onChange: (value: T) => void
}): React.JSX.Element {
  return (
    <div className="tw-mascot-row">
      <span className="tw-mascot-label">{label}</span>
      <div className="tw-mascot-options">
        {options.map((option) => (
          <button
            key={option.value}
            type="button"
            className={`tw-mascot-option ${value === option.value ? 'active' : ''}`}
            aria-pressed={value === option.value}
            onClick={() => onChange(option.value)}
          >
            {option.label}
          </button>
        ))}
      </div>
    </div>
  )
}
