import { useCallback, useEffect, useMemo, useState } from 'react'
import type { ModelOption } from './ModelPicker'
import { ModelPicker } from './ModelPicker'
import { MascotAvatar, MascotDesk, MascotTeam, TEAM_LOOKS, resolveLook } from './Mascot'
import type {
  SkillInfo,
  SubagentRole,
  TeamMascot,
  TeamSavePayload
} from '../../../shared/ipc'
import type { EffortLevel } from '../../../engine/types'
import { cliModelKey } from '../../../shared/cli-key'

/**
 * The team wizard: build the agent team visually.
 *
 * Each member has a name, a behaviour (explore/analyse/build), its own model
 * (native or a CLI), the skills it may load, a markdown file with its
 * instructions and a mascot. Nothing is written until "Salva squadra": then
 * the `.charliecode/agents/<id>.md` files and `routing.yaml` are saved, and the
 * main agent can delegate to each member by id with `task`.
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

const ROLE_INFO: Record<SubagentRole, { label: string; hint: string; glyph: string }> = {
  explorer: {
    label: 'Esploratore',
    hint: 'Legge il codice e riferisce. Non modifica file né esegue comandi.',
    glyph: '⌕'
  },
  reviewer: {
    label: 'Analista / revisore',
    hint: 'Analizza, trova problemi e propone correzioni. Non modifica file.',
    glyph: '◎'
  },
  implementer: {
    label: 'Sviluppatore',
    hint: 'Modifica file, esegue comandi e verifica con test e build.',
    glyph: '✦'
  }
}

const ROLES: SubagentRole[] = ['explorer', 'reviewer', 'implementer']
const EFFORT_LABELS: Record<EffortLevel, string> = {
  none: 'nessuno',
  low: 'basso',
  high: 'alto',
  max: 'massimo'
}

const SKIN_OPTIONS: { value: NonNullable<TeamMascot['skin']>; label: string }[] = [
  { value: 'skin', label: 'Chiara' },
  { value: 'skin2', label: 'Ambrata' },
  { value: 'skin3', label: 'Calda' },
  { value: 'skin4', label: 'Scura' },
  { value: 'skin5', label: 'Lunare' }
]
const HAIR_OPTIONS: { value: NonNullable<TeamMascot['hair']>; label: string }[] = [
  { value: 'hair', label: 'Castano' },
  { value: 'hair2', label: 'Nero' },
  { value: 'hair3', label: 'Rame' }
]
const SHIRT_OPTIONS: { value: NonNullable<TeamMascot['shirt']>; label: string }[] = [
  { value: 'shirt', label: 'Blu' },
  { value: 'shirt2', label: 'Menta' },
  { value: 'shirt3', label: 'Sole' },
  { value: 'shirt4', label: 'Viola' }
]
const HAIR_STYLE_OPTIONS: { value: NonNullable<TeamMascot['hairStyle']>; label: string }[] = [
  { value: 'short', label: 'Corto' },
  { value: 'buzz', label: 'Rasato' },
  { value: 'curly', label: 'Riccio' },
  { value: 'bun', label: 'Chignon' },
  { value: 'straight', label: 'Liscio' }
]
const ACCESSORY_OPTIONS: { value: NonNullable<TeamMascot['accessory']>; label: string }[] = [
  { value: 'none', label: 'Nessuno' },
  { value: 'bindi', label: 'Bindi' },
  { value: 'turban', label: 'Turbante' },
  { value: 'conical', label: 'Cappello' },
  { value: 'wrap', label: 'Fascia' }
]
const SPECIES_OPTIONS: { value: NonNullable<TeamMascot['species']>; label: string }[] = [
  { value: 'human', label: 'Umano' },
  { value: 'alien', label: 'Collega' }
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
    label: 'Analista',
    tagline: 'Legge, capisce e riporta',
    role: 'reviewer',
    lookIndex: 2,
    instructions: [
      '# Analista',
      '',
      'Analizzi il codice e i requisiti e riporti solo fatti verificati.',
      '- Parti dai file indicati e da chi li usa; cita sempre `file:riga`.',
      '- Elenca problemi concreti, ordinati per impatto, con la correzione proposta.',
      '- Non modificare file: il tuo risultato è un’analisi chiara.',
      '- Se qualcosa non è chiaro, dichiara cosa manca invece di indovinare.'
    ].join('\n')
  },
  {
    id: 'sviluppatore',
    label: 'Sviluppatore',
    tagline: 'Implementa e verifica',
    role: 'implementer',
    lookIndex: 0,
    instructions: [
      '# Sviluppatore',
      '',
      'Implementi la modifica richiesta nel progetto, con cambi minimi e coerenti.',
      '- Leggi il file prima di modificarlo e segui lo stile esistente.',
      '- Tieni il perimetro sui file dichiarati: non toccare altro senza motivo.',
      '- Esegui il controllo più piccolo che copre la modifica (typecheck, test mirati o build).',
      '- Chiudi con un riassunto breve: cosa hai cambiato, come l’hai verificato.'
    ].join('\n')
  },
  {
    id: 'revisore',
    label: 'Revisore',
    tagline: 'Cerca bug e rischi',
    role: 'reviewer',
    lookIndex: 3,
    instructions: [
      '# Revisore',
      '',
      'Fai review del codice indicato come farebbe un collega senior.',
      '- Cerca bug, casi limite, regressioni e rischi di sicurezza.',
      '- Ogni rilievo deve avere `file:riga`, perché è un problema e come si corregge.',
      '- Distingui ciò che è certo da ciò che è un’ipotesi.',
      '- Non modificare file.'
    ].join('\n')
  },
  {
    id: 'esploratore',
    label: 'Esploratore',
    tagline: 'Mappa il progetto',
    role: 'explorer',
    lookIndex: 4,
    instructions: [
      '# Esploratore',
      '',
      'Esplori il progetto e costruisci una mappa utile per chi lavora dopo di te.',
      '- Usa `find` e `outline` per orientarti, poi `read` sui file rilevanti.',
      '- Rispondi con percorsi, simboli e flusso del codice, non con impressioni.',
      '- Non modificare file né eseguire comandi che cambiano lo stato.'
    ].join('\n')
  },
  {
    id: 'tester',
    label: 'Tester',
    tagline: 'Scrive ed esegue i test',
    role: 'implementer',
    lookIndex: 1,
    instructions: [
      '# Tester',
      '',
      'Scrivi ed esegui test per verificare la modifica richiesta.',
      '- Prima capisci il comportamento atteso, poi scrivi test mirati e leggibili.',
      '- Esegui solo i test pertinenti e riporta l’esito reale, senza nascondere fallimenti.',
      '- Se un test fallisce, spiega la causa: non indebolire l’asserzione per farlo passare.'
    ].join('\n')
  }
]

function slug(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48)
}

function uniqueId(base: string, list: Draft[]): string {
  const root = slug(base) || 'agente'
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

export function TeamWizard({ onClose }: { onClose: () => void }): React.JSX.Element {
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [agents, setAgents] = useState<Draft[]>([])
  const [leadModel, setLeadModel] = useState('')
  const [workspace, setWorkspace] = useState<string | undefined>()
  const [modelOptions, setModelOptions] = useState<ModelOption[]>([])
  const [memberModelOptions, setMemberModelOptions] = useState<ModelOption[]>([])
  const [skills, setSkills] = useState<SkillInfo[]>([])
  const [step, setStep] = useState<'team' | 'edit'>('team')
  const [editIndex, setEditIndex] = useState<number | null>(null)
  const [enabled, setEnabled] = useState(true)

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
            label: 'Eredita (worker o predefinito)',
            group: 'Predefinito'
          }
        ]
        for (const model of modelsResponse.models) {
          if (model.providerId === 'cli') {
            memberOptions.push({
              key: model.key,
              label: `${model.label} · predefinito`,
              group: 'CLI esterne'
            })
            for (const cliModel of model.cliModels ?? []) {
              memberOptions.push({
                key: cliModelKey(model.id, cliModel),
                label: `${model.label} · ${cliModel}`,
                group: 'CLI esterne'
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

        setModelOptions(leadOptions)
        setMemberModelOptions(memberOptions)
        setSkills(skillList)
        setLeadModel(info.defaultModel ?? '')
        setWorkspace(info.workspacePath ?? routing.source?.replace(/\/\.charliecode\/routing\.yaml$/, ''))
        setAgents(routing.agents.map(draftFromStatus))
        setEnabled(routing.enabled || routing.agents.length > 0)
        setLoading(false)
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
  }, [])

  const editing = useMemo(
    () => (step === 'edit' && editIndex !== null ? agents[editIndex] : undefined),
    [agents, editIndex, step]
  )

  const patchAgent = useCallback(
    (index: number, patch: Partial<Draft>): void => {
      setAgents((list) => list.map((agent, i) => (i === index ? { ...agent, ...patch } : agent)))
    },
    []
  )

  const openAgent = (index: number): void => {
    setEditIndex(index)
    setStep('edit')
  }

  const addPreset = (preset: Preset): void => {
    const id = uniqueId(preset.id, agents)
    const duplicateNames = agents.filter((agent) => agent.name.startsWith(preset.label)).length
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
    setAgents((list) => {
      const next = [...list, draft]
      setEditIndex(next.length - 1)
      return next
    })
    setStep('edit')
  }

  const removeAgent = (index: number): void => {
    setAgents((list) => list.filter((_, i) => i !== index))
  }

  const toggleSkill = (index: number, skillId: string): void => {
    const agent = agents[index]
    if (!agent) return
    const has = agent.skills.includes(skillId)
    patchAgent(index, {
      skills: has ? agent.skills.filter((id) => id !== skillId) : [...agent.skills, skillId]
    })
  }

  const save = async (): Promise<void> => {
    const invalid = agents.findIndex((agent) => !agent.name.trim())
    if (invalid >= 0) {
      setError(`L’agente ${invalid + 1} non ha un nome.`)
      setEditIndex(invalid)
      setStep('edit')
      return
    }
    setSaving(true)
    setError(null)
    try {
      const payload: TeamSavePayload = {
        enabled: enabled && agents.length > 0,
        agents: agents.map((agent) => ({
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
      await window.charliecode.saveTeam(payload)
      onClose()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setSaving(false)
    }
  }

  const targetLabel = workspace
    ? '.charliecode/routing.yaml del progetto'
    : '.charliecode/routing.yaml globale'

  return (
    <div className="overlay tw-overlay" onClick={onClose}>
      <div
        className="tw"
        role="dialog"
        aria-modal="true"
        aria-label="Costruisci la squadra di agenti"
        onClick={(event) => event.stopPropagation()}
      >
        <header className="tw-head">
          <div className="tw-head-title">
            <span className="tw-badge" aria-hidden="true">
              ✦
            </span>
            <div>
              <h2>Costruisci la squadra</h2>
              <p className="muted small">
                Ogni agente ha il suo modello, le sue skill, il suo file di istruzioni e il suo
                aspetto. Il caposquadra delega con <code>task</code>.
              </p>
            </div>
          </div>
          <button className="ghost small" onClick={onClose} aria-label="Chiudi" title="Chiudi">
            ✕
          </button>
        </header>

        <ol className="tw-steps">
          <li className={step === 'team' ? 'active' : 'done'}>
            <span>1</span> La squadra
          </li>
          <li className={step === 'edit' ? 'active' : ''}>
            <span>2</span> {editing ? editing.name || 'Agente' : 'Agente'}
          </li>
          <li>
            <span>3</span> Salva e lavora
          </li>
        </ol>

        {error && <div className="message-error tw-error">{error}</div>}

        {loading ? (
          <div className="tw-body tw-loading">
            <MascotDesk width={118} mood="thinking" />
            <span className="muted small">Preparo la squadra…</span>
          </div>
        ) : step === 'team' ? (
          <div className="tw-body tw-team">
            <section className="tw-hero">
              <div className="tw-hero-art">
                {agents.length > 0 ? (
                  <MascotTeam
                    width={460}
                    members={agents.map((agent, index) => ({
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
                <span className="tw-eyebrow">Caposquadra</span>
                <h3>Charlie</h3>
                <p className="muted small">
                  È l’agente con cui parli. Scegli il modello che usa lui; i membri possono usarne
                  altri.
                </p>
                <label className="tw-field">
                  <span>Modello di Charlie (predefinito per le nuove chat)</span>
                  <ModelPicker
                    options={modelOptions}
                    value={leadModel}
                    onChange={setLeadModel}
                    disabled={modelOptions.length === 0}
                    title={modelOptions.find((option) => option.key === leadModel)?.label ?? ''}
                  />
                </label>
                <p className="tw-lead-note muted small">
                  Per questa chat puoi sempre cambiarlo dalla barra in alto.
                </p>
              </div>
            </section>

            <section className="tw-roster">
              <div className="tw-roster-head">
                <div>
                  <h3>Membri della squadra</h3>
                  <p className="muted small">
                    {agents.length === 0
                      ? 'Nessun agente: aggiungi il primo da un’idea qui sotto.'
                      : `${agents.length} agent${agents.length === 1 ? 'e' : 'i'} · clicca una scheda per modificarla.`}
                  </p>
                </div>
                <label className="tw-enable">
                  <input
                    type="checkbox"
                    checked={enabled && agents.length > 0}
                    disabled={agents.length === 0}
                    onChange={(event) => setEnabled(event.target.checked)}
                  />
                  <span>Squadra attiva</span>
                </label>
              </div>

              {agents.length > 0 && (
                <div className="tw-grid">
                  {agents.map((agent, index) => {
                    const info = ROLE_INFO[agent.role]
                    const modelLabel =
                      agent.modelKey ||
                      (memberModelOptions.find((option) => option.key === '')?.label ?? 'Eredita')
                    return (
                      <div key={`${agent.id}-${index}`} className="tw-card">
                        <button
                          type="button"
                          className="tw-card-main"
                          onClick={() => openAgent(index)}
                          title="Modifica questo agente"
                        >
                          <MascotAvatar
                            look={resolveLook(agent.mascot, index)}
                            size={64}
                            className="tw-card-avatar"
                          />
                          <span className="tw-card-body">
                            <span className="tw-card-name">{agent.name || 'Senza nome'}</span>
                            <span className={`tw-role ${agent.role}`}>
                              {info.glyph} {info.label}
                            </span>
                            <span className="tw-card-model">{modelLabel}</span>
                            <span className="tw-card-meta muted">
                              {agent.skills.length > 0
                                ? `${agent.skills.length} skill`
                                : 'tutte le skill'}
                              {agent.instructions.trim() ? ' · .md' : ''}
                            </span>
                          </span>
                        </button>
                        <button
                          type="button"
                          className="tw-card-remove"
                          onClick={() => removeAgent(index)}
                          title={`Togli ${agent.name || 'agente'}`}
                          aria-label={`Togli ${agent.name || 'agente'}`}
                        >
                          ✕
                        </button>
                      </div>
                    )
                  })}
                </div>
              )}

              <div className="tw-presets">
                <span className="tw-eyebrow">Parti da un’idea</span>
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
          </div>
        ) : editing && editIndex !== null ? (
          <div className="tw-body tw-edit">
            <aside className="tw-edit-aside">
              <div className="tw-preview">
                <MascotAvatar
                  look={resolveLook(editing.mascot, editIndex)}
                  size={128}
                  className="tw-preview-avatar"
                />
                <span className="tw-preview-name">{editing.name || 'Nuovo agente'}</span>
                <span className={`tw-role ${editing.role}`}>{ROLE_INFO[editing.role].label}</span>
              </div>

              <div className="tw-mascot">
                <span className="tw-eyebrow">Mascotte</span>
                <MascotRow
                  label="Specie"
                  options={SPECIES_OPTIONS}
                  value={editing.mascot.species ?? 'human'}
                  onChange={(value) =>
                    patchAgent(editIndex, { mascot: { ...editing.mascot, species: value } })
                  }
                />
                <MascotRow
                  label="Carnagione"
                  options={SKIN_OPTIONS}
                  value={editing.mascot.skin ?? resolveLook(editing.mascot, editIndex).skin}
                  onChange={(value) =>
                    patchAgent(editIndex, { mascot: { ...editing.mascot, skin: value } })
                  }
                />
                <MascotRow
                  label="Capelli"
                  options={HAIR_STYLE_OPTIONS}
                  value={
                    editing.mascot.hairStyle ?? resolveLook(editing.mascot, editIndex).hairStyle
                  }
                  onChange={(value) =>
                    patchAgent(editIndex, { mascot: { ...editing.mascot, hairStyle: value } })
                  }
                />
                <MascotRow
                  label="Colore"
                  options={HAIR_OPTIONS}
                  value={editing.mascot.hair ?? resolveLook(editing.mascot, editIndex).hair}
                  onChange={(value) =>
                    patchAgent(editIndex, { mascot: { ...editing.mascot, hair: value } })
                  }
                />
                <MascotRow
                  label="Accessorio"
                  options={ACCESSORY_OPTIONS}
                  value={editing.mascot.accessory ?? resolveLook(editing.mascot, editIndex).accessory}
                  onChange={(value) =>
                    patchAgent(editIndex, { mascot: { ...editing.mascot, accessory: value } })
                  }
                />
                <MascotRow
                  label="Maglia"
                  options={SHIRT_OPTIONS}
                  value={editing.mascot.shirt ?? resolveLook(editing.mascot, editIndex).shirt}
                  onChange={(value) =>
                    patchAgent(editIndex, { mascot: { ...editing.mascot, shirt: value } })
                  }
                />
              </div>
            </aside>

            <section className="tw-form">
              <div className="tw-row">
                <label className="tw-field">
                  <span>Nome</span>
                  <input
                    className="tw-input"
                    value={editing.name}
                    placeholder="es. Analista"
                    maxLength={80}
                    onChange={(event) => patchAgent(editIndex, { name: event.target.value })}
                  />
                </label>
                <label className="tw-field">
                  <span>Id per il modello</span>
                  <input
                    className="tw-input"
                    value={editing.id}
                    placeholder="es. analista"
                    maxLength={48}
                    onChange={(event) =>
                      patchAgent(editIndex, { id: slug(event.target.value) })
                    }
                  />
                </label>
              </div>

              <div className="tw-field">
                <span>Cosa fa</span>
                <div className="tw-roles">
                  {ROLES.map((role) => {
                    const info = ROLE_INFO[role]
                    return (
                      <button
                        key={role}
                        type="button"
                        className={`tw-role-option ${editing.role === role ? 'active' : ''}`}
                        aria-pressed={editing.role === role}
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
                  <span>Modello</span>
                  <ModelPicker
                    options={memberModelOptions}
                    value={editing.modelKey}
                    onChange={(key) => patchAgent(editIndex, { modelKey: key })}
                    title={editing.modelKey || 'eredita'}
                  />
                </label>
                <label className="tw-field">
                  <span>Ragionamento</span>
                  <select
                    className="select tw-input"
                    value={editing.effort}
                    onChange={(event) =>
                      patchAgent(editIndex, { effort: event.target.value as EffortLevel | '' })
                    }
                  >
                    <option value="">eredita</option>
                    {(['none', 'low', 'high', 'max'] as EffortLevel[]).map((level) => (
                      <option key={level} value={level}>
                        {EFFORT_LABELS[level]}
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              <div className="tw-field">
                <span>Skill</span>
                {skills.length === 0 ? (
                  <p className="muted small">
                    Nessuna skill installata. Aggiungile da Impostazioni → Skill, oppure lascia
                    vuoto per dare accesso a tutte quelle future.
                  </p>
                ) : (
                  <>
                    <div className="tw-skill-chips">
                      {skills.map((skill) => {
                        const active = editing.skills.includes(skill.id)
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
                      {editing.skills.length === 0
                        ? 'Nessuna scelta: l’agente vede tutte le skill installate.'
                        : 'L’agente vede e carica solo le skill selezionate.'}
                    </p>
                  </>
                )}
              </div>

              <label className="tw-field">
                <span>
                  Istruzioni (file markdown){' '}
                  <code className="tw-path">
                    .charliecode/agents/{slug(editing.id || editing.name) || 'agente'}.md
                  </code>
                </span>
                <textarea
                  className="tw-textarea"
                  value={editing.instructions}
                  rows={9}
                  spellCheck={false}
                  placeholder={'# Ruolo\n\nCosa sa, come lavora, cosa deve riportare.'}
                  onChange={(event) =>
                    patchAgent(editIndex, { instructions: event.target.value })
                  }
                />
              </label>
            </section>
          </div>
        ) : (
          <div className="tw-body tw-loading">
            <p className="muted small">Questo agente non esiste più.</p>
            <button className="ghost" onClick={() => setStep('team')}>
              Torna alla squadra
            </button>
          </div>
        )}

        <footer className="tw-foot">
          {step === 'edit' ? (
            <button
              className="ghost"
              onClick={() => setStep('team')}
              disabled={saving}
              title="Torna all’elenco della squadra"
            >
              ← Squadra
            </button>
          ) : (
            <span className="muted small tw-foot-hint">
              Verrà scritto in <code>{targetLabel}</code>
              {agents.length === 0 ? ' · senza membri la squadra resta spenta' : ''}.
            </span>
          )}
          <div className="tw-foot-actions">
            <button className="ghost" onClick={onClose} disabled={saving}>
              Annulla
            </button>
            <button className="primary" onClick={() => void save()} disabled={saving || loading}>
              {saving ? 'Salvo…' : 'Salva squadra'}
            </button>
          </div>
        </footer>
      </div>
    </div>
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
