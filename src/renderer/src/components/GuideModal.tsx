import { GuideBox } from './GuideBox'
import { t } from '../i18n'

/**
 * The quick tour of the whole app.
 *
 * It sits one click away (sidebar and empty chat) and explains every part in
 * the same words a patient friend would use: what a project is, why a model is
 * needed, when to use Plan or Build, what a team and a skill do, and where the
 * settings are. No step assumes the reader is a developer.
 */

const STEPS: {
  glyph: string
  title: string
  what: string
  how: string
  example: string
}[] = [
  {
    glyph: '▤',
    title: t("1 · Il progetto è una cartella"),
    what:
      t("Un progetto è semplicemente una cartella del tuo computer. CharlieCode ci lavora dentro: legge i file, ti mostra cosa cambierebbe e scrive solo dopo il tuo permesso. Va bene anche una cartella di documenti, foto, appunti o un sito: non deve per forza contenere codice."),
    how:
      t("Premi «Nuovo progetto» a sinistra e scegli la cartella. La prima volta ti guido io con il wizard: ti chiedo in due righe cosa vuoi fare, ti propongo un file di istruzioni (AGENTS.md) e qualche procedura pronta (skill). Puoi aprire più progetti e passare dall’uno all’altro quando vuoi."),
    example: t("Esempio: scegli la cartella del tuo negozio e scrivi «mi serve un sito per presentare i prodotti».")
  },
  {
    glyph: '◈',
    title: t("2 · Il modello è il cervello di Charlie"),
    what:
      t("Per rispondere e lavorare, Charlie ha bisogno di un modello di intelligenza artificiale. Un «provider» è il servizio che te lo dà (per esempio OpenRouter o FreeLLMAPI), la «chiave» è la password che ti identifica, e il «modello» è il tipo di cervello che usi. Non devi capire come funzionano: ti basta scegliere una strada."),
    how:
      t("Da «Collega un modello» puoi partire gratis con OpenRouter, usare un router locale come FreeLLMAPI, un modello sul tuo computer con Ollama, un’API qualsiasi o una CLI già installata. Ogni strada ha la sua guida passo passo. La chiave resta solo sul tuo computer."),
    example: t("Esempio per iniziare senza spendere: OpenRouter → crea una key gratuita → incollala nel wizard.")
  },
  {
    glyph: '✍',
    title: t("3 · La chat: chiedi come parli"),
    what:
      t("Nella chat scrivi quello che vuoi ottenere, con il tuo linguaggio. Non servono comandi speciali: Charlie legge il progetto e propone cosa fare. Se alleghi un file o un’immagine, li guarda; se deve toccare qualcosa, prima ti mostra il cambiamento (il «diff») e ti chiede il permesso."),
    how:
      t("Scrivi nel riquadro in basso e premi Invio (Shift+Invio va a capo). Sotto il riquadro puoi allegare immagini o documenti. Se non sai da dove iniziare, premi una delle idee pronte nella schermata iniziale. Tutte le chat restano salvate nella barra a sinistra, divise per progetto."),
    example: t("Esempio: «Leggi i file di questa cartella e dimmi cosa contiene» oppure «prepara un riepilogo di questi documenti».")
  },
  {
    glyph: '◐',
    title: t("4 · Piano o Costruisci: decidere o fare"),
    what:
      t("In alto trovi due pulsanti: «Piano» e «Costruisci». Piano serve a pensare: Charlie esplora, legge e propone un piano, senza modificare niente. Costruisci serve a fare: Charlie può scrivere file ed eseguire comandi, sempre chiedendoti il permesso per le azioni importanti."),
    how:
      t("Se non sei sicuro, parti da Piano: leggi il piano e poi premi «Esegui il piano» (oppure passa a Costruisci). Le modifiche ai file si vedono con «Modifiche», il contenuto del progetto con «Pannello». Puoi cambiare idea in qualsiasi momento."),
    example: t("Esempio: in Piano chiedi «come organizzeresti la cartella?»; poi in Costruisci «fallo» e approva le modifiche.")
  },
  {
    glyph: '⬡',
    title: t("5 · La squadra: più aiutanti per Charlie"),
    what:
      t("Una squadra è un gruppo di aiutanti a cui Charlie può passare un pezzo di lavoro: per esempio uno che cerca informazioni, uno che scrive, uno che controlla. Ogni aiutante ha un nome, un mestiere, le sue istruzioni e, se vuoi, un modello diverso. Non è obbligatoria: la usi solo quando il lavoro è grande o ti serve un aiuto in più."),
    how:
      t("Dal selettore in alto scegli la squadra e premi «Squadra» quando vuoi che Charlie divida il lavoro; oppure in chat chiedi di usare un certo aiutante. Dal menu del selettore premi «Gestisci squadre…» (o da Impostazioni → Progetto) per costruire la squadra con il wizard, aggiungere gli aiutanti, scegliere le loro istruzioni e la loro mascotte."),
    example: t("Esempio: una squadra «Casa» con «Ricercatore» e «Redattore» per i tuoi documenti.")
  },
  {
    glyph: '✦',
    title: t("6 · Skill e AGENTS.md: le istruzioni di casa"),
    what:
      t("AGENTS.md è un foglio di istruzioni nella cartella del progetto: Charlie lo legge all’inizio di ogni chat. Una skill è una piccola ricetta riutilizzabile (per esempio «come preparare un preventivo») che Charlie apre solo quando serve. Sono entrambi semplici file di testo: li puoi leggere e modificare con qualsiasi editor."),
    how:
      t("AGENTS.md si crea da solo con il wizard del progetto, oppure a mano nella cartella del progetto. Una skill vive in .charliecode/skills/nome/SKILL.md dentro il progetto (o in ~/.charliecode/skills per tutti i progetti): contiene un titolo, una descrizione e i passi. Da Impostazioni → Skill puoi vederle, installarle da un link o aprire la cartella; dal wizard squadra puoi scegliere quali mostra a ciascun aiutante."),
    example: t("Esempio di skill: «prepara-preventivo» — descrive come impaginare un preventivo dal tuo modello.")
  },
  {
    glyph: '⛨',
    title: t("7 · Permessi: tu decidi quando Charlie può fare"),
    what:
      t("Alcune azioni possono cambiare il tuo computer: scrivere un file, eseguire un comando. Charlie chiede sempre il permesso e ti mostra cosa vuole fare. Puoi permetterlo una volta, sempre per quel tipo di azione, oppure dire no."),
    how:
      t("Il riquadro che compare in chat ti spiega cosa sta per succedere. In Impostazioni → Permessi vedi e cambi le azioni permesse automaticamente; in Impostazioni → Progetto controlli la memoria del progetto e le squadre. Puoi cambiare tutto quando vuoi."),
    example: t("Esempio: «Sì, esegui questo controllo di sola lettura ogni volta» per i test del progetto.")
  },
  {
    glyph: '⚙',
    title: t("8 · Impostazioni e aiuto"),
    what:
      t("Da «Impostazioni» (in basso a sinistra) gestisci tutto: modelli e chiavi, progetto, istruzioni, plugin, skill e permessi. Ogni sezione ha un’etichetta che dice a cosa serve, e il pulsante «Controlla aggiornamenti» aggiorna l’app."),
    how:
      t("Se ti blocchi, riapri questa guida dal pulsante «Guida rapida» nella barra a sinistra. Nel wizard del progetto e in quelli di modello e squadra trovi sempre una scatola «Come funziona» con le stesse spiegazioni semplici. Non puoi rompere niente: ogni modifica chiede conferma e si può annullare."),
    example: t("Percorso consigliato per iniziare: progetto → modello → chiedi in chat → crea una squadra quando serve.")
  }
]

export function GuideModal({
  onClose,
  hasWorkspace,
  hasModel
}: {
  onClose: () => void
  hasWorkspace: boolean
  hasModel: boolean
}): React.JSX.Element {
  return (
    <div className="overlay guide-overlay" onClick={onClose}>
      <div
        className="guide-modal"
        role="dialog"
        aria-modal="true"
        aria-label={t("Guida rapida di CharlieCode")}
        onClick={(event) => event.stopPropagation()}
      >
        <header className="guide-modal-head">
          <div>
            <span className="tw-eyebrow">{t("Guida rapida")}</span>
            <h2>{t("CharlieCode spiegato semplice")}</h2>
            <p className="muted small">
              {t("Otto passi per usare l’app partendo da zero. Non serve essere uno sviluppatore: leggi con calma, prova, e torna qui quando vuoi.")}</p>
            <div className="guide-status">
              <span className={`guide-status-pill ${hasWorkspace ? 'ok' : ''}`}>
                {hasWorkspace ? t("✓ Cartella aperta") : t("○ Nessuna cartella aperta")}
              </span>
              <span className={`guide-status-pill ${hasModel ? 'ok' : ''}`}>
                {hasModel ? t("✓ Modello collegato") : t("○ Modello da collegare")}
              </span>
            </div>
          </div>
          <button className="ghost small" onClick={onClose} aria-label={t("Chiudi la guida")} title={t("Chiudi")}>
            ✕
          </button>
        </header>

        <div className="guide-modal-body">
          <GuideBox title={t("Come è fatta questa guida")} glyph="✧" tone="tip">
            <p>
              {t("Ogni scheda risponde a due domande:")}{' '}<strong>{t("a cosa serve")}</strong> e{' '}
              <strong>{t("come si fa")}</strong>{t(". Le scritte in piccolo sotto sono esempi concreti: puoi copiarli e adattarli ai tuoi file. Tieni questa guida aperta in una finestra e prova nell’altra.")}</p>
          </GuideBox>
          <div className="guide-grid">
            {STEPS.map((step) => (
              <article key={step.title} className="guide-card">
                <div className="guide-card-head">
                  <span className="guide-card-glyph" aria-hidden="true">
                    {step.glyph}
                  </span>
                  <h3>{step.title}</h3>
                </div>
                <p>
                  <strong>{t("A cosa serve.")}</strong> {step.what}
                </p>
                <p>
                  <strong>{t("Come si fa.")}</strong> {step.how}
                </p>
                <p className="guide-example">{step.example}</p>
              </article>
            ))}
          </div>
          <GuideBox title={t("Hai bisogno di aiuto dentro l’app?")} glyph="✎">
            <p>
              {t("Ogni wizard ha una scatola di spiegazione in cima. Il modello può anche leggere la configurazione di CharlieCode: in chat scrivi «configura CharlieCode per…» e ti guida con una proposta prima di applicare qualsiasi modifica.")}</p>
          </GuideBox>
        </div>

        <footer className="guide-modal-foot">
          <span className="muted small">{t("Puoi riaprire questa guida dal pulsante «Guida rapida».")}</span>
          <button className="primary" onClick={onClose}>
            {t("Ho capito, chiudi")}</button>
        </footer>
      </div>
    </div>
  )
}
