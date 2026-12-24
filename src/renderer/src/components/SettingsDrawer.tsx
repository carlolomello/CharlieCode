import { useCallback, useEffect, useRef, useState } from 'react'
import type {
  AppInfo,
  PluginStatus,
  ProviderStatus,
  RoutingStatus,
  SkillInfo
} from '../../../shared/ipc'
import { ConfirmDialog } from './ConfirmDialog'
import { LANGUAGES, type Language } from '../../../shared/i18n'
import { t } from '../i18n'
import { Markdown } from './Markdown'
import { GuideBox } from './GuideBox'
import { RemotePanel } from './RemotePanel'
import {
  getSystemVoices,
  isSpeechSupported,
  readVoiceEnabled,
  readVoicePreference,
  saveVoiceEnabled,
  saveVoicePreference,
  speakText,
  stopSpeaking,
  voiceKey,
  type VoiceInfo
} from '../voice'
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
type DrawerSection = 'language' | 'voice' | 'models' | 'remote' | 'plugins' | 'project' | 'skills' | 'permissions' | 'instructions'

interface DrawerGroup {
  label: string
  sections: { id: DrawerSection; label: string; hint: string; glyph: string }[]
}

const DRAWER_GROUPS: DrawerGroup[] = [
  {
    label: t("App"),
    sections: [
      {
        id: 'language',
        label: t("Lingua"),
        hint: t("Lingua dell’interfaccia e delle risposte."),
        glyph: '◎'
      },
      {
        id: 'voice',
        label: t("Voce"),
        hint: t("Annunci vocali a inizio e fine turno."),
        glyph: '♪'
      }
    ]
  },
  {
    label: t("Connessioni"),
    sections: [
      {
        id: 'models',
        label: t("Modelli e chiavi"),
        hint: t("Provider, chiavi, catalogo e endpoint raggiungibili."),
        glyph: '◈'
      },
      {
        id: 'remote',
        label: t("Lavoro remoto"),
        hint: t("PWA, telefono e collegamento al desktop."),
        glyph: '⇄'
      }
    ]
  },
  {
    label: t("Progetto"),
    sections: [
      {
        id: 'project',
        label: t("Progetto"),
        hint: t("Cartella aperta, memoria e routing dei subagenti."),
        glyph: '▤'
      },
      {
        id: 'instructions',
        label: t("Istruzioni"),
        hint: t("AGENTS.md, CHARLIECODE.md e regole globali."),
        glyph: '✎'
      }
    ]
  },
  {
    label: t("Estensioni"),
    sections: [
      {
        id: 'plugins',
        label: t("Plugin"),
        hint: t("Memoria, consigliere di setup e lettura del web."),
        glyph: '❖'
      },
      {
        id: 'skills',
        label: t("Skill"),
        hint: t("Procedure riutilizzabili, globali o del progetto."),
        glyph: '✦'
      }
    ]
  },
  {
    label: t("Sicurezza"),
    sections: [
      {
        id: 'permissions',
        label: t("Permessi"),
        hint: t("Cosa può fare l’agente senza chiedere."),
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
  language: Language
  onChangeLanguage: (language: Language) => Promise<void> | void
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
  language,
  onChangeLanguage,
  onCheckUpdates,
  updateCheck,
  onError
}: SettingsDrawerProps): React.JSX.Element {
  const [tab, setTab] = useState<DrawerSection>('language')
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
  const [voiceEnabled, setVoiceEnabled] = useState(() => readVoiceEnabled())
  const [voiceURI, setVoiceURI] = useState(() => readVoicePreference())
  const [voices, setVoices] = useState<VoiceInfo[]>(() => getSystemVoices())
  const [voiceSupported, setVoiceSupported] = useState(() => isSpeechSupported())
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

  // Some engines fill the voice list asynchronously and announce it with an
  // event; without it the picker would stay empty until the drawer is reopened.
  useEffect(() => {
    const refreshVoices = (): void => {
      setVoiceSupported(isSpeechSupported())
      setVoices(getSystemVoices())
    }
    refreshVoices()
    const synth = typeof window === 'undefined' ? undefined : window.speechSynthesis
    synth?.addEventListener?.('voiceschanged', refreshVoices)
    return () => synth?.removeEventListener?.('voiceschanged', refreshVoices)
  }, [tab])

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
    if (!window.confirm(t("Rimuovere il plugin «{0}»? La cartella viene cancellata.", [plugin.name]))) return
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
    if (!window.confirm(t("Rimuovere la skill \"{0}\"?", [skill.name]))) return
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
            <h2>{t("Impostazioni")}</h2>
            <p className="drawer-sub">
              {t("Connessioni, comportamento, estensioni e sicurezza in un posto solo.")}</p>
          </div>
          <button
            className="ghost icon"
            onClick={onClose}
            title={t("Chiudi le impostazioni")}
            aria-label={t("Chiudi le impostazioni")}
          >
            ✕
          </button>
        </div>

        <div className="drawer-body">
          <nav className="settings-nav" role="tablist" aria-label={t("Sezioni delle impostazioni")}>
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
                <h3 id="set-models">{t("Modelli e chiavi")}</h3>
                <GuideBox title={t("In parole semplici: provider, chiave, modello")} glyph="✧">
                  <p>
                    {t("Un")}{' '}<strong>{t("provider")}</strong> {t("è il servizio che ti dà il «cervello» di Charlie (per esempio OpenRouter o FreeLLMAPI). La")}<strong>{t("chiave")}</strong> {t("(o API key) è la password che ti identifica presso quel servizio: sembra una riga lunga di lettere e numeri, non è codice e non va condivisa. Il")}<strong>{t("modello")}</strong>{' '}
                    {t("è il tipo di cervello che scegli nella barra in alto della chat.")}</p>
                  <p>
                    {t("Se è la tua prima volta, non serve compilare questi riquadri a mano: premi il pulsante qui sotto e ti spiego passo passo come collegare un modello gratuito. Le chiavi restano solo sul tuo computer e vengono usate solo verso il provider a cui appartengono.")}</p>
                  <div className="guide-actions">
                    <button
                      type="button"
                      className="primary"
                      onClick={() => onOpenWizard()}
                    >
                      {t("✦ Procedura guidata: collega un modello")}</button>
                  </div>
                </GuideBox>
                <p className="wizard-help-inline">
                  {t("Le chiavi sono salvate in")}{' '}
                  <code>{info?.credentialsPath ?? '~/.charliecode/credentials.json'}</code> {t("con permessi 600. In chat puoi anche chiedere «configura CharlieCode per …»: l’agente propone la modifica e ti mostra il diff prima di applicarla, ma le chiavi le imposti sempre e solo tu qui.")}</p>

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
                          {provider.free && <span className="provider-badge">{t("gratis")}</span>}
                        </label>
                        <span className={`key-state ${provider.hasKey ? 'ok' : 'warn'}`}>
                          {provider.hasKey ? `key ${provider.keyHint}` : t("nessuna key")}
                        </span>
                      </div>
                      <div className="provider-url">
                        {provider.baseUrl}
                        {provider.docs && (
                          <button
                            className="link-button"
                            onClick={() => void window.charliecode.openExternal(provider.docs as string)}
                          >
                            {t("come ottenere la key")}</button>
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
                          <span>{t("mostra tutti i modelli del router (di default ne basta uno)")}</span>
                        </label>
                      )}
                      <div className="provider-key">
                        <input
                          type="password"
                          placeholder={provider.hasKey ? t("sostituisci la key…") : t("incolla la API key…")}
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
                          {t("Salva")}</button>
                        {provider.hasKey && (
                          <button
                            className="ghost danger-text"
                            title={t("Rimuovi la key salvata")}
                            onClick={() => {
                              setKeyDrafts((previous) => ({ ...previous, [provider.id]: '' }))
                              void window.charliecode
                                .setProviderKey(provider.id, '')
                                .then(onProviders)
                                .then(() => onCatalogChanged())
                            }}
                          >
                            {t("Rimuovi")}</button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>

                <h3>{t("Aggiungi un provider")}</h3>
                <p className="muted small">
                  {t("Qualsiasi endpoint OpenAI-compatible: LM Studio, Ollama, vLLM, un gateway aziendale, OpenRouter, OpenAI…")}</p>
                <div className="add-provider">
                  <input
                    placeholder={t("id (es. lmstudio)")}
                    value={newProvider.id}
                    onChange={(event) => setNewProvider({ ...newProvider, id: event.target.value })}
                  />
                  <input
                    placeholder={t("nome (es. LM Studio)")}
                    value={newProvider.label}
                    onChange={(event) =>
                      setNewProvider({ ...newProvider, label: event.target.value })
                    }
                  />
                  <input
                    placeholder={t("base URL (es. http://localhost:1234/v1)")}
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
                    {t("Aggiungi")}</button>
                </div>

                <h3 id="set-cli">{t("CLI esterne")}</h3>
                <p className="muted small">
                  {t("Una CLI già installata è un backend come gli altri. Scrivi il comando con cui la avvii —")}<code>opencode</code>, <code>axet-code</code>{t(", il tuo script — e CharlieCode legge il suo aiuto, trova i modelli e la mette nel selettore: nessuna chiave da incollare.")}</p>
                <div className="setup-actions">
                  <button className="ghost" onClick={() => onOpenWizard('cli')}>
                    {t("Collega una CLI")}</button>
                </div>
              </>
            )}

            {tab === 'remote' && <RemotePanel onError={onError} />}

            {tab === 'plugins' && (
              <>
                <h3 id="set-plugins">{t("Plugin")}</h3>
                <p className="muted small">
                  {t("I tre plugin di base arrivano con l’app. Gli altri li scrivi tu: una cartella con un")}<code>plugin.json</code>{t(", nel progetto (")}<code>.charliecode/plugins</code>{t(") o per tutti i progetti (")}<code>~/.charliecode/plugins</code>{t("). Un plugin aggiunge istruzioni al prompt e comandi che l’agente esegue con lo stesso permesso di")}{' '}
                  <code>bash</code>{t(". Non esegue codice all’avvio: quello che può fare è scritto nel manifest e lo vedi prima di approvarlo.")}</p>
                <div className="plugins">
                  {plugins.map((plugin) => (
                    <div key={plugin.id} className={`plugin ${plugin.enabled ? 'on' : 'off'}`}>
                      <div className="plugin-head">
                        <div className="plugin-title">
                          <div className="plugin-name">{t(plugin.name)}</div>
                          <div className="plugin-tagline">{t(plugin.tagline)}</div>
                        </div>
                        <label className="switch" title={plugin.enabled ? t("Attivo") : t("Spento")}>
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
                      {plugin.error && <div className="message-error">{t(plugin.error)}</div>}
                      <p className="plugin-desc">{t(plugin.description)}</p>
                      <div className="plugin-tools">
                        {plugin.source !== 'builtin' && (
                          <span className={`skill-source ${plugin.source}`}>
                            {plugin.source === 'project' ? t("progetto") : t("globale")}
                          </span>
                        )}
                        {plugin.tools.map((tool) => (
                          <code key={tool}>{tool}</code>
                        ))}
                        {plugin.dir && plugin.source !== 'builtin' && (
                          <button
                            className="ghost small"
                            onClick={() => void uninstallPlugin(plugin)}
                            title={t("Rimuove la cartella del plugin")}
                          >
                            {t("rimuovi")}</button>
                        )}
                      </div>
                    </div>
                  ))}
                  {plugins.length === 0 && <p className="muted small">{t("Nessun plugin disponibile.")}</p>}
                </div>
                {pluginError && <div className="message-error">{pluginError}</div>}

                <h3 id="set-plugin-create">{t("Scrivi un plugin")}</h3>
                <p className="muted small">
                  {t("Crea")}{' '}<code>plugin.json</code> e <code>PLUGIN.md</code>{t(", poi aprilo e scrivi le istruzioni. Il comando è opzionale: diventa un tool che chiede permesso come un comando")}<code>bash</code>.
                </p>
                <div className="skill-install">
                  <input
                    placeholder={t("nome (es. Deploy del progetto)")}
                    value={pluginName}
                    onChange={(event) => setPluginName(event.target.value)}
                  />
                  <input
                    placeholder={t("descrizione (opzionale)")}
                    value={pluginDescription}
                    onChange={(event) => setPluginDescription(event.target.value)}
                  />
                  <select
                    value={pluginTarget}
                    onChange={(event) => setPluginTarget(event.target.value as 'global' | 'project')}
                  >
                    <option value="global">{t("tutti i progetti")}</option>
                    <option value="project">{t("solo questo progetto")}</option>
                  </select>
                  <button
                    className="primary"
                    onClick={() => void createPlugin()}
                    disabled={pluginBusy || !pluginName.trim()}
                  >
                    {pluginBusy ? t("Creo…") : t("Crea")}
                  </button>
                </div>

                <h3 id="set-plugin-install">{t("Installa da un repository")}</h3>
                <p className="muted small">
                  {t("Il repository deve avere un")}{' '}<code>plugin.json</code> {t("nella radice. Viene clonato nella cartella scelta e acceso; nessuna chiave e nessuna installazione di dipendenze.")}</p>
                <div className="skill-install">
                  <input
                    placeholder={t("URL git (https://github.com/utente/plugin)")}
                    value={pluginUrl}
                    onChange={(event) => setPluginUrl(event.target.value)}
                  />
                  <select
                    value={pluginTarget}
                    onChange={(event) => setPluginTarget(event.target.value as 'global' | 'project')}
                  >
                    <option value="global">{t("tutti i progetti")}</option>
                    <option value="project">{t("solo questo progetto")}</option>
                  </select>
                  <button
                    className="primary"
                    onClick={() => void installPlugin()}
                    disabled={pluginBusy || !pluginUrl.trim()}
                  >
                    {pluginBusy ? t("Installo…") : t("Installa")}
                  </button>
                </div>
                <div className="setup-actions">
                  <button
                    className="ghost"
                    onClick={() => void window.charliecode.openPluginsDir('global')}
                  >
                    {t("Apri cartella plugin")}</button>
                  <button
                    className="ghost"
                    onClick={() => void window.charliecode.openPluginsDir('project')}
                    disabled={!workspace}
                  >
                    {t("Plugin del progetto")}</button>
                </div>
              </>
            )}

            {tab === 'project' && (
              <>
                <h3 id="set-project">{t("Progetto")}</h3>
                <GuideBox title={t("A cosa serve questa sezione")} glyph="▤">
                  <p>
                    {t("Un progetto è una cartella del tuo computer. Qui puoi far rileggere a Charlie la cartella con il wizard (ti spiega cosa sono AGENTS.md e le skill e ti propone cosa creare), vedere i consigli di configurazione, aprire la memoria del progetto e gestire le squadre di aiutanti. Se non sai da dove partire, premi")}{' '}
                    <strong>{t("Configura progetto")}</strong>{t(": ti guido io in quattro passi.")}</p>
                </GuideBox>
                <div className="setup-actions">
                  <button
                    className="ghost"
                    onClick={() => void window.charliecode.openProjectMemory()}
                    disabled={!workspace}
                    title={workspace ? t("Apre .charliecode/memory.md") : t("Apri prima un progetto")}
                  >
                    {t("Apri memoria del progetto")}</button>
                  <button
                    className="ghost"
                    onClick={() => void runSetupAdvisor()}
                    disabled={setupBusy || !workspace}
                  >
                    {setupBusy ? t("Analizzo…") : t("Consigli di setup")}
                  </button>
                  <button
                    className="ghost"
                    onClick={() => {
                      if (workspace) onOpenProjectWizard(workspace)
                    }}
                    disabled={!workspace}
                    title={
                      workspace
                        ? t("Riapre il wizard: AGENTS.md e skill del progetto")
                        : t("Apri prima un progetto")
                    }
                  >
                    {t("Configura progetto")}</button>
                </div>
                {setupReport && (
                  <div className="setup-report">
                    <div className="setup-report-head">
                      <span>{t("Analisi del progetto")}</span>
                      <button className="ghost small" onClick={() => setSetupReport(null)}>
                        {t("chiudi")}</button>
                    </div>
                    <Markdown text={setupReport} />
                  </div>
                )}

                <h3 id="set-routing">{t("Squadre di aiutanti")}</h3>
                <p className="muted small">
                  {t("Una squadra è un gruppo di aiutanti a cui Charlie può passare un pezzo di lavoro. Ogni aiutante ha nome, mestiere, istruzioni, faccia e, se vuoi, un modello suo. Le squadre")}<strong>{t("di progetto")}</strong> {t("compaiono solo in questa cartella; quelle")}{' '}
                  <strong>{t("globali")}</strong> {t("valgono in tutti i tuoi progetti. Non sai cosa mettere? Premi")}<strong>{t("Costruisci squadra")}</strong>{t(": ti spiego tutto passo passo e parti da un’idea pronta.")}</p>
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
                            {team.scope === 'project' ? t("Questo progetto") : t("Tutti i progetti")}
                          </span>
                          {!team.enabled && <span className="muted small">{t("spenta")}</span>}
                        </div>
                        <p className="muted small">
                          {team.agents.length === 0
                            ? t("Nessun agente")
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
                            title={t("Apri questa squadra nel wizard e modificala")}
                          >
                            {t("Modifica")}</button>
                          <button
                            className="ghost small danger-text"
                            onClick={() =>
                              setConfirmTeam({ scope: team.scope, id: team.id, name: team.name })
                            }
                            title={t("Elimina questa squadra")}
                          >
                            {t("Elimina")}</button>
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="muted small">{t("Nessuna squadra salvata.")}</p>
                )}
                {routing && routing.roles.length > 0 && (
                  <div className="routing-roles">
                    {routing.roles.map((route) => (
                      <div key={route.role} className="routing-role">
                        <code>{route.role}</code>
                        <span>
                          {route.modelKey}
                          {route.effort ? t(" · effort {0}", [route.effort]) : ''}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
                <div className="setup-actions">
                  <button
                    className="primary"
                    onClick={onOpenTeamWizard}
                    title={t("Wizard visuale: squadre, agenti, modelli, skill, istruzioni e mascotte")}
                  >
                    {t("Costruisci squadra")}</button>
                  <button
                    className="ghost"
                    onClick={() =>
                      void window.charliecode
                        .openRouting()
                        .then(setRouting)
                        .catch((cause) => onError(cause instanceof Error ? cause.message : String(cause)))
                    }
                  >
                    {routing?.source ? t("Apri routing.yaml") : t("Crea routing.yaml")}
                  </button>
                </div>
              </>
            )}

            {tab === 'skills' && (
              <>
                <h3 id="set-skills">{t("Skill")}</h3>
                <GuideBox title={t("Che cos’è una skill e come si crea")} glyph="✦">
                  <p>
                    {t("Una skill è una piccola procedura riutilizzabile, come una ricetta: per esempio «come preparare un preventivo» o «come controllare che una pagina funzioni». Charlie legge solo il nome e la descrizione; apre il testo intero solo quando gli serve, quindi non è mai un peso.")}</p>
                  <p>
                    <strong>{t("Come si crea a mano:")}</strong> {t("nella cartella del progetto crea")}{' '}
                    <code>.charliecode/skills/nome-skill/SKILL.md</code> {t("(per tutti i progetti:")}{' '}
                    <code>~/.charliecode/skills/nome-skill/SKILL.md</code>{t("). Il file è un normale appunto di testo con questa forma:")}</p>
                  <pre className="guide-code">{t("---\nname: prepara-preventivo\ndescription: Come preparare un preventivo per un cliente\n---\n\n# Preparare un preventivo\n\n1. Chiedi nome del cliente e servizi.\n2. Prepara una tabella con voci e prezzi.\n3. Salva il file nella cartella preventivi.")}</pre>
                  <p>
                    {t("Le prime righe tra i trattini si chiamano intestazione: dicono il nome e a cosa serve la skill. Dopo puoi scrivere i passi come faresti in un appunto. Puoi anche installarne una da un link git qui sotto, oppure crearla con Charlie in chat.")}</p>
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
                            {skill.source === 'project' ? t("progetto") : t("globale")}
                          </span>
                          <button
                            className="ghost small"
                            onClick={() => void uninstallSkill(skill)}
                            title={t("Rimuove la cartella della skill")}
                          >
                            {t("rimuovi")}</button>
                        </div>
                      </div>
                    </div>
                  ))}
                  {skills.length === 0 && (
                    <p className="muted small">
                      {t("Nessuna skill installata. Puoi crearne una a mano o installarne una da un repository git.")}</p>
                  )}
                </div>
                {skillError && <div className="message-error">{skillError}</div>}
                <div className="skill-install">
                  <input
                    placeholder={t("URL git (https://github.com/utente/repo)")}
                    value={skillUrl}
                    onChange={(event) => setSkillUrl(event.target.value)}
                  />
                  <select
                    value={skillTarget}
                    onChange={(event) => setSkillTarget(event.target.value as 'global' | 'project')}
                  >
                    <option value="global">{t("tutti i progetti")}</option>
                    <option value="project">{t("solo questo progetto")}</option>
                  </select>
                  <button
                    className="primary"
                    onClick={() => void installSkill()}
                    disabled={skillBusy || !skillUrl.trim()}
                  >
                    {skillBusy ? t("Installo…") : t("Installa")}
                  </button>
                </div>
                <div className="setup-actions">
                  <button
                    className="ghost"
                    onClick={() => void window.charliecode.openSkillsDir('global')}
                  >
                    {t("Apri cartella skill")}</button>
                  <button
                    className="ghost"
                    onClick={() => void window.charliecode.openSkillsDir('project')}
                    disabled={!workspace}
                  >
                    {t("Skill del progetto")}</button>
                </div>
              </>
            )}

            {tab === 'language' && (
              <>
                <h3 id="set-language">{t('Lingua')}</h3>
                <p className="muted small">
                  {t('Scegli la lingua dell’interfaccia e delle risposte di Charlie. L’inglese è il predefinito; puoi cambiarla quando vuoi.')}
                </p>
                <div className="language-picker">
                  <label className="language-picker-label" htmlFor="settings-language">
                    {t("Lingua dell’interfaccia")}
                  </label>
                  <select
                    id="settings-language"
                    className="select language-select"
                    value={language}
                    onChange={(event) => {
                      const next = event.target.value as Language
                      if (next === language) return
                      sessionStorage.setItem('charliecode.reopen', 'settings')
                      void onChangeLanguage(next)
                    }}
                  >
                    {LANGUAGES.map((entry) => (
                      <option key={entry.value} value={entry.value}>
                        {entry.label}
                      </option>
                    ))}
                  </select>
                </div>
              </>
            )}

            {tab === 'voice' && (
              <>
                <h3 id="set-voice">{t("Voce")}</h3>
                <p className="muted small">
                  {t("Charlie legge ad alta voce un breve annuncio quando inizia un turno, quando lo finisce e quando serve un permesso. Usa le voci di sistema del computer: nessun audio lascia la macchina.")}
                </p>
                <div className="voice-settings">
                  <label className="provider-toggle small-toggle">
                    <input
                      type="checkbox"
                      checked={voiceEnabled}
                      onChange={(event) => {
                        const next = event.target.checked
                        setVoiceEnabled(next)
                        saveVoiceEnabled(next)
                      }}
                    />
                    <span>{t("Leggi ad alta voce gli annunci")}</span>
                  </label>
                  {!voiceSupported ? (
                    <p className="muted small">
                      {t("Questo computer non offre voci di sistema per la lettura ad alta voce.")}
                    </p>
                  ) : (
                    <>
                      <label className="language-picker-label" htmlFor="settings-voice">
                        {t("Voce di sistema")}
                      </label>
                      <select
                        id="settings-voice"
                        className="select language-select"
                        value={voiceURI}
                        onChange={(event) => {
                          setVoiceURI(event.target.value)
                          saveVoicePreference(event.target.value)
                        }}
                      >
                        <option value="">{t("Automatica")}</option>
                        {voices.map((voice) => (
                          <option key={voiceKey(voice)} value={voiceKey(voice)}>
                            {voice.name}
                            {voice.lang ? ` (${voice.lang})` : ''}
                          </option>
                        ))}
                      </select>
                      <div className="setup-actions">
                        <button
                          className="ghost"
                          onClick={() => {
                            speakText(t("Ciao, sono Charlie. Leggerò qui i miei annunci."), {
                              ...(voiceURI ? { voiceURI } : {})
                            })
                          }}
                        >
                          {t("Prova")}
                        </button>
                        <button className="ghost" onClick={() => stopSpeaking()}>
                          {t("Ferma")}
                        </button>
                      </div>
                    </>
                  )}
                </div>
              </>
            )}

            {tab === 'permissions' && (
              <>
                <h3 id="set-permissions">{t("Permessi automatici")}</h3>
                <p className="muted small">
                  {t("Tool e comandi che CharlieCode esegue senza chiedere. I tool di sola lettura partono già approvati; aggiungi un comando bash per approvare tutti i suoi figli, es.")}<code>git status</code>.
                </p>
                <div className="auto-approve">
                  <div className="auto-approve-group">
                    <div className="auto-approve-label">{t("Tool")}</div>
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
                        placeholder={t("es. write")}
                        value={newToolDraft}
                        onChange={(event) => setNewToolDraft(event.target.value)}
                        onKeyDown={(event) => {
                          if (event.key === 'Enter') void addAutoApprove()
                        }}
                      />
                      <button className="ghost" onClick={() => void addAutoApprove()}>
                        {t("Aggiungi")}</button>
                    </div>
                  </div>
                  <div className="auto-approve-group">
                    <div className="auto-approve-label">{t("Comandi bash")}</div>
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
                        placeholder={t("es. git status")}
                        value={newCommandDraft}
                        onChange={(event) => setNewCommandDraft(event.target.value)}
                        onKeyDown={(event) => {
                          if (event.key === 'Enter') void addAutoApprove(undefined, true)
                        }}
                      />
                      <button className="ghost" onClick={() => void addAutoApprove(undefined, true)}>
                        {t("Aggiungi")}</button>
                    </div>
                  </div>
                </div>
              </>
            )}

            {tab === 'instructions' && (
              <>
                <h3 id="set-instructions">{t("Istruzioni del progetto")}</h3>
                <p className="muted small">
                  {t("CharlieCode legge")}{' '}<code>AGENTS.md</code>, <code>CHARLIECODE.md</code> e{' '}
                  <code>CLAUDE.md</code> {t("dalla radice del progetto, più un")}{' '}<code>AGENTS.md</code>{' '}
                  {t("globale in")} <code>{info?.configDir ?? '~/.charliecode'}</code>.
                </p>
                <div className="setup-actions">
                  <button className="ghost" onClick={() => void window.charliecode.openGlobalAgents()}>
                    {t("Apri AGENTS.md globale")}</button>
                  <button className="ghost" onClick={() => void window.charliecode.openConfigDir()}>
                    {t("Apri cartella config")}</button>
                </div>
              </>
            )}

            <div className="drawer-foot">
              <span className="muted small">{t("CharlieCode v")}{info?.version ?? '—'}</span>
              <button className="ghost" disabled={updateCheck === 'checking'} onClick={onCheckUpdates}>
                {updateCheck === 'checking' ? t("Controllo…") : t("Controlla aggiornamenti")}
              </button>
              {updateCheck === 'current' && <span className="muted small">{t("Sei aggiornato.")}</span>}
              {updateCheck === 'unknown' && (
                <span className="muted small">{t("Controllo non riuscito: riprova più tardi.")}</span>
              )}
            </div>
          </div>
        </div>
      </div>
      {confirmTeam && (
        <ConfirmDialog
          title={t("Eliminare la squadra «{0}»?", [confirmTeam.name])}
          message={t("Gli agenti e i file .md usati solo da questa squadra vengono rimossi. L’operazione non si può annullare.")}
          onCancel={() => setConfirmTeam(null)}
          onConfirm={() => void removeTeam(confirmTeam)}
        />
      )}
    </div>
  )
}
