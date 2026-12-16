import { useCallback, useEffect, useState } from 'react'
import type { ProviderStatus, RoutersStatus } from '../../../shared/ipc'
import { ExternalCliPanel } from './ExternalCliPanel'
import { GuideBox } from './GuideBox'
import { LANGUAGES, type Language } from '../../../shared/i18n'
import { t } from '../i18n'

export type SetupPath = 'openrouter' | 'freellmapi' | 'local' | 'custom' | 'cli'
type Path = SetupPath

interface SetupWizardProps {
  providers: ProviderStatus[]
  language: Language
  onChangeLanguage: (language: Language) => Promise<void> | void
  onSetKey: (providerId: string, key: string) => Promise<void>
  onToggleProvider: (providerId: string, enabled: boolean) => Promise<void>
  onAddProvider: (payload: {
    id: string
    label: string
    baseUrl: string
    kind: 'direct' | 'router'
  }) => Promise<void>
  onClose: () => void
  /** Section to open first; the drawer's "Collega una CLI" lands on `cli`. */
  initialPath?: SetupPath
}

const PATHS: {
  id: Path
  label: string
  tag: string
  bestFor: string
  blurb: string
}[] = [
  {
    id: 'openrouter',
    label: 'OpenRouter',
    tag: t("consigliato per iniziare"),
    bestFor: t("Non hai ancora un modello e vuoi provare gratis"),
    blurb: t("Un’unica password (key) per provare tanti modelli, anche gratuiti. È la strada più semplice per la prima volta.")
  },
  {
    id: 'freellmapi',
    label: 'FreeLLMAPI',
    tag: 'locale',
    bestFor: t("Vuoi un router che raccoglie più servizi gratuiti"),
    blurb: t("Un piccolo programma sul tuo computer che mette insieme i fornitori gratuiti dietro una sola key.")
  },
  {
    id: 'local',
    label: 'Ollama / container',
    tag: t("sul tuo computer"),
    bestFor: t("Tieni tutto offline, nessun dato esce di casa"),
    blurb: t("Il modello gira dentro il tuo computer: serve un po’ di spazio e pazienza, ma nessun dato esce.")
  },
  {
    id: 'custom',
    label: 'API personalizzata',
    tag: 'avanzato',
    bestFor: t("Hai già un indirizzo e una key di un servizio"),
    blurb: t("Qualsiasi servizio compatibile: LM Studio, vLLM, un gateway aziendale o un altro fornitore.")
  },
  {
    id: 'cli',
    label: 'CLI esterna',
    tag: t("già installata"),
    bestFor: t("Hai già un programma come opencode o Claude Code"),
    blurb: t("Collega un programma che hai già installato: usa il suo accesso e non serve incollare nessuna chiave.")
  }
]

function CopyRow({ label, command }: { label: string; command: string }): React.JSX.Element {
  const [copied, setCopied] = useState(false)
  return (
    <div className="guide-copy">
      <span className="guide-copy-label">{label}</span>
      <div className="copy-row">
        <code>{command}</code>
        <button
          type="button"
          className="ghost small"
          onClick={() => {
            void navigator.clipboard.writeText(command)
            setCopied(true)
            setTimeout(() => setCopied(false), 1400)
          }}
        >
          {copied ? 'copiato ✓' : 'copia'}
        </button>
      </div>
      <span className="wizard-help-inline">
        {t("Incollalo nel Terminale (Mac) o nel Prompt dei comandi (Windows) e premi Invio.")}</span>
    </div>
  )
}

export function SetupWizard({
  providers,
  language,
  onChangeLanguage,
  onSetKey,
  onToggleProvider,
  onAddProvider,
  onClose,
  initialPath
}: SetupWizardProps): React.JSX.Element {
  const [path, setPath] = useState<Path>(initialPath ?? 'openrouter')
  const [routers, setRouters] = useState<RoutersStatus | null>(null)
  const [scanning, setScanning] = useState(false)
  const [keyDraft, setKeyDraft] = useState('')
  const [savingKey, setSavingKey] = useState(false)
  const [keyError, setKeyError] = useState<string | null>(null)
  const [custom, setCustom] = useState({ id: '', label: '', baseUrl: '', key: '' })
  const [customError, setCustomError] = useState<string | null>(null)
  const [savedNotice, setSavedNotice] = useState<string | null>(null)

  const scan = useCallback(async (): Promise<void> => {
    setScanning(true)
    try {
      // One probe, not two: the app-level refresh happens when the wizard closes.
      setRouters(await window.charliecode.routers())
    } finally {
      setScanning(false)
    }
  }, [])

  useEffect(() => {
    void scan()
  }, [scan])

  const openrouter = providers.find((provider) => provider.id === 'openrouter')
  const freellmapi = providers.find((provider) => provider.id === 'freellmapi')

  const saveKey = async (providerId: string, key: string): Promise<void> => {
    setSavingKey(true)
    setKeyError(null)
    setSavedNotice(null)
    try {
      await onSetKey(providerId, key)
      await onToggleProvider(providerId, true)
      setKeyDraft('')
      await scan()
      setSavedNotice(
        t("Fatto! Chiave salvata e provider acceso. Ora chiudi questa finestra: in alto vedrai i modelli disponibili.")
      )
    } catch (error) {
      setKeyError(error instanceof Error ? error.message : String(error))
    } finally {
      setSavingKey(false)
    }
  }

  const addCustom = async (): Promise<void> => {
    setCustomError(null)
    setSavedNotice(null)
    try {
      await onAddProvider({
        id: custom.id,
        label: custom.label,
        baseUrl: custom.baseUrl,
        kind: 'direct'
      })
      if (custom.key.trim())
        await onSetKey(
          custom.id.trim().toLowerCase().replace(/[^a-z0-9._-]/g, '-'),
          custom.key
        )
      setCustom({ id: '', label: '', baseUrl: '', key: '' })
      await scan()
      setSavedNotice(
        t("Provider aggiunto! Chiudi questa finestra e scegli il modello nella barra in alto.")
      )
    } catch (error) {
      setCustomError(error instanceof Error ? error.message : String(error))
    }
  }

  const connected = providers.filter((provider) => provider.enabled && provider.hasKey)

  return (
    <div className="overlay wizard-overlay">
      <div className="wizard wizard-guided" role="dialog" aria-modal="true" aria-label={t("Collega un modello")}>
        <header className="wizard-head">
          <div>
            <span className="tw-eyebrow">{t("Primo passo")}</span>
            <h2>{t("Collega un modello")}</h2>
            <p className="muted small">
              {t("Per rispondere, Charlie ha bisogno di un «cervello»: un modello di intelligenza artificiale. Scegli qui sotto dove prenderlo. Ti spiego ogni opzione con parole semplici: puoi anche cambiare strada più tardi, non è una scelta definitiva.")}</p>
          </div>
          <div className="wizard-head-side">
            <div className="tw-scope-switch" role="group" aria-label={t('Lingua')}>
              {LANGUAGES.map((entry) => (
                <button
                  key={entry.value}
                  type="button"
                  className={language === entry.value ? 'active' : ''}
                  aria-pressed={language === entry.value}
                  onClick={() => {
                    if (entry.value === language) return
                    sessionStorage.setItem('charliecode.reopen', 'wizard')
                    void onChangeLanguage(entry.value)
                  }}
                >
                  {entry.label}
                </button>
              ))}
            </div>
            <button className="ghost" onClick={onClose} title={t("Chiudi")} aria-label={t("Chiudi")}>
              ✕
            </button>
          </div>
        </header>

        <div className="wizard-body">
          <nav className="wizard-paths" aria-label={t("Modi per collegare un modello")}>
            <div className="setup-nav-guide">
              <strong>{t("Non sai quale scegliere?")}</strong>
              <p>
                {t("Se è la tua prima volta, parti da")}{' '}<strong>OpenRouter</strong>{t(": è gratuito e ti basta una password da copiare. Le altre strade vanno bene se sai già cosa stai cercando.")}</p>
            </div>
            {PATHS.map((entry) => (
              <button
                key={entry.id}
                type="button"
                className={`wizard-path ${path === entry.id ? 'active' : ''}`}
                onClick={() => {
                  setPath(entry.id)
                  // A key typed for OpenRouter must not follow the user into
                  // the FreeLLMAPI or custom form.
                  setKeyDraft('')
                  setKeyError(null)
                  setSavedNotice(null)
                }}
              >
                <span className="wizard-path-head">
                  <span>{entry.label}</span>
                  <span className={`wizard-tag ${entry.tag.split(' ')[0]}`}>{entry.tag}</span>
                </span>
                <span className="wizard-path-blurb">{entry.blurb}</span>
                <span className="wizard-path-for">Adatto se: {entry.bestFor}</span>
              </button>
            ))}
          </nav>

          <section className="wizard-panel">
            {savedNotice && <div className="wizard-saved">{savedNotice}</div>}

            {path === 'openrouter' && (
              <>
                <h3>OpenRouter — provare gratis in pochi minuti</h3>
                <GuideBox title={t("In parole semplici: che cosa stai per fare?")} glyph="✧">
                  <p>
                    <strong>OpenRouter</strong> {t("è un servizio che ti dà accesso a tanti modelli diversi con una sola password. La password si chiama")}<strong>key</strong> {t("e sembra una riga lunga di lettere e numeri: serve a dire «sono io». Non è codice e non serve capire come funziona. La salvo solo sul tuo computer e la uso solo verso OpenRouter.")}</p>
                  <p>
                    {t("Alcuni modelli sono gratis (spesso hanno il suffisso")}{' '}<code>:free</code>{t("): basta un account gratuito, senza carta di credito.")}</p>
                </GuideBox>
                <ol className="wizard-steps">
                  <li>
                    <strong>{t("Prima cosa:")}</strong> {t("clicca il pulsante qui sotto per aprire il sito di OpenRouter e crea un account (puoi usare Google o GitHub).")}</li>
                  <li>
                    <strong>Poi</strong> {t("vai nella pagina delle chiavi e premi per crearne una nuova. Copiala: inizia con")}<code>sk-or-v1-…</code>.
                  </li>
                  <li>
                    <strong>Infine</strong> {t("torna qui, incolla la key nel riquadro e premi «Salva e attiva». Se qualcosa non torna, leggi il messaggio rosso: ti dice cosa manca.")}</li>
                </ol>
                <div className="guide-actions">
                  <button
                    type="button"
                    className="primary"
                    onClick={() => void window.charliecode.openExternal('https://openrouter.ai/keys')}
                  >
                    {t("Apri openrouter.ai/keys ↗")}</button>
                  <button
                    type="button"
                    className="ghost"
                    onClick={() =>
                      void window.charliecode.openExternal('https://openrouter.ai/models?max_price=0')
                    }
                  >
                    {t("Guarda i modelli gratuiti ↗")}</button>
                </div>
                <label className="wizard-label" htmlFor="openrouter-key">
                  {t("Incolla qui la tua key")}</label>
                <p className="wizard-help">
                  {t("La trovi su")}{' '}<code>openrouter.ai/keys</code>{t(". Sembra una password lunga: non condividerla con nessuno.")}</p>
                <div className="key-row">
                  <input
                    id="openrouter-key"
                    type="password"
                    placeholder="sk-or-v1-…"
                    value={keyDraft}
                    onChange={(event) => setKeyDraft(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter' && keyDraft.trim()) void saveKey('openrouter', keyDraft)
                    }}
                  />
                  <button
                    className="primary"
                    disabled={!keyDraft.trim() || savingKey}
                    onClick={() => void saveKey('openrouter', keyDraft)}
                  >
                    {savingKey ? 'Salvo…' : t("Salva e attiva")}
                  </button>
                </div>
                <div className={`runtime-card ${openrouter?.enabled && openrouter?.hasKey ? 'ok' : ''}`}>
                  <div>
                    <strong>
                      {openrouter?.enabled && openrouter?.hasKey
                        ? t("OpenRouter è pronto")
                        : openrouter?.hasKey
                          ? t("Key salvata, provider da attivare")
                          : t("OpenRouter non ancora collegato")}
                    </strong>
                    <span className="muted small">
                      {' '}
                      · {openrouter?.hasKey ? t("key salvata ({0})", [openrouter.keyHint]) : t("nessuna key")} ·{' '}
                      {openrouter?.enabled ? 'acceso' : t("spento")}
                    </span>
                  </div>
                </div>
                {keyError && <div className="inline-error">{keyError}</div>}
              </>
            )}

            {path === 'freellmapi' && (
              <>
                <h3>{t("FreeLLMAPI — il router che sta sul tuo computer")}</h3>
                <GuideBox title={t("In parole semplici: che cos’è FreeLLMAPI?")} glyph="✧">
                  <p>
                    {t("Un")}{' '}<strong>router</strong> {t("è come un centralino: tu gli parli una volta sola e lui smista le richieste ai vari servizi gratuiti che hai collegato. FreeLLMAPI gira sul tuo computer e ti dà una sola password (la «unified key») da usare in CharlieCode. Non serve capire come funziona: basta seguire i passaggi.")}</p>
                </GuideBox>
                <ol className="wizard-steps">
                  <li>
                    <strong>{t("Controlla se è acceso")}</strong> {t("nel riquadro qui sotto. Se dice «Non in esecuzione» e vedi il pulsante «Scarica», scaricalo dal sito e installalo; se è installato ma spento, premi «Avvia».")}</li>
                  <li>
                    <strong>{t("Apri la sua dashboard")}</strong> {t("(la pagina di controllo che si apre nel browser) e aggiungi lì le key dei servizi gratuiti che vuoi usare.")}</li>
                  <li>
                    <strong>{t("Copia la unified key")}</strong> {t("dalla dashboard, incollala qui sotto e premi «Salva».")}</li>
                </ol>
                <div className={`runtime-card ${routers?.freellmapi.running ? 'ok' : ''}`}>
                  <div>
                    <strong>
                      {routers?.freellmapi.running
                        ? t("FreeLLMAPI è in esecuzione")
                        : t("FreeLLMAPI non è in esecuzione")}
                    </strong>
                    <span className="muted small"> · {routers?.freellmapi.hint ?? 'verifica…'}</span>
                  </div>
                  <div className="runtime-actions">
                    {!routers?.freellmapi.running && routers?.freellmapi.installed && (
                      <button
                        type="button"
                        className="ghost small"
                        onClick={async () => {
                          await window.charliecode.launchRuntime('freellmapi')
                          setTimeout(() => void scan(), 1800)
                        }}
                      >
                        Avvia
                      </button>
                    )}
                    <button
                      type="button"
                      className="ghost small"
                      onClick={() => void scan()}
                      disabled={scanning}
                    >
                      {scanning ? 'Controllo…' : 'Riprova'}
                    </button>
                    {routers?.freellmapi.running && (
                      <button
                        type="button"
                        className="ghost small"
                        onClick={() => void window.charliecode.openExternal('http://127.0.0.1:31415')}
                      >
                        {t("Apri la dashboard ↗")}</button>
                    )}
                    {!routers?.freellmapi.installed && (
                      <button
                        type="button"
                        className="ghost small"
                        onClick={() => void window.charliecode.openExternal('https://freellmapi.com')}
                      >
                        Scarica FreeLLMAPI ↗
                      </button>
                    )}
                  </div>
                </div>

                <p className="wizard-help">
                  {t("FreeLLMAPI risponde all’indirizzo")}{' '}<code>127.0.0.1:31415</code> (versione desktop)
                  o <code>3001</code> {t("(Docker). Non devi scriverlo da nessuna parte: ci pensa CharlieCode.")}</p>
                <label className="wizard-label" htmlFor="freellmapi-key">
                  {t("Incolla qui la unified key di FreeLLMAPI")}</label>
                <div className="key-row">
                  <input
                    id="freellmapi-key"
                    type="password"
                    placeholder={t("unified key di FreeLLMAPI…")}
                    value={keyDraft}
                    onChange={(event) => setKeyDraft(event.target.value)}
                  />
                  <button
                    className="primary"
                    disabled={!keyDraft.trim() || savingKey}
                    onClick={() => void saveKey('freellmapi', keyDraft)}
                  >
                    {savingKey ? 'Salvo…' : t("Salva")}
                  </button>
                </div>
                <div className={`runtime-card ${freellmapi?.enabled && freellmapi?.hasKey ? 'ok' : ''}`}>
                  <div>
                    <strong>
                      {freellmapi?.enabled && freellmapi?.hasKey
                        ? t("FreeLLMAPI è pronto")
                        : t("FreeLLMAPI non ancora collegato")}
                    </strong>
                    <span className="muted small">
                      {' '}
                      · {freellmapi?.hasKey ? t("key salvata ({0})", [freellmapi.keyHint]) : t("nessuna key")}
                    </span>
                  </div>
                </div>
                {keyError && <div className="inline-error">{keyError}</div>}
              </>
            )}

            {path === 'local' && (
              <>
                <h3>{t("Ollama e container — il modello resta a casa tua")}</h3>
                <GuideBox title={t("In parole semplici: che cosa cambia qui?")} glyph="✧">
                  <p>
                    {t("Con questa strada il modello gira")}{' '}<strong>{t("sul tuo computer")}</strong>{t(": nessun dato esce e non serve una password. Il prezzo è che devi installare un programma e scaricare un modello (qualche volta pesa parecchi GB). Va bene se hai un computer recente e vuoi lavorare offline.")}</p>
                  <ol className="guide-steps">
                    <li>
                      <strong>{t("Scegli un programma:")}</strong> <strong>Ollama</strong> {t("è il più semplice da provare; in alternativa Docker o LM Studio.")}</li>
                    <li>
                      <strong>Installalo e avvialo.</strong> {t("Qui sotto trovi i comandi pronti: li copi e li incolli nel Terminale.")}</li>
                    <li>
                      <strong>{t("Torna qui e premi «Riprova»")}</strong>{t(": se Charlie lo trova, premi «Usa Ollama» e sei pronto.")}</li>
                  </ol>
                </GuideBox>
                <div className="runtime-card">
                  <div>
                    <strong>Ollama</strong>
                    <span className="muted small">
                      {' '}
                      · {routers?.ollama.running ? routers.ollama.hint : t("non in ascolto su 11434")}
                    </span>
                  </div>
                  <div className="runtime-actions">
                    {!routers?.ollama.running && (
                      <button
                        type="button"
                        className="ghost small"
                        onClick={async () => {
                          await window.charliecode.launchRuntime('ollama')
                          setTimeout(() => void scan(), 1800)
                        }}
                      >
                        Avvia Ollama
                      </button>
                    )}
                    {routers?.ollama.running && (
                      <button
                        type="button"
                        className="primary small"
                        onClick={() => void saveKey('ollama', 'ollama')}
                      >
                        Usa Ollama
                      </button>
                    )}
                    <button
                      type="button"
                      className="ghost small"
                      onClick={() => void scan()}
                      disabled={scanning}
                    >
                      {scanning ? 'Controllo…' : 'Riprova'}
                    </button>
                  </div>
                </div>

                {routers && routers.detected.length > 0 ? (
                  <div className="detected-list">
                    <p className="muted small">{t("Ho trovato questi programmi accesi sul tuo computer:")}</p>
                    {routers.detected.map((entry) => (
                      <div key={entry.id} className="detected">
                        <span className="detected-label">{entry.label}</span>
                        <code>{entry.baseUrl}</code>
                        <span className="muted small">{entry.models ?? '?'} {t("modelli")}</span>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="muted small">
                    {t("Per ora non ho trovato nessun programma locale acceso. Scegli una delle strade qui sotto.")}</p>
                )}

                <h4>Comandi pronti (copia e incolla)</h4>
                <CopyRow
                  label={t("Ollama su Mac, con il programma Homebrew: installa Ollama, avvialo e scarica un modello.")}
                  command={t("brew install ollama && ollama serve && ollama pull qwen3:8b")}
                />
                <CopyRow
                  label={t("Ollama con Docker: avvia Ollama in un contenitore.")}
                  command="docker run -d --name ollama -p 11434:11434 -v ollama:/root/.ollama ollama/ollama"
                />
                <CopyRow
                  label={t("vLLM con Docker (serve una GPU NVIDIA): avvia un modello compatibile.")}
                  command="docker run --gpus all -p 8000:8000 vllm/vllm-openai:latest --model Qwen/Qwen3-8B"
                />
                <p className="wizard-help">
                  Docker: {routers?.docker ? 'rilevato ✓' : t("non rilevato")}{t(". Dopo l’avvio, premi «Riprova»: se il programma non compare da solo, aggiungi il suo indirizzo (per esempio")}<code>http://localhost:11434/v1</code>) nella scheda «API personalizzata».
                </p>
              </>
            )}

            {path === 'custom' && (
              <>
                <h3>{t("API personalizzata — per chi ha già un indirizzo")}</h3>
                <GuideBox title={t("In parole semplici: quando serve questa scheda?")} glyph="✧">
                  <p>
                    {t("Scegli questa strada se un servizio ti ha dato un")}{' '}<strong>indirizzo</strong>{' '}
                    {t("(spesso finisce con")}{' '}<code>/v1</code>{t(") e, forse, una")}{' '}<strong>password</strong>{' '}
                    {t("(API key). Per esempio LM Studio sul tuo computer, un server aziendale o un altro fornitore compatibile. Se non hai un indirizzo, torna su OpenRouter: è più semplice.")}</p>
                  <p>
                    {t("Compila i quattro riquadri qui sotto. Solo i primi tre sono obbligatori: se usi un programma sul tuo computer, la password spesso non serve.")}</p>
                </GuideBox>
                <div className="setup-fields">
                  <label className="wizard-field">
                    <span>{t("1. Nome che vedrai nell’app")}</span>
                    <input
                      placeholder={t("Es. LM Studio, il mio server…")}
                      value={custom.label}
                      onChange={(event) => setCustom({ ...custom, label: event.target.value })}
                    />
                    <small className="wizard-help-inline">
                      {t("Un nome qualsiasi per riconoscerlo nell’elenco dei modelli.")}</small>
                  </label>
                  <label className="wizard-field">
                    <span>2. Sigla breve, senza spazi</span>
                    <input
                      placeholder="Es. lmstudio"
                      value={custom.id}
                      onChange={(event) => setCustom({ ...custom, id: event.target.value })}
                    />
                    <small className="wizard-help-inline">
                      {t("Serve solo a CharlieCode come etichetta interna: lettere minuscole, numeri, trattino. Es.")}<code>lmstudio</code> o <code>{t("mio-server")}</code>.
                    </small>
                  </label>
                  <label className="wizard-field">
                    <span>{t("3. Indirizzo del servizio (di solito finisce con /v1)")}</span>
                    <input
                      placeholder="Es. http://localhost:1234/v1"
                      value={custom.baseUrl}
                      onChange={(event) => setCustom({ ...custom, baseUrl: event.target.value })}
                    />
                    <small className="wizard-help-inline">
                      {t("È l’indirizzo che trovi nel programma o nella documentazione del servizio. Deve iniziare con")}<code>http://</code> o <code>https://</code>.
                    </small>
                  </label>
                  <label className="wizard-field">
                    <span>4. Password / API key (facoltativa)</span>
                    <input
                      type="password"
                      placeholder={t("Lascia vuoto se non c’è")}
                      value={custom.key}
                      onChange={(event) => setCustom({ ...custom, key: event.target.value })}
                    />
                    <small className="wizard-help-inline">
                      {t("Se il servizio te l’ha data, incollala qui: resta solo sul tuo computer.")}</small>
                  </label>
                </div>
                {customError && <div className="inline-error">{customError}</div>}
                <div className="guide-actions">
                  <button
                    type="button"
                    className="primary"
                    disabled={!custom.id.trim() || !custom.baseUrl.trim()}
                    onClick={() => void addCustom()}
                  >
                    {t("Salva questo provider")}</button>
                  <span className="muted small">
                    {t("Dopo il salvataggio lo trovi acceso nella barra in alto.")}</span>
                </div>
              </>
            )}

            {path === 'cli' && (
              <>
                <GuideBox title={t("In parole semplici: che cos’è una CLI esterna?")} glyph="✧">
                  <p>
                    {t("Una")}{' '}<strong>CLI</strong> {t("è un programma che si usa da terminale, come")}{' '}
                    <em>opencode</em> o <em>Claude Code</em>{t(". Se ne hai già uno installato e funzionante sul computer, puoi collegarlo a CharlieCode: userà l’accesso che hai già fatto lì dentro, quindi")}<strong>{t("non devi incollare nessuna chiave")}</strong>.
                  </p>
                  <ol className="guide-steps">
                    <li>
                      <strong>{t("Scrivi il comando")}</strong> {t("con cui avvii il programma (per esempio")}{' '}
                      <code>opencode</code>{t(") nel riquadro «Collega una CLI» qui sotto.")}</li>
                    <li>
                      <strong>{t("Premi Cerca")}</strong>{t(": CharlieCode legge l’aiuto del programma e propone come collegarlo. Controlla la proposta e premi per salvare.")}</li>
                    <li>
                      <strong>Prova</strong> {t("con il pulsante di test: se risponde, è pronto. Se qualcosa non va, il messaggio dice esattamente quale comando è stato provato.")}</li>
                  </ol>
                </GuideBox>
                <ExternalCliPanel onClose={onClose} />
              </>
            )}
          </section>
        </div>

        <footer className="wizard-foot">
          <span className="muted small">
            {connected.length > 0
              ? t("Modelli collegati: {0}", [connected.map((provider) => provider.label).join(', ')])
              : t("Nessun modello collegato ancora: scegli una strada qui sopra.")}
          </span>
          <button className="ghost" onClick={onClose}>
            {t("Chiudi")}</button>
        </footer>
      </div>
    </div>
  )
}
