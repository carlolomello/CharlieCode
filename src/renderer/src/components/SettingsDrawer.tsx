import { useCallback, useEffect, useRef, useState } from 'react'
import type {
  AppInfo,
  PluginStatus,
  ProviderStatus,
  RoutingStatus,
  SkillInfo
} from '../../../shared/ipc'
import { ConfirmDialog } from './ConfirmDialog'
import { Markdown } from './Markdown'
import { GuideBox } from './GuideBox'
import type { SetupPath } from './SetupWizard'

/**
 * The settings drawer: connections, project, extensions and security in one
 * panel, one section at a time.
 *
 * It owns its data because nothing outside needs it: plugins, skills, the
 * auto-approve lists and the routing file are read here and written here. The
 * only things that travel are the provider list (the picker and the wizard use
 * it too) and a change signal, so the catalog is re-read after a key is saved.
 */

/**
 * Settings are four groups, not six equal tabs: connection, project,
 * extensions, security. A grouped navigation says what each section is for,
 * and the pane shows one section at a time.
 */
type DrawerSection = 'models' | 'plugins' | 'project' | 'skills' | 'permissions' | 'instructions'

interface DrawerGroup {
  label: string
  sections: { id: DrawerSection; label: string; hint: string; glyph: string }[]
}

const DRAWER_GROUPS: DrawerGroup[] = [
  {
    label: 'Connessioni',
    sections: [
      {
        id: 'models',
        label: 'Modelli e chiavi',
        hint: 'Provider, chiavi, catalogo e endpoint raggiungibili.',
        glyph: '◈'
      }
    ]
  },
  {
    label: 'Progetto',
    sections: [
      {
        id: 'project',
        label: 'Progetto',
        hint: 'Cartella aperta, memoria e routing dei subagenti.',
        glyph: '▤'
      },
      {
        id: 'instructions',
        label: 'Istruzioni',
        hint: 'AGENTS.md, CHARLIECODE.md e regole globali.',
        glyph: '✎'
      }
    ]
  },
  {
    label: 'Estensioni',
    sections: [
      {
        id: 'plugins',
        label: 'Plugin',
        hint: 'Memoria, consigliere di setup e lettura del web.',
        glyph: '❖'
      },
      {
        id: 'skills',
        label: 'Skill',
        hint: 'Procedure riutilizzabili, globali o del progetto.',
        glyph: '✦'
      }
    ]
  },
  {
    label: 'Sicurezza',
    sections: [
      {
        id: 'permissions',
        label: 'Permessi',
        hint: 'Cosa può fare l’agente senza chiedere.',
        glyph: '⛨'
      }
    ]
  }
]

const DRAWER_SECTIONS = DRAWER_GROUPS.flatMap((group) => group.sections)

export type UpdateCheck = 'idle' | 'checking' | 'current' | 'unknown'

export interface SettingsDrawerProps {
  onClose: () => void
  info: AppInfo | null
  workspace?: string
  providers: ProviderStatus[]
  /** The provider list changed: the shell keeps its own copy for the picker. */
  onProviders: (providers: ProviderStatus[]) => void
  /** Keys and endpoints changed the catalog: re-read the models. */
  onCatalogChanged: () => void
  onOpenWizard: (path?: SetupPath) => void
  onOpenProjectWizard: (workspace: string) => void
  /** Opens the visual team builder (agents, models, skills, mascot). */
  onOpenTeamWizard: () => void
  /** Opens the team builder directly on an existing team. */
  onEditTeam: (teamKey: string) => void
  onCheckUpdates: () => void
  updateCheck: UpdateCheck
  onError: (message: string) => void
}

export function SettingsDrawer({
  onClose,
  info,
  workspace,
  providers,
  onProviders,
  onCatalogChanged,
  onOpenWizard,
  onOpenProjectWizard,
  onOpenTeamWizard,
  onEditTeam,
  onCheckUpdates,
  updateCheck,
  onError
}: SettingsDrawerProps): React.JSX.Element {
  const [tab, setTab] = useState<DrawerSection>('models')
  const [keyDrafts, setKeyDrafts] = useState<Record<string, string>>({})
  const [newProvider, setNewProvider] = useState({ id: '', label: '', baseUrl: '' })
  const [plugins, setPlugins] = useState<PluginStatus[]>([])
  const [skills, setSkills] = useState<SkillInfo[]>([])
  const [skillUrl, setSkillUrl] = useState('')
  const [skillTarget, setSkillTarget] = useState<'global' | 'project'>('global')
  const [skillBusy, setSkillBusy] = useState(false)
  const [skillError, setSkillError] = useState<string | null>(null)
  const [pluginName, setPluginName] = useState('')
  const [pluginDescription, setPluginDescription] = useState('')
  const [pluginUrl, setPluginUrl] = useState('')
  const [pluginTarget, setPluginTarget] = useState<'global' | 'project'>('global')
  const [pluginBusy, setPluginBusy] = useState(false)
  const [pluginError, setPluginError] = useState<string | null>(null)
  const [setupReport, setSetupReport] = useState<string | null>(null)
  const [setupBusy, setSetupBusy] = useState(false)
  const [autoApprove, setAutoApprove] = useState<{ tools: string[]; commands: string[] } | null>(
    null
  )
  const [newToolDraft, setNewToolDraft] = useState('')
  const [newCommandDraft, setNewCommandDraft] = useState('')
  const [routing, setRouting] = useState<RoutingStatus | null>(null)
  const [confirmTeam, setConfirmTeam] = useState<{
    scope: 'global' | 'project'
    id: string
    name: string
  } | null>(null)
  const drawerRef = useRef<HTMLDivElement>(null)

  const activeSection = DRAWER_SECTIONS.find((section) => section.id === tab) ?? DRAWER_SECTIONS[0]!

  const refreshPlugins = useCallback(async (): Promise<void> => {
    try {
      setPlugins(await window.charliecode.plugins())
    } catch {
      setPlugins([])
    }
  }, [])

  const refreshSkills = useCallback(async (): Promise<void> => {
    try {
      setSkills(await window.charliecode.skills())
    } catch {
      setSkills([])
    }
  }, [])

  const refreshAutoApprove = useCallback(async (): Promise<void> => {
    try {
      setAutoApprove(await window.charliecode.autoApprove())
    } catch {
      setAutoApprove(null)
    }
  }, [])

  const refreshRouting = useCallback(async (): Promise<void> => {
    try {
      setRouting(await window.charliecode.routing())
    } catch {
      setRouting(null)
    }
  }, [])

  const removeTeam = useCallback(
    async (team: { scope: 'global' | 'project'; id: string; name: string }): Promise<void> => {
      setConfirmTeam(null)
      try {
        setRouting(
          await window.charliecode.deleteTeam({ scope: team.scope, id: team.id })
        )
      } catch (error) {
        onError(error instanceof Error ? error.message : String(error))
      }
    },
    [onError]
  )

  // The routing file is edited outside the app: re-read it every time the
  // drawer opens, and load the rest with it. The drawer is mounted only while
  // it is open, so this doubles as the "just opened" hook.
  useEffect(() => {
    void refreshPlugins()
    void refreshSkills()
    void refreshAutoApprove()
    void refreshRouting()
  }, [refreshPlugins, refreshSkills, refreshAutoApprove, refreshRouting])

  const saveKey = useCallback(
    async (providerId: string): Promise<void> => {
      const value = keyDrafts[providerId] ?? ''
      onProviders(await window.charliecode.setProviderKey(providerId, value))
      setKeyDrafts((previous) => ({ ...previous, [providerId]: '' }))
      onCatalogChanged()
    },
    [keyDrafts, onCatalogChanged, onProviders]
  )

  const toggleProvider = useCallback(
    async (providerId: string, enabled: boolean): Promise<void> => {
      onProviders(await window.charliecode.toggleProvider(providerId, enabled))
      onCatalogChanged()
    },
    [onCatalogChanged, onProviders]
  )

  const toggleShowAllModels = useCallback(
    async (providerId: string, showAll: boolean): Promise<void> => {
      onProviders(await window.charliecode.setProviderShowAllModels(providerId, showAll))
      onCatalogChanged()
    },
    [onCatalogChanged, onProviders]
  )

  const addProvider = useCallback(async (): Promise<void> => {
    const { id, label, baseUrl } = newProvider
    if (!id.trim() || !baseUrl.trim()) return
    onProviders(
      await window.charliecode.addProvider({
        id: id.trim(),
        label: label.trim() || id.trim(),
        baseUrl: baseUrl.trim(),
        kind: 'direct'
      })
    )
    setNewProvider({ id: '', label: '', baseUrl: '' })
    onCatalogChanged()
  }, [newProvider, onCatalogChanged, onProviders])

  const togglePlugin = useCallback(async (id: string, enabled: boolean): Promise<void> => {
    setPlugins(await window.charliecode.setPluginEnabled(id, enabled))
  }, [])

  const installPlugin = useCallback(async (): Promise<void> => {
    const url = pluginUrl.trim()
    if (!url) return
    setPluginBusy(true)
    setPluginError(null)
    try {
      setPlugins(await window.charliecode.installPlugin({ url, target: pluginTarget }))
      setPluginUrl('')
    } catch (error) {
      setPluginError(error instanceof Error ? error.message : String(error))
    } finally {
      setPluginBusy(false)
    }
  }, [pluginTarget, pluginUrl])

  const createPlugin = useCallback(async (): Promise<void> => {
    const name = pluginName.trim()
    if (!name) return
    setPluginBusy(true)
    setPluginError(null)
    try {
      setPlugins(
        await window.charliecode.createPlugin({
          name,
          ...(pluginDescription.trim() ? { description: pluginDescription.trim() } : {}),
          target: pluginTarget
        })
      )
      setPluginName('')
      setPluginDescription('')
    } catch (error) {
      setPluginError(error instanceof Error ? error.message : String(error))
    } finally {
      setPluginBusy(false)
    }
  }, [pluginDescription, pluginName, pluginTarget])

  const uninstallPlugin = useCallback(async (plugin: PluginStatus): Promise<void> => {
    if (!plugin.dir || plugin.source === 'builtin') return
    if (!window.confirm(`Rimuovere il plugin «${plugin.name}»? La cartella viene cancellata.`)) return
    setPluginError(null)
    try {
      setPlugins(
        await window.charliecode.removePlugin({ dir: plugin.dir, source: plugin.source })
      )
    } catch (error) {
      setPluginError(error instanceof Error ? error.message : String(error))
    }
  }, [])

  const runSetupAdvisor = useCallback(async (): Promise<void> => {
    setSetupBusy(true)
    try {
      setSetupReport(await window.charliecode.suggestSetup())
    } catch (error) {
      setSetupReport(error instanceof Error ? error.message : String(error))
    } finally {
      setSetupBusy(false)
    }
  }, [])

  const installSkill = useCallback(async (): Promise<void> => {
    const url = skillUrl.trim()
    if (!url) return
    setSkillBusy(true)
    setSkillError(null)
    try {
      setSkills(await window.charliecode.installSkill({ url, target: skillTarget }))
      setSkillUrl('')
    } catch (error) {
      setSkillError(error instanceof Error ? error.message : String(error))
    } finally {
      setSkillBusy(false)
    }
  }, [skillTarget, skillUrl])

  const uninstallSkill = useCallback(async (skill: SkillInfo): Promise<void> => {
    if (!window.confirm(`Rimuovere la skill "${skill.name}"?`)) return
    try {
      setSkills(await window.charliecode.removeSkill({ dir: skill.dir, source: skill.source }))
    } catch (error) {
      setSkillError(error instanceof Error ? error.message : String(error))
    }
  }, [])

  const addAutoApprove = useCallback(async (tool?: string, command?: boolean): Promise<void> => {
    const entry = (tool ?? '').trim()
    if (!entry) return
    const next = await window.charliecode.setAutoApprove({
      tool: command ? undefined : entry,
      command: command ? entry : undefined
    })
    setAutoApprove(next)
  }, [])

  const removeAutoApprove = useCallback(
    async (entry: string, command?: boolean): Promise<void> => {
      const next = await window.charliecode.setAutoApprove({
        tool: command ? undefined : entry,
        command: command ? entry : undefined,
        remove: true
      })
      setAutoApprove(next)
    },
    []
  )

  return (
    <div className="overlay" onClick={onClose}>
      <div className="drawer drawer-wide" ref={drawerRef} onClick={(event) => event.stopPropagation()}>
        <div className="drawer-head">
          <div>
            <h2>Impostazioni</h2>
            <p className="drawer-sub">
              Connessioni, comportamento, estensioni e sicurezza in un posto solo.
            </p>
          </div>
          <button
            className="ghost icon"
            onClick={onClose}
            title="Chiudi le impostazioni"
            aria-label="Chiudi le impostazioni"
          >
            ✕
          </button>
        </div>

        <div className="drawer-body">
          <nav className="settings-nav" role="tablist" aria-label="Sezioni delle impostazioni">
            {DRAWER_GROUPS.map((group) => (
              <div key={group.label} className="settings-group">
                <div className="settings-group-label" aria-hidden="true">
                  {group.label}
                </div>
                {group.sections.map((section) => (
                  <button
                    key={section.id}
                    role="tab"
                    aria-selected={tab === section.id}
                    className={`settings-nav-item ${tab === section.id ? 'active' : ''}`}
                    onClick={() => {
                      setTab(section.id)
                      drawerRef.current?.scrollTo({ top: 0 })
                    }}
                  >
                    <span className="settings-nav-glyph" aria-hidden="true">
                      {section.glyph}
                    </span>
                    <span className="settings-nav-text">
                      <span className="settings-nav-label">{section.label}</span>
                      <span className="settings-nav-hint">{section.hint}</span>
                    </span>
                  </button>
                ))}
              </div>
            ))}
          </nav>

          <div className="settings-pane">
            <p className="settings-pane-hint">{activeSection.hint}</p>

            {tab === 'models' && (
              <>
                <h3 id="set-models">Modelli e chiavi</h3>
                <GuideBox title="In parole semplici: provider, chiave, modello" glyph="✧">
                  <p>
                    Un <strong>provider</strong> è il servizio che ti dà il «cervello» di Charlie
                    (per esempio OpenRouter o FreeLLMAPI). La <strong>chiave</strong> (o API key) è
                    la password che ti identifica presso quel servizio: sembra una riga lunga di
                    lettere e numeri, non è codice e non va condivisa. Il <strong>modello</strong>{' '}
                    è il tipo di cervello che scegli nella barra in alto della chat.
                  </p>
                  <p>
                    Se è la tua prima volta, non serve compilare questi riquadri a mano: premi il
                    pulsante qui sotto e ti spiego passo passo come collegare un modello gratuito.
                    Le chiavi restano solo sul tuo computer e vengono usate solo verso il provider
                    a cui appartengono.
                  </p>
                  <div className="guide-actions">
                    <button
                      type="button"
                      className="primary"
                      onClick={() => onOpenWizard()}
                    >
                      ✦ Procedura guidata: collega un modello
                    </button>
                  </div>
                </GuideBox>
                <p className="wizard-help-inline">
                  Le chiavi sono salvate in{' '}
                  <code>{info?.credentialsPath ?? '~/.charliecode/credentials.json'}</code> con
                  permessi 600. In chat puoi anche chiedere «configura CharlieCode per …»: l’agente
                  propone la modifica e ti mostra il diff prima di applicarla, ma le chiavi le
                  imposti sempre e solo tu qui.
                </p>

                <div className="provider-list">
                  {providers.map((provider) => (
                    <div key={provider.id} className="provider">
                      <div className="provider-head">
                        <label className="provider-toggle">
                          <input
                            type="checkbox"
                            checked={provider.enabled}
                            onChange={(event) =>
                              void toggleProvider(provider.id, event.target.checked)
                            }
                          />
                          <span className="provider-label">{provider.label}</span>
                          {provider.free && <span className="provider-badge">gratis</span>}
                        </label>
                        <span className={`key-state ${provider.hasKey ? 'ok' : 'warn'}`}>
                          {provider.hasKey ? `key ${provider.keyHint}` : 'nessuna key'}
                        </span>
                      </div>
                      <div className="provider-url">
                        {provider.baseUrl}
                        {provider.docs && (
                          <button
                            className="link-button"
                            onClick={() => void window.charliecode.openExternal(provider.docs as string)}
                          >
                            come ottenere la key
                          </button>
                        )}
                      </div>
                      {provider.kind === 'router' && (
                        <label className="provider-toggle small-toggle">
                          <input
                            type="checkbox"
                            checked={provider.showAllModels}
                            onChange={(event) =>
                              void toggleShowAllModels(provider.id, event.target.checked)
                            }
                          />
                          <span>mostra tutti i modelli del router (di default ne basta uno)</span>
                        </label>
                      )}
                      <div className="provider-key">
                        <input
                          type="password"
                          placeholder={provider.hasKey ? 'sostituisci la key…' : 'incolla la API key…'}
                          value={keyDrafts[provider.id] ?? ''}
                          onChange={(event) =>
                            setKeyDrafts((previous) => ({
                              ...previous,
                              [provider.id]: event.target.value
                            }))
                          }
                          onKeyDown={(event) => {
                            if (event.key === 'Enter') void saveKey(provider.id)
                          }}
                        />
                        <button
                          className="ghost"
                          onClick={() => void saveKey(provider.id)}
                          disabled={!keyDrafts[provider.id]?.trim()}
                        >
                          Salva
                        </button>
                        {provider.hasKey && (
                          <button
                            className="ghost danger-text"
                            title="Rimuovi la key salvata"
                            onClick={() => {
                              setKeyDrafts((previous) => ({ ...previous, [provider.id]: '' }))
                              void window.charliecode
                                .setProviderKey(provider.id, '')
                                .then(onProviders)
                                .then(() => onCatalogChanged())
                            }}
                          >
                            Rimuovi
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>

                <h3>Aggiungi un provider</h3>
                <p className="muted small">
                  Qualsiasi endpoint OpenAI-compatible: LM Studio, Ollama, vLLM, un gateway
                  aziendale, OpenRouter, OpenAI…
                </p>
                <div className="add-provider">
                  <input
                    placeholder="id (es. lmstudio)"
                    value={newProvider.id}
                    onChange={(event) => setNewProvider({ ...newProvider, id: event.target.value })}
                  />
                  <input
                    placeholder="nome (es. LM Studio)"
                    value={newProvider.label}
                    onChange={(event) =>
                      setNewProvider({ ...newProvider, label: event.target.value })
                    }
                  />
                  <input
                    placeholder="base URL (es. http://localhost:1234/v1)"
                    value={newProvider.baseUrl}
                    onChange={(event) =>
                      setNewProvider({ ...newProvider, baseUrl: event.target.value })
                    }
                  />
                  <button
                    className="primary"
                    onClick={() => void addProvider()}
                    disabled={!newProvider.id.trim() || !newProvider.baseUrl.trim()}
                  >
                    Aggiungi
                  </button>
                </div>

                <h3 id="set-cli">CLI esterne</h3>
                <p className="muted small">
                  Una CLI già installata è un backend come gli altri. Scrivi il comando con cui la
                  avvii — <code>opencode</code>, <code>axet-code</code>, il tuo script — e
                  CharlieCode legge il suo aiuto, trova i modelli e la mette nel selettore: nessuna
                  chiave da incollare.
                </p>
                <div className="setup-actions">
                  <button className="ghost" onClick={() => onOpenWizard('cli')}>
                    Collega una CLI
                  </button>
                </div>
              </>
            )}

            {tab === 'plugins' && (
              <>
                <h3 id="set-plugins">Plugin</h3>
                <p className="muted small">
                  I tre plugin di base arrivano con l’app. Gli altri li scrivi tu: una cartella con
                  un <code>plugin.json</code>, nel progetto (<code>.charliecode/plugins</code>) o per
                  tutti i progetti (<code>~/.charliecode/plugins</code>). Un plugin aggiunge
                  istruzioni al prompt e comandi che l’agente esegue con lo stesso permesso di{' '}
                  <code>bash</code>. Non esegue codice all’avvio: quello che può fare è scritto nel
                  manifest e lo vedi prima di approvarlo.
                </p>
                <div className="plugins">
                  {plugins.map((plugin) => (
                    <div key={plugin.id} className={`plugin ${plugin.enabled ? 'on' : 'off'}`}>
                      <div className="plugin-head">
                        <div className="plugin-title">
                          <div className="plugin-name">{plugin.name}</div>
                          <div className="plugin-tagline">{plugin.tagline}</div>
                        </div>
                        <label className="switch" title={plugin.enabled ? 'Attivo' : 'Spento'}>
                          <input
                            type="checkbox"
                            checked={plugin.enabled}
                            onChange={(event) => void togglePlugin(plugin.id, event.target.checked)}
                          />
                          <span className="switch-track">
                            <span className="switch-thumb" />
                          </span>
                        </label>
                      </div>
                      {plugin.error && <div className="message-error">{plugin.error}</div>}
                      <p className="plugin-desc">{plugin.description}</p>
                      <div className="plugin-tools">
                        {plugin.source !== 'builtin' && (
                          <span className={`skill-source ${plugin.source}`}>
                            {plugin.source === 'project' ? 'progetto' : 'globale'}
                          </span>
                        )}
                        {plugin.tools.map((tool) => (
                          <code key={tool}>{tool}</code>
                        ))}
                        {plugin.dir && plugin.source !== 'builtin' && (
                          <button
                            className="ghost small"
                            onClick={() => void uninstallPlugin(plugin)}
                            title="Rimuove la cartella del plugin"
                          >
                            rimuovi
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                  {plugins.length === 0 && <p className="muted small">Nessun plugin disponibile.</p>}
                </div>
                {pluginError && <div className="message-error">{pluginError}</div>}

                <h3 id="set-plugin-create">Scrivi un plugin</h3>
                <p className="muted small">
                  Crea <code>plugin.json</code> e <code>PLUGIN.md</code>, poi aprilo e scrivi le
                  istruzioni. Il comando è opzionale: diventa un tool che chiede permesso come un
                  comando <code>bash</code>.
                </p>
                <div className="skill-install">
                  <input
                    placeholder="nome (es. Deploy del progetto)"
                    value={pluginName}
                    onChange={(event) => setPluginName(event.target.value)}
                  />
                  <input
                    placeholder="descrizione (opzionale)"
                    value={pluginDescription}
                    onChange={(event) => setPluginDescription(event.target.value)}
                  />
                  <select
                    value={pluginTarget}
                    onChange={(event) => setPluginTarget(event.target.value as 'global' | 'project')}
                  >
                    <option value="global">tutti i progetti</option>
                    <option value="project">solo questo progetto</option>
                  </select>
                  <button
                    className="primary"
                    onClick={() => void createPlugin()}
                    disabled={pluginBusy || !pluginName.trim()}
                  >
                    {pluginBusy ? 'Creo…' : 'Crea'}
                  </button>
                </div>

                <h3 id="set-plugin-install">Installa da un repository</h3>
                <p className="muted small">
                  Il repository deve avere un <code>plugin.json</code> nella radice. Viene clonato
                  nella cartella scelta e acceso; nessuna chiave e nessuna installazione di
                  dipendenze.
                </p>
                <div className="skill-install">
                  <input
                    placeholder="URL git (https://github.com/utente/plugin)"
                    value={pluginUrl}
                    onChange={(event) => setPluginUrl(event.target.value)}
                  />
                  <select
                    value={pluginTarget}
                    onChange={(event) => setPluginTarget(event.target.value as 'global' | 'project')}
                  >
                    <option value="global">tutti i progetti</option>
                    <option value="project">solo questo progetto</option>
                  </select>
                  <button
                    className="primary"
                    onClick={() => void installPlugin()}
                    disabled={pluginBusy || !pluginUrl.trim()}
                  >
                    {pluginBusy ? 'Installo…' : 'Installa'}
                  </button>
                </div>
                <div className="setup-actions">
                  <button
                    className="ghost"
                    onClick={() => void window.charliecode.openPluginsDir('global')}
                  >
                    Apri cartella plugin
                  </button>
                  <button
                    className="ghost"
                    onClick={() => void window.charliecode.openPluginsDir('project')}
                    disabled={!workspace}
                  >
                    Plugin del progetto
                  </button>
                </div>
              </>
            )}

            {tab === 'project' && (
              <>
                <h3 id="set-project">Progetto</h3>
                <GuideBox title="A cosa serve questa sezione" glyph="▤">
                  <p>
                    Un progetto è una cartella del tuo computer. Qui puoi far rileggere a Charlie la
                    cartella con il wizard (ti spiega cosa sono AGENTS.md e le skill e ti propone
                    cosa creare), vedere i consigli di configurazione, aprire la memoria del
                    progetto e gestire le squadre di aiutanti. Se non sai da dove partire, premi{' '}
                    <strong>Configura progetto</strong>: ti guido io in quattro passi.
                  </p>
                </GuideBox>
                <div className="setup-actions">
                  <button
                    className="ghost"
                    onClick={() => void window.charliecode.openProjectMemory()}
                    disabled={!workspace}
                    title={workspace ? 'Apre .charliecode/memory.md' : 'Apri prima un progetto'}
                  >
                    Apri memoria del progetto
                  </button>
                  <button
                    className="ghost"
                    onClick={() => void runSetupAdvisor()}
                    disabled={setupBusy || !workspace}
                  >
                    {setupBusy ? 'Analizzo…' : 'Consigli di setup'}
                  </button>
                  <button
                    className="ghost"
                    onClick={() => {
                      if (workspace) onOpenProjectWizard(workspace)
                    }}
                    disabled={!workspace}
                    title={
                      workspace
                        ? 'Riapre il wizard: AGENTS.md e skill del progetto'
                        : 'Apri prima un progetto'
                    }
                  >
                    Configura progetto
                  </button>
                </div>
                {setupReport && (
                  <div className="setup-report">
                    <div className="setup-report-head">
                      <span>Analisi del progetto</span>
                      <button className="ghost small" onClick={() => setSetupReport(null)}>
                        chiudi
                      </button>
                    </div>
                    <Markdown text={setupReport} />
                  </div>
                )}

                <h3 id="set-routing">Squadre di aiutanti</h3>
                <p className="muted small">
                  Una squadra è un gruppo di aiutanti a cui Charlie può passare un pezzo di lavoro.
                  Ogni aiutante ha nome, mestiere, istruzioni, faccia e, se vuoi, un modello suo.
                  Le squadre <strong>di progetto</strong> compaiono solo in questa cartella; quelle{' '}
                  <strong>globali</strong> valgono in tutti i tuoi progetti. Non sai cosa mettere?
                  Premi <strong>Costruisci squadra</strong>: ti spiego tutto passo passo e parti da
                  un’idea pronta.
                </p>
                {routing?.error && <div className="banner warn">{routing.error}</div>}
                {routing && routing.teams.length > 0 ? (
                  <div className="settings-teams">
                    {routing.teams.map((team) => (
                      <div
                        key={team.key}
                        className={`settings-team ${team.enabled ? '' : 'off'}`}
                      >
                        <div className="settings-team-head">
                          <strong>{team.name}</strong>
                          <span className={`scope-badge ${team.scope}`}>
                            {team.scope === 'project' ? 'Questo progetto' : 'Tutti i progetti'}
                          </span>
                          {!team.enabled && <span className="muted small">spenta</span>}
                        </div>
                        <p className="muted small">
                          {team.agents.length === 0
                            ? 'Nessun agente'
                            : team.agents
                                .map(
                                  (agent) =>
                                    `${agent.name} (${agent.role}${
                                      agent.modelKey ? ` · ${agent.modelKey}` : ''
                                    })`
                                )
                                .join(' · ')}
                        </p>
                        <div className="settings-team-actions">
                          <button
                            className="ghost small"
                            onClick={() => onEditTeam(team.key)}
                            title="Apri questa squadra nel wizard e modificala"
                          >
                            Modifica
                          </button>
                          <button
                            className="ghost small danger-text"
                            onClick={() =>
                              setConfirmTeam({ scope: team.scope, id: team.id, name: team.name })
                            }
                            title="Elimina questa squadra"
                          >
                            Elimina
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="muted small">Nessuna squadra salvata.</p>
                )}
                {routing && routing.roles.length > 0 && (
                  <div className="routing-roles">
                    {routing.roles.map((route) => (
                      <div key={route.role} className="routing-role">
                        <code>{route.role}</code>
                        <span>
                          {route.modelKey}
                          {route.effort ? ` · effort ${route.effort}` : ''}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
                <div className="setup-actions">
                  <button
                    className="primary"
                    onClick={onOpenTeamWizard}
                    title="Wizard visuale: squadre, agenti, modelli, skill, istruzioni e mascotte"
                  >
                    Costruisci squadra
                  </button>
                  <button
                    className="ghost"
                    onClick={() =>
                      void window.charliecode
                        .openRouting()
                        .then(setRouting)
                        .catch((cause) => onError(cause instanceof Error ? cause.message : String(cause)))
                    }
                  >
                    {routing?.source ? 'Apri routing.yaml' : 'Crea routing.yaml'}
                  </button>
                </div>
              </>
            )}

            {tab === 'skills' && (
              <>
                <h3 id="set-skills">Skill</h3>
                <GuideBox title="Che cos’è una skill e come si crea" glyph="✦">
                  <p>
                    Una skill è una piccola procedura riutilizzabile, come una ricetta: per esempio
                    «come preparare un preventivo» o «come controllare che una pagina funzioni».
                    Charlie legge solo il nome e la descrizione; apre il testo intero solo quando
                    gli serve, quindi non è mai un peso.
                  </p>
                  <p>
                    <strong>Come si crea a mano:</strong> nella cartella del progetto crea{' '}
                    <code>.charliecode/skills/nome-skill/SKILL.md</code> (per tutti i progetti:{' '}
                    <code>~/.charliecode/skills/nome-skill/SKILL.md</code>). Il file è un normale
                    appunto di testo con questa forma:
                  </p>
                  <pre className="guide-code">{`---
name: prepara-preventivo
description: Come preparare un preventivo per un cliente
---

# Preparare un preventivo

1. Chiedi nome del cliente e servizi.
2. Prepara una tabella con voci e prezzi.
3. Salva il file nella cartella preventivi.`}</pre>
                  <p>
                    Le prime righe tra i trattini si chiamano intestazione: dicono il nome e a cosa
                    serve la skill. Dopo puoi scrivere i passi come faresti in un appunto. Puoi
                    anche installarne una da un link git qui sotto, oppure crearla con Charlie in
                    chat.
                  </p>
                </GuideBox>
                <div className="skills">
                  {skills.map((skill) => (
                    <div key={skill.dir} className="skill">
                      <div className="skill-head">
                        <div>
                          <div className="skill-name">{skill.name}</div>
                          <div className="skill-desc">{skill.description}</div>
                        </div>
                        <div className="skill-actions">
                          <span className={`skill-source ${skill.source}`}>
                            {skill.source === 'project' ? 'progetto' : 'globale'}
                          </span>
                          <button
                            className="ghost small"
                            onClick={() => void uninstallSkill(skill)}
                            title="Rimuove la cartella della skill"
                          >
                            rimuovi
                          </button>
                        </div>
                      </div>
                    </div>
                  ))}
                  {skills.length === 0 && (
                    <p className="muted small">
                      Nessuna skill installata. Puoi crearne una a mano o installarne una da un
                      repository git.
                    </p>
                  )}
                </div>
                {skillError && <div className="message-error">{skillError}</div>}
                <div className="skill-install">
                  <input
                    placeholder="URL git (https://github.com/utente/repo)"
                    value={skillUrl}
                    onChange={(event) => setSkillUrl(event.target.value)}
                  />
                  <select
                    value={skillTarget}
                    onChange={(event) => setSkillTarget(event.target.value as 'global' | 'project')}
                  >
                    <option value="global">tutti i progetti</option>
                    <option value="project">solo questo progetto</option>
                  </select>
                  <button
                    className="primary"
                    onClick={() => void installSkill()}
                    disabled={skillBusy || !skillUrl.trim()}
                  >
                    {skillBusy ? 'Installo…' : 'Installa'}
                  </button>
                </div>
                <div className="setup-actions">
                  <button
                    className="ghost"
                    onClick={() => void window.charliecode.openSkillsDir('global')}
                  >
                    Apri cartella skill
                  </button>
                  <button
                    className="ghost"
                    onClick={() => void window.charliecode.openSkillsDir('project')}
                    disabled={!workspace}
                  >
                    Skill del progetto
                  </button>
                </div>
              </>
            )}

            {tab === 'permissions' && (
              <>
                <h3 id="set-permissions">Permessi automatici</h3>
                <p className="muted small">
                  Tool e comandi che CharlieCode esegue senza chiedere. I tool di sola lettura
                  partono già approvati; aggiungi un comando bash per approvare tutti i suoi figli,
                  es. <code>git status</code>.
                </p>
                <div className="auto-approve">
                  <div className="auto-approve-group">
                    <div className="auto-approve-label">Tool</div>
                    <div className="auto-approve-chips">
                      {(autoApprove?.tools ?? []).map((tool) => (
                        <span key={tool} className="chip">
                          {tool}
                          <button
                            className="ghost danger-text"
                            onClick={() => void removeAutoApprove(tool)}
                          >
                            ✕
                          </button>
                        </span>
                      ))}
                      <input
                        placeholder="es. write"
                        value={newToolDraft}
                        onChange={(event) => setNewToolDraft(event.target.value)}
                        onKeyDown={(event) => {
                          if (event.key === 'Enter') void addAutoApprove()
                        }}
                      />
                      <button className="ghost" onClick={() => void addAutoApprove()}>
                        Aggiungi
                      </button>
                    </div>
                  </div>
                  <div className="auto-approve-group">
                    <div className="auto-approve-label">Comandi bash</div>
                    <div className="auto-approve-chips">
                      {(autoApprove?.commands ?? []).map((command) => (
                        <span key={command} className="chip">
                          {command}
                          <button
                            className="ghost danger-text"
                            onClick={() => void removeAutoApprove(command, true)}
                          >
                            ✕
                          </button>
                        </span>
                      ))}
                      <input
                        placeholder="es. git status"
                        value={newCommandDraft}
                        onChange={(event) => setNewCommandDraft(event.target.value)}
                        onKeyDown={(event) => {
                          if (event.key === 'Enter') void addAutoApprove(undefined, true)
                        }}
                      />
                      <button className="ghost" onClick={() => void addAutoApprove(undefined, true)}>
                        Aggiungi
                      </button>
                    </div>
                  </div>
                </div>
              </>
            )}

            {tab === 'instructions' && (
              <>
                <h3 id="set-instructions">Istruzioni del progetto</h3>
                <p className="muted small">
                  CharlieCode legge <code>AGENTS.md</code>, <code>CHARLIECODE.md</code> e{' '}
                  <code>CLAUDE.md</code> dalla radice del progetto, più un <code>AGENTS.md</code>{' '}
                  globale in <code>{info?.configDir ?? '~/.charliecode'}</code>.
                </p>
                <div className="setup-actions">
                  <button className="ghost" onClick={() => void window.charliecode.openGlobalAgents()}>
                    Apri AGENTS.md globale
                  </button>
                  <button className="ghost" onClick={() => void window.charliecode.openConfigDir()}>
                    Apri cartella config
                  </button>
                </div>
              </>
            )}

            <div className="drawer-foot">
              <span className="muted small">CharlieCode v{info?.version ?? '—'}</span>
              <button className="ghost" disabled={updateCheck === 'checking'} onClick={onCheckUpdates}>
                {updateCheck === 'checking' ? 'Controllo…' : 'Controlla aggiornamenti'}
              </button>
              {updateCheck === 'current' && <span className="muted small">Sei aggiornato.</span>}
              {updateCheck === 'unknown' && (
                <span className="muted small">Controllo non riuscito: riprova più tardi.</span>
              )}
            </div>
          </div>
        </div>
      </div>
      {confirmTeam && (
        <ConfirmDialog
          title={`Eliminare la squadra «${confirmTeam.name}»?`}
          message="Gli agenti e i file .md usati solo da questa squadra vengono rimossi. L’operazione non si può annullare."
          onCancel={() => setConfirmTeam(null)}
          onConfirm={() => void removeTeam(confirmTeam)}
        />
      )}
    </div>
  )
}
