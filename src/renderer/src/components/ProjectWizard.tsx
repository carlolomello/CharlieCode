import { useCallback, useEffect, useMemo, useState } from 'react'
import type {
  OnboardingAnswers,
  OnboardingFacts,
  OnboardingPlan,
  OnboardingResult
} from '../../../shared/ipc'
import { GuideBox } from './GuideBox'
import { t } from '../i18n'

/**
 * The new-project wizard.
 *
 * It is also the first contact for people who do not write code, so every
 * step explains itself in plain words before asking anything. Tags are free
 * text chosen by the user, not a fixed list: the engine accepts any label and
 * only keeps known legacy ids mapped to their readable names. Nothing is
 * written until the final button, and the whole flow works offline.
 */

const SUMMARY_EXAMPLES = [
  t("La cartella dei miei documenti: voglio che Charlie mi aiuti a ordinarli e riassumerli."),
  t("Il sito del mio negozio: presentare i prodotti e raccogliere richieste dei clienti."),
  t("Un gestionale per gli appuntamenti del mio studio, con clienti e fatture."),
  t("Non lo so ancora: aiutami a capire cosa c’è dentro questa cartella.")
]

const TAG_SUGGESTIONS = [
  t("sito web"),
  t("app mobile"),
  t("gestione documenti"),
  'automazione',
  t("dati e grafici"),
  t("fatture e preventivi"),
  'grafica',
  t("test e verifiche")
]

const SUGGESTION_KEY = 'charliecode.onboarding.tags'

function readSuggestedTags(): string[] {
  try {
    const raw = window.localStorage.getItem(SUGGESTION_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw) as unknown
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === 'string') : []
  } catch {
    return []
  }
}

function writeSuggestedTags(tags: string[]): void {
  try {
    window.localStorage.setItem(SUGGESTION_KEY, JSON.stringify(tags))
  } catch {
    // Preference only.
  }
}

const STEPS = [
  { label: t("Il tuo progetto"), glyph: '▤' },
  { label: t("Istruzioni"), glyph: '✎' },
  { label: t("Procedure (skill)"), glyph: '✦' },
  { label: t("Fatto"), glyph: '✓' }
]

interface ProjectWizardProps {
  workspace: string
  onClose: (result?: OnboardingResult) => void
  /** Optional: the settings drawer re-reads skills and plugins when it opens. */
  onApplied?: () => Promise<void>
}

export function ProjectWizard({
  workspace,
  onClose,
  onApplied
}: ProjectWizardProps): React.JSX.Element {
  const [step, setStep] = useState(0)
  const [facts, setFacts] = useState<OnboardingFacts | null>(null)
  const [answers, setAnswers] = useState<OnboardingAnswers>({ summary: '', kinds: [] })
  const [tagDraft, setTagDraft] = useState('')
  const [personalTags, setPersonalTags] = useState<string[]>(() => readSuggestedTags())
  const [plan, setPlan] = useState<OnboardingPlan | null>(null)
  const [agentsText, setAgentsText] = useState('')
  const [writeAgents, setWriteAgents] = useState(true)
  const [skillIds, setSkillIds] = useState<string[]>([])
  const [autoApprove, setAutoApprove] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [result, setResult] = useState<OnboardingResult | null>(null)
  const [openBody, setOpenBody] = useState<string | null>(null)

  const projectName = workspace.split(/[\\/]/).filter(Boolean).pop() ?? t("progetto")

  const loadPreview = useCallback(
    async (next: OnboardingAnswers): Promise<boolean> => {
      setBusy(true)
      setError(null)
      try {
        const preview = await window.charliecode.onboardingPreview({
          workspace,
          answers: next
        })
        setPlan(preview)
        setAgentsText(preview.agentsMd)
        setSkillIds(preview.skills.map((skill) => skill.id))
        setAutoApprove(preview.autoApproveCommands)
        return true
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : String(cause))
        return false
      } finally {
        setBusy(false)
      }
    },
    [workspace]
  )

  useEffect(() => {
    let cancelled = false
    void (async () => {
      try {
        const next = await window.charliecode.onboardingFacts(workspace)
        if (cancelled) return
        setFacts(next)
        await loadPreview({ summary: '', kinds: [] })
      } catch (cause) {
        if (!cancelled) setError(cause instanceof Error ? cause.message : String(cause))
      }
    })()
    return () => {
      cancelled = true
    }
  }, [workspace, loadPreview])

  const addTag = (raw: string): void => {
    const parts = raw
      .split(',')
      .map((part) => part.trim().slice(0, 40))
      .filter(Boolean)
    if (parts.length === 0) return
    setAnswers((previous) => {
      const known = new Set(previous.kinds.map((tag) => tag.toLowerCase()))
      const fresh: string[] = []
      for (const part of parts) {
        const key = part.toLowerCase()
        if (known.has(key)) continue
        known.add(key)
        fresh.push(part)
      }
      return fresh.length > 0 ? { ...previous, kinds: [...previous.kinds, ...fresh] } : previous
    })
    // Suggestions the user actually chooses are remembered for the next project.
    const picked = parts.filter((part) => !personalTags.some((tag) => tag.toLowerCase() === part.toLowerCase()))
    if (picked.length > 0) {
      const next = [...picked, ...personalTags].slice(0, 8)
      writeSuggestedTags(next)
      setPersonalTags(next)
    }
    setTagDraft('')
  }

  const removeTag = (tag: string): void => {
    setAnswers((previous) => ({
      ...previous,
      kinds: previous.kinds.filter((entry) => entry !== tag)
    }))
  }

  const toggleSuggested = (tag: string): void => {
    if (answers.kinds.some((entry) => entry.toLowerCase() === tag.toLowerCase())) {
      removeTag(answers.kinds.find((entry) => entry.toLowerCase() === tag.toLowerCase()) ?? tag)
    } else {
      addTag(tag)
    }
  }

  const apply = async (): Promise<void> => {
    setBusy(true)
    setError(null)
    try {
      const applied = await window.charliecode.onboardingApply({
        workspace,
        apply: {
          answers,
          writeAgentsMd: writeAgents,
          agentsMd: agentsText,
          skillIds,
          autoApproveCommands: autoApprove
        }
      })
      setResult(applied)
      setStep(3)
      await onApplied?.()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
  }

  const skip = async (): Promise<void> => {
    try {
      await window.charliecode.onboardingSkip(workspace)
    } finally {
      onClose()
    }
  }

  const detected = useMemo(() => {
    if (!facts) return []
    const items: string[] = []
    if (facts.languages.length > 0) items.push(t("file in {0}", [facts.languages.join(', ')]))
    if (facts.packageManager) items.push(t("gestore pacchetti {0}", [facts.packageManager]))
    items.push(t("{0} file", [facts.files]))
    if (facts.isGit) items.push(t("cartella con cronologia git"))
    return items
  }, [facts])

  const suggestionList = useMemo(() => {
    const merged = [...personalTags, ...TAG_SUGGESTIONS]
    const seen = new Set<string>()
    return merged.filter((tag) => {
      const key = tag.toLowerCase()
      if (seen.has(key)) return false
      seen.add(key)
      return true
    }).slice(0, 10)
  }, [personalTags])

  return (
    <div className="overlay wizard-overlay">
      <div className="wizard wizard-guided" role="dialog" aria-modal="true" aria-label={t("Configurazione del progetto")}>
        <header className="wizard-head">
          <div>
            <span className="tw-eyebrow">{t("Wizard del progetto")}</span>
            <h2>{t("Prepariamo «")}{projectName}{t("» insieme")}</h2>
            <p className="muted small">
              {t("Ti spiego ogni passo con parole semplici. Puoi rispondere come parli, saltare quello che non ti va e cambiare tutto dopo.")}<strong>{t("Niente viene salvato senza il tuo OK.")}</strong>{' '}
              {t("Funziona anche senza un modello collegato.")}</p>
          </div>
          <button className="ghost" onClick={() => void skip()} title={t("Non ora, chiudi il wizard")}>
            ✕
          </button>
        </header>

        <ol className="wizard-progress">
          {STEPS.map((entry, index) => (
            <li key={entry.label} className={index === step ? 'active' : index < step ? 'done' : ''}>
              <span>{index < step ? '✓' : index + 1}</span>
              {entry.label}
            </li>
          ))}
        </ol>

        {error && <div className="message-error">{error}</div>}

        {step === 0 && (
          <div className="wizard-body wizard-form">
            <GuideBox title={t("Perché ti faccio queste domande?")} glyph="✧">
              <p>
                {t("CharlieCode non serve solo a chi scrive codice: può aiutarti con documenti, testi, siti, foto, organizzazione di una cartella e molto altro. Queste due risposte servono a dargli il contesto giusto, come faresti con una persona nuova che viene a lavorare con te.")}<strong>{t("Non è un esame:")}</strong> {t("rispondi con parole tue, anche una frase basta.")}</p>
            </GuideBox>

            <label className="wizard-label" htmlFor="wizard-summary">
              {t("1. In due righe, che cosa vuoi fare con questa cartella?")}</label>
            <p className="wizard-help">
              {t("Scrivilo come lo diresti a un amico. Se non lo sai ancora, scegli un esempio qui sotto e poi cambialo: serve solo a capire il contesto.")}</p>
            <textarea
              id="wizard-summary"
              rows={3}
              placeholder={t("Es. La cartella dei miei preventivi: voglio che Charlie mi aiuti a organizzarli e a prepararne di nuovi.")}
              value={answers.summary}
              onChange={(event) =>
                setAnswers((previous) => ({ ...previous, summary: event.target.value }))
              }
            />
            <div className="guide-example-row" aria-label={t("Esempi di descrizione")}>
              {SUMMARY_EXAMPLES.map((example) => (
                <button
                  key={example}
                  type="button"
                  className="guide-example-chip"
                  onClick={() => setAnswers((previous) => ({ ...previous, summary: example }))}
                >
                  {example}
                </button>
              ))}
            </div>

            <div className="tag-editor">
              <label className="wizard-label" htmlFor="wizard-tag">
                {t("2. Aggiungi qualche parola che descrive il progetto (tag)")}</label>
              <p className="wizard-help">
                {t("I tag sono parole tue: scrivine una, premi")}{' '}<strong>{t("Invio")}</strong> {t("o il pulsante")}{' '}
                <strong>{t("Aggiungi tag")}</strong>{t(". Vanno bene «fatture», «grafica», «studio», «sito del negozio», qualsiasi cosa. Servono a Charlie per capire meglio il contesto; puoi toglierli con ✕.")}</p>
              <div className="tag-input-row">
                <input
                  id="wizard-tag"
                  className="tag-input"
                  value={tagDraft}
                  maxLength={40}
                  placeholder={t("Scrivi un tag e premi Invio (es. fatture, grafica, sito del negozio…)")}
                  onChange={(event) => setTagDraft(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" || event.key === ',') {
                      event.preventDefault()
                      addTag(tagDraft)
                    }
                    if (event.key === "Backspace" && !tagDraft && answers.kinds.length > 0) {
                      removeTag(answers.kinds[answers.kinds.length - 1] as string)
                    }
                  }}
                />
                <button
                  type="button"
                  className="primary"
                  onClick={() => addTag(tagDraft)}
                  disabled={!tagDraft.trim()}
                >
                  {t("+ Aggiungi tag")}</button>
              </div>
              {answers.kinds.length > 0 && (
                <div className="tag-list" aria-label={t("Tag del progetto")}>
                  {answers.kinds.map((tag) => (
                    <span key={tag} className="tag-pill">
                      {tag}
                      <button
                        type="button"
                        onClick={() => removeTag(tag)}
                        title={t("Togli il tag «{0}»", [tag])}
                        aria-label={t("Togli il tag {0}", [tag])}
                      >
                        ✕
                      </button>
                    </span>
                  ))}
                </div>
              )}
              <div className="guide-suggestions">
                <span className="muted small">{t("Idee pronte — tocca per aggiungerle o toglierle:")}</span>
                <div className="guide-example-row">
                  {suggestionList.map((tag) => {
                    const active = answers.kinds.some(
                      (entry) => entry.toLowerCase() === tag.toLowerCase()
                    )
                    return (
                      <button
                        key={tag}
                        type="button"
                        className={`guide-example-chip ${active ? 'active' : ''}`}
                        onClick={() => toggleSuggested(tag)}
                        aria-pressed={active}
                      >
                        {active ? '✓ ' : '+ '}
                        {tag}
                      </button>
                    )
                  })}
                </div>
              </div>
            </div>

            {facts && (
              <GuideBox title={t("Cosa ho già trovato nella cartella")} glyph="🔎" tone="tip">
                <p>
                  {t("Ho dato un’occhiata senza modificare niente:")}{' '}{detected.join(' · ')}.
                  {facts.commands.length > 0 ? (
                    <>
                      {' '}
                      {t("Comandi che sembrano esistere:")}{' '}
                      {facts.commands.map((command, index) => (
                        <span key={command}>
                          {index > 0 ? ', ' : ''}
                          <code>{command}</code>
                        </span>
                      ))}
                      .
                    </>
                  ) : (
                    t(" Non ho trovato comandi da eseguire e va bene così: possiamo lavorare anche su testi e documenti.")
                  )}{' '}
                  {t("Non devi capire questi dettagli: li uso solo per prepararti un file di istruzioni realistico al passo successivo.")}</p>
              </GuideBox>
            )}
          </div>
        )}

        {step === 1 && plan && (
          <div className="wizard-body wizard-form">
            <GuideBox title={t("Che cos’è AGENTS.md e a cosa serve")} glyph="✎">
              <p>
                <strong>AGENTS.md</strong> {t("è un semplice file di testo che sta nella cartella del progetto, come un foglietto di istruzioni appeso alla porta. Charlie lo legge all’inizio di ogni chat: così sa di cosa parla il progetto, quali comandi esistono e come vuoi che lavori. Non è codice e non serve saperlo scrivere in un linguaggio speciale: sono frasi normali in italiano.")}</p>
              <p>
                <strong>{t("Come si crea?")}</strong> {t("Puoi lasciarlo creare a me con il pulsante qui sotto, oppure crearlo a mano: apri la cartella del progetto, apri il Blocco note (Windows) o TextEdit (Mac), scrivi le istruzioni e salva il file con il nome esatto")}{' '}
                <code>AGENTS.md</code> {t("nella cartella del progetto. Il contenuto qui sotto è solo una proposta: modificalo come vuoi, come faresti con un appunto.")}</p>
            </GuideBox>

            <label className="provider-toggle wizard-check">
              <input
                type="checkbox"
                checked={writeAgents}
                onChange={(event) => setWriteAgents(event.target.checked)}
              />
              <span>
                <strong>{t("Scrivi questo file per me:")}</strong> <code>{plan.agentsMdPath}</code>
                <span className="wizard-help-inline">
                  {t("Se lo togli, non salvo il file e passo avanti lo stesso.")}</span>
              </span>
            </label>

            {plan.agentsMdExists && (
              <div className="banner warn small">
                {t("Esiste già un file di istruzioni in questa cartella. Non cancello niente: le righe nuove vengono aggiunte in fondo al testo che c’è già. Controlla qui sotto prima di confermare.")}</div>
            )}

            <label className="wizard-label" htmlFor="wizard-agents">
              {t("Cosa troverà scritto Charlie (puoi modificarlo come un normale appunto)")}</label>
            <textarea
              id="wizard-agents"
              className="wizard-editor"
              rows={16}
              value={agentsText}
              onChange={(event) => setAgentsText(event.target.value)}
              spellCheck={false}
            />
            <div className="wizard-inline-actions">
              <span className="muted small">
                {t("Contiene solo cose trovate davvero nella cartella: niente comandi inventati.")}</span>
              <button
                type="button"
                className="ghost small"
                onClick={() => setAgentsText(plan.agentsMd)}
                title={t("Rimetti il testo proposto dal wizard")}
              >
                {t("↺ Rimetti il testo proposto")}</button>
            </div>
          </div>
        )}

        {step === 2 && plan && (
          <div className="wizard-body wizard-form">
            <GuideBox title={t("Che cos’è una skill e come si crea")} glyph="✦">
              <p>
                {t("Una")}{' '}<strong>{t("skill")}</strong> {t("è una piccola istruzione riutilizzabile, come una ricetta incollata alla porta della cucina: per esempio «come controllare che il sito funzioni» oppure «come preparare un preventivo». Charlie non le legge tutte ogni volta: apre solo quella che serve in quel momento. Anche una skill è un semplice file di testo.")}</p>
              <p>
                <strong>{t("Come si crea?")}</strong> {t("Una skill vive in una cartella con il suo nome, dentro il progetto:")}<code>.charliecode/skills/nome-skill/SKILL.md</code> {t("(oppure in")}{' '}
                <code>~/.charliecode/skills/</code> {t("per averla in tutti i progetti). Il file inizia con il nome e una descrizione, poi ha i passi. Esempio:")}</p>
              <pre className="guide-code">{t("---\nname: prepara-preventivo\ndescription: Come preparare un preventivo per un cliente\n---\n\n# Preparare un preventivo\n\n1. Chiedi nome del cliente, servizi e importi.\n2. Prepara una tabella con voci, quantità e prezzi.\n3. Salva il file nella cartella preventivi.")}</pre>
              <p>
                {t("Puoi scrivere questo file a mano con un editor di testo, oppure usare le skill che ho preparato per te qui sotto. Le puoi rivedere e modificare anche dopo da")}{' '}
                <strong>{t("Impostazioni → Skill")}</strong>.
              </p>
            </GuideBox>

            <div className="wizard-label">{t("Scegli quali procedure salvare nel progetto")}</div>
            <div className="skills">
              {plan.skills.map((skill) => (
                <div key={skill.id} className={`skill ${skillIds.includes(skill.id) ? '' : 'off'}`}>
                  <div className="skill-head">
                    <label className="provider-toggle">
                      <input
                        type="checkbox"
                        checked={skillIds.includes(skill.id)}
                        onChange={(event) =>
                          setSkillIds((previous) =>
                            event.target.checked
                              ? [...previous, skill.id]
                              : previous.filter((id) => id !== skill.id)
                          )
                        }
                      />
                      <span>
                        <span className="skill-name">{skill.name}</span>
                        <span className="skill-desc">{skill.description}</span>
                      </span>
                    </label>
                    <div className="skill-actions">
                      <span className={`skill-source ${skill.origin === 'catalog' ? 'project' : ''}`}>
                        {skill.origin === 'catalog' ? t("modello pronto") : t("generata dai tuoi comandi")}
                      </span>
                      <button
                        type="button"
                        className="ghost small"
                        onClick={() => setOpenBody(openBody === skill.id ? null : skill.id)}
                      >
                        {openBody === skill.id ? t("nascondi testo") : t("leggi il testo")}
                      </button>
                    </div>
                  </div>
                  {skill.warnings.length > 0 && (
                    <div className="skill-warn">
                      {t("contiene comandi da controllare prima di usarla:")}{' '}{skill.warnings.join(', ')}
                    </div>
                  )}
                  {openBody === skill.id && <pre className="skill-body">{skill.body}</pre>}
                </div>
              ))}
              {plan.skills.length === 0 && (
                <p className="muted small">
                  {t("Per questa cartella non ho trovato procedure utili da proporre: meglio niente che riempire il progetto di cose inutili. Potrai crearne una quando vuoi da Impostazioni → Skill o scrivendo un file")}<code>SKILL.md</code>.
                </p>
              )}
            </div>

            {plan.autoApproveCommands.length > 0 && (
              <div className="wizard-auto">
                <div className="wizard-label">{t("Permessi automatici (facoltativo)")}</div>
                <p className="wizard-help">
                  {t("Quando Charlie deve controllare che tutto funzioni, di solito ti chiede il permesso prima di lanciare un comando. Spuntando qui un comando gli permetti di eseguirlo senza chiedere ogni volta. Sono solo controlli di verifica, non scrivono file: puoi togliere la spunta a quelli che non ti convincono e cambiare idea in seguito da")}<strong>{t("Impostazioni → Permessi")}</strong>.
                </p>
                {plan.autoApproveCommands.map((prefix) => (
                  <label key={prefix} className="provider-toggle small-toggle">
                    <input
                      type="checkbox"
                      checked={autoApprove.includes(prefix)}
                      onChange={(event) =>
                        setAutoApprove((previous) =>
                          event.target.checked
                            ? [...previous, prefix]
                            : previous.filter((entry) => entry !== prefix)
                        )
                      }
                    />
                    <span>
                      <code>{prefix}</code>
                    </span>
                  </label>
                ))}
              </div>
            )}
          </div>
        )}

        {step === 3 && result && (
          <div className="wizard-body wizard-form">
            <GuideBox title={t("Fatto! Ecco cosa succede adesso")} glyph="✓" tone="tip">
              <p>
                {t("Ho salvato quello che hai scelto nella cartella «")}{projectName}{t("». Da adesso Charlie legge le istruzioni di questo progetto a ogni chat e apre le skill solo quando gli servono. Puoi cambiare tutto quando vuoi: i file sono semplici testi che puoi aprire con un editor, oppure tornare qui da Impostazioni → Progetto.")}</p>
            </GuideBox>

            <h3>{t("File creati o aggiornati")}</h3>
            {result.written.length > 0 ? (
              <ul className="wizard-list">
                {result.written.map((path) => (
                  <li key={path}>
                    <code>{path}</code>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="muted small">
                {t("Non ho scritto nessun file: avevi lasciato tutto deselezionato. Va bene lo stesso: potrai configurare il progetto più tardi.")}</p>
            )}
            {result.skipped.length > 0 && (
              <p className="muted small">{t("Saltate:")}{' '}{result.skipped.join(', ')}</p>
            )}
            {result.autoApprove.length > 0 && (
              <p className="muted small">
                {t("Comandi che Charlie può eseguire senza chiedere:")}{' '}{result.autoApprove.join(', ')}.
              </p>
            )}

            <GuideBox title={t("Prova subito: i primi tre passi nella chat")} glyph="✍">
              <ol className="guide-steps">
                <li>
                  {t("Scrivi in basso nella chat cosa vuoi ottenere, con le tue parole. Esempio: «Guarda cosa c’è in questa cartella e dimmi da dove possiamo partire».")}</li>
                <li>
                  {t("Se vuoi solo un consiglio, resta su")}{' '}<strong>{t("Piano")}</strong> {t("in alto. Quando sei d’accordo, passa a")}<strong>{t("Costruisci")}</strong> {t("(o premi «Esegui il piano»): Charlie propone le modifiche e ti chiede il permesso prima di applicarle.")}</li>
                <li>
                  {t("Per lavori grandi, apri il selettore squadra in alto e premi «Gestisci squadre…»: ti spiego passo passo come aggiungere aiutanti. Se ti perdi, riapri la «Guida rapida» dalla barra a sinistra.")}</li>
              </ol>
            </GuideBox>
          </div>
        )}

        <footer className="wizard-foot">
          {step < 3 ? (
            <button className="ghost" onClick={() => void skip()} title={t("Chiudi senza salvare")}>
              {t("Non ora")}</button>
          ) : (
            <span />
          )}
          <div className="wizard-nav">
            {step > 0 && step < 3 && (
              <button className="ghost" onClick={() => setStep(step - 1)} disabled={busy}>
                {t("← Indietro")}</button>
            )}
            {step === 0 && (
              <button
                className="primary"
                onClick={() => {
                  void loadPreview(answers).then((ok) => {
                    if (ok) setStep(1)
                  })
                }}
                disabled={busy}
              >
                {busy ? t("Preparo le istruzioni…") : t("Continua →")}
              </button>
            )}
            {step === 1 && (
              <button className="primary" onClick={() => setStep(2)} disabled={busy}>
                {t("Continua → Le procedure")}</button>
            )}
            {step === 2 && (
              <button className="primary" onClick={() => void apply()} disabled={busy}>
                {busy ? t("Salvo nel progetto…") : t("Salva nel progetto")}
              </button>
            )}
            {step === 3 && (
              <button className="primary" onClick={() => onClose(result ?? undefined)}>
                {t("Chiudi e inizia")}</button>
            )}
          </div>
        </footer>
      </div>
    </div>
  )
}
