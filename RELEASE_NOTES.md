## Changes in 0.6.2

- **Limiti sul relay:** il relay ora limita i tentativi di collegamento (10 ogni 5 minuti per dispositivo, 5 per codice) e la registrazione di nuovi desktop (10 ogni ora). Oltre il limite risponde `429` con `Retry-After`; i contatori sono hash, nessun indirizzo IP in chiaro. Il relay aggiornato richiede la migrazione D1 `0003_rate_limits.sql` prima del deploy.
- **Difese in profondità:** il relay confronta hash e firme a tempo costante; sito e PWA ricevono una Content-Security-Policy restrittiva dal Worker; la finestra dell'app non ammette più script inline; i link a indirizzi locali aperti da un contenuto ora chiedono conferma invece di aprirsi da soli.

## Changes in 0.6.1

- **Correzioni di sicurezza:** la rimozione di skill e plugin ora risolve il percorso prima di controllarlo, quindi un percorso con `..` non può più cancellare cartelle fuori dalle cartelle dedicate. La scheda del codice accetta solo progetti aperti davvero, e un progetto può rientrare tra i recenti solo se esiste già o è quello di una chat salvata. Annullare una modifica chiede prima a git cosa è cambiato: un file tracciato non può essere cancellato dichiarandolo nuovo.

## Changes in 0.6.0

- **Codice QR di collegamento:** in **Impostazioni → Lavoro remoto** il link della PWA diventa anche un codice QR, disegnato sul computer. Inquadri col telefono e la PWA si apre già col codice inserito.
- **Voce di Charlie:** nuova sezione **Voce** nelle impostazioni. Charlie legge un breve annuncio quando inizia un turno, quando finisce (riuscito o no) e quando serve un permesso. Usa le voci di sistema del computer: nessuna chiave, nessun audio inviato. È spenta di default.
- **PWA installabile:** la PWA remota ha banner e guida di installazione (Chrome/Edge con un tocco, Safari/Firefox con le istruzioni), scorciatoia «Nuova chat» nel manifest e icona piena su iOS.
- **Avvisi sul telefono:** con un tocco sulla campanella della PWA ricevi una notifica quando un turno finisce o serve un permesso, anche ad app chiusa. La notifica non contiene testo: nessun messaggio, codice o diff lascia il desktop. Richiede i segreti push sul Worker (`node scripts/vapid.mjs` per generarli) e la migrazione D1 `0002_push.sql`; senza di essi l'interruttore non compare.

## Changes in 0.5.1

- **Ragionamento comprimibile:** il blocco «Ragionamento» ha ora una freccetta a chevron per comprimerlo ed espanderlo con un clic. Resta aperto mentre la CLI pensa e si richiude da solo a fine turno.

## Changes in 0.5.0

- **Lavoro remoto:** nuovo collegamento tra app desktop e PWA mobile tramite relay Cloudflare. In **Impostazioni → Lavoro remoto** attivi la connessione, scegli i progetti visibili dal telefono e generi un codice monouso di 6 cifre. Il desktop apre solo una connessione in uscita: nessuna porta aperta e nessun tunnel da installare.
- **PWA mobile:** apri `https://charliecode-remote.carlo-lomello.workers.dev/app/`, inserisci il codice e segui le chat in streaming, interrompi un turno e rispondi alle richieste di permesso. Il desktop resta l’unico posto dove girano modelli, chiavi API e codice; chat e diff non vengono salvati nel database.
- **Sicurezza remota:** sola lettura e piano di default. Per scrivere o eseguire comandi serve l’interruttore «Consenti modifiche da remoto» sul desktop; dalla PWA puoi solo consentire una volta o negare, e «Consenti sempre» resta sul computer. I telefoni collegati si revocano dalle impostazioni.
- **Messaggi CLI prima della risposta:** le righe di attività, i tool e i subagenti ora compaiono sopra la risposta finale, non più a cascata sotto. La risposta resta l’ultimo blocco del messaggio e mantiene il focus.
- **Sito vetrina:** pubblicata la pagina di presentazione su Cloudflare con funzionalità, download e sezione lavoro remoto.

## Changes in 0.4.3

- **No 10-minute cutoff on long reasoning:** external CLI workers no longer have a default 600-second timeout. A model that reasons for more than 10 minutes is no longer killed mid-work. If you want a limit, set **Timeout (seconds)** in the CLI profile; leave it empty for no limit.

## Changes in 0.4.2

- **Retry a failed answer:** when a model fails, the error message now has a **Riprova** button. It reruns the same request in the same chat, replaces the failed answer and restarts from the stored context up to the last user message, without duplicating your message. Works in projects and in free chat, with native models and CLI backends.

## Changes in 0.4.1

- **Reasoning after the logs:** in an assistant message the tool activity and subagent cards now come first, and the reasoning block sits at the bottom, so while the model thinks the answer is above and the reasoning is below the logs.
- **Mascots no longer cover the chat:** the working mascot (or the team scene while subagents run) moved from the overlay above the composer into the composer row, to the left of the **Ferma** button. The conversation text stays fully readable while Charlie reasons.

## Changes in 0.4.0

- **Free chat (no project needed):** the sidebar now has a **Chat libera** section with its own history, like a normal chat with an AI. It uses the usual model picker and effort control, and it never mixes with project chats. In free chat the agent sees the CharlieCode base files (global skills, plugins, agents, teams, routing and config); `credentials.json` stays off-limits.
- **Install a skill from a link:** new `skill_install` tool. Ask for example “installa questa skill: https://…” and Charlie clones the repository into the global skills folder, checks for `SKILL.md` and asks permission first. It shows the install card like any other tool.
- **Dedicated prompt and session flag:** free-chat sessions are marked `chatOnly`, get a prompt tailored to a general assistant with the base files, and work with native models and CLI backends.

## Changes in 0.3.6

- **Team instructions:** every team now has an **Instructions for the team** section in the team wizard. Write the work order there (for example analysts first for requirements and feasibility, then the architect to split the work into tasks, then the developers in parallel) and Charlie follows it when it coordinates that team. A one-click template inserts this workflow, and the text is saved as `.charliecode/teams/<id>.md` so you can edit it in any editor.
- **Team brief reaches every backend:** the active team's instructions are added to the system prompt of native models and CLI turns, and to the CLI team planner, so the orchestration order is respected whichever model runs the lead.
- **Self-knowledge updated:** Charlie knows the `instructions: teams/<id>.md` field and the team instructions location, so it can create or edit a team brief when asked.

## Changes in 0.3.5

- **Eleven languages with a picklist:** the language switch in the setup wizard and **Settings → Language** is now a picklist with English, Italiano, Español, Français, Deutsch, Português, Nederlands, Polski, Русский, 日本語 and 简体中文. The choice applies to the UI, setup wizard, settings, native menu, dialogs and agent replies.
- **Complete localization:** wrapped the remaining labels, headings, descriptions, placeholders, aria labels, tooltips and error messages in the renderer, engine and main process; fixed mixed English/Italian text in both languages (for example “Impostazioni”, “Permessi”, “Controlla aggiornamenti”, “Piano”, “Costruisci”, “Ferma”) and corrected ambiguous English and translated labels.
- **Quality pass on translations:** regenerated the nine additional language dictionaries from the corrected English source, with placeholder and formatting checks, and added localized date/time formatting.

CharlieCode is a desktop coding agent with a multi-agent engine: it reads your project, proposes diffs before writing, runs subagents in parallel and asks permission for anything destructive. Plan mode is read-only; build mode applies changes.

## Download

| Platform | File |
| --- | --- |
| macOS · Apple Silicon (M1–M4) | `CharlieCode-0.2.1-arm64.dmg` |
| macOS · Intel | `CharlieCode-0.2.1.dmg` |
| Windows · x64 | `CharlieCode-Setup-0.2.1.exe` |

No Apple Developer ID and no code signing certificate, so both platforms warn on first launch:

- **macOS** — right-click the app → **Open** → **Open**, or run `xattr -dr com.apple.quarantine /Applications/CharlieCode.app`
- **Windows** — SmartScreen → **More info** → **Run anyway**

## First run

1. The app starts empty on purpose: no provider, no key, no model.
2. **⚙ Provider e chiavi** → add a provider. A local router (FreeLLMAPI, LM Studio, any OpenAI-compatible `…/v1`) needs only its URL; a hosted one needs a key.
3. A router collapses to a single entry — **Automatico (il router sceglie il modello)** — and picks per request. Tick *mostra tutti i modelli del router* to choose by hand.
4. Open a project, then ask. **Plan** explores and reports; **Build** writes, always with a diff and a permission prompt.

## Changes in 0.3.4

- **English by default, Italiano on request:** all UI, setup wizard, settings, native menu and agent messages now come in English by default; the setup wizard and **Settings → Language** let you switch to Italiano and back.
- **Translated engine and main process:** engine prompts, tool messages, permission descriptions, CLI errors and main-process dialogs use the shared dictionary (`src/shared/translations.json`), with the chosen language synced from config.
- **README cleanup:** mixed Italian/English terms are unified to English.

## Changes in 0.3.3

- **Conferma prima di eliminare una squadra:** elimina squadra dal wizard e da Impostazioni → Progetto ora apre un dialogo nell’app con «Annulla» preimpostato; un clic accidentale non cancella più nulla. Il vecchio `window.confirm` non è affidabile nella finestra in sandbox.
- **Charlie conosce CharlieCode:** il prompt di sistema descrive ora architettura, funzioni, formati di squadre (`teams:`), skill (`SKILL.md`) e plugin dell’utente (`plugin.json` con istruzioni e comandi), così l’agente può creare squadre, skill e plugin ad hoc e modificarli al posto tuo. Lo stato attuale elenca anche le squadre configurate.

## Changes in 0.3.2

- **Ricerca web vera e gratuita:** nuovo strumento `web_search` (plugin Agent Reach, già attivo) che cerca sul web con DuckDuckGo senza account né chiave e restituisce titolo, URL ed estratto dei primi risultati. Charlie usa poi `fetch_url` per aprire le pagine utili e cita le fonti.
- **Idee pronte anche fuori dallo sviluppo:** nella squadra ci sono ora **Ricercatore web** (cerca, legge le pagine e riassume con fonti), **Foglio di calcolo** (crea CSV o Excel `.xlsx` e controlla i dati) e **Riassunto documenti** (legge i file e prepara una sintesi). Restano disponibili «Crea un agente da zero» e le idee per lo sviluppo.

## Changes in 0.3.1

- **Agente da zero nella squadra:** oltre alle idee pronte ora c’è il pulsante **Crea un agente da zero**, che apre subito la scheda vuota da compilare (nome, mestiere, istruzioni, skill e modello). Non serve partire da un preset.
- **Ruolo «Operativo» più chiaro:** il livello che può scrivere file ed eseguire comandi non si chiama più solo «Sviluppatore»: ora è **Operativo**, perché lo stesso ruolo va bene anche per chi crea fogli di calcolo, documenti o fa ricerca, non solo per il codice.

## Changes in 0.3.0

- **Wizard del progetto spiegato a tutti:** quattro passi guidati con parole semplici, pensati anche per chi non è sviluppatore e vuole usare CharlieCode per documenti, testi, siti o altro. Ogni domanda spiega perché viene fatta; «AGENTS.md», le skill e i permessi automatici sono spiegati con esempi e con le istruzioni per crearli anche a mano.
- **Tag liberi al posto delle tecnologie a scelta fissa:** nel primo passo descrivi il progetto con parole tue e aggiungi i tag che vuoi (scrivili e premi Invio, oppure togli quelli che non servono). Restano solo come suggerimenti facoltativi; nessuna categoria obbligatoria.
- **Wizard della squadra guidato passo per passo:** prima di creare una squadra, cosa sia una squadra e come si usa in chat; nella libreria, come scegliere tra progetto e globale; nella scheda dell’aiutante, cosa sono nome, mestiere, id, modello «eredita», skill, file `.md` di istruzioni e mascotte, con esempi di testo.
- **Collegare un modello senza sapere cosa sia una API:** la procedura guidata spiega in parole semplici OpenRouter, FreeLLMAPI, Ollama/container, API personalizzata e CLI esterna, con «Adatto se», passi numerati, esempi e stato della connessione. Anche il pannello delle CLI esterne ora parte da «che cos’è una CLI».
- **Guida rapida in tutta l’app:** nuovo pulsante «Guida rapida» nella sidebar e nella schermata iniziale, che apre «CharlieCode spiegato semplice»: otto schede (progetto, modello, chat, Piano/Build, squadra, skill e AGENTS.md, permessi, impostazioni) con «A cosa serve» e «Come si fa».
- **Schermata iniziale e impostazioni più accoglienti:** la chat vuota propone tre passi di benvenuto, esempi di richieste e spiegazioni per chi non programma; Impostazioni spiega provider, chiavi, modelli, squadre e come si crea una skill con un esempio di `SKILL.md`. Testi e anteprime seguono lo stile dell’app su ogni finestra.

## Changes in 0.2.1

- **Icona senza angoli bianchi:** il PNG dell’icona viene rasterizzato con il canvas di Electron, che conserva la trasparenza; gli angoli arrotondati non diventano più quadrati bianchi nel Dock, nel Finder e in Applicazioni. Rigenerate tutte le taglie `.icns`, `.ico` e `.png`.
- **Menu in alto a destra sempre dentro la finestra:** il selettore squadra e il selettore modello aprono ora il proprio pannello con coordinate calcolate e limitate alla finestra, fuori dai contenitori che li tagliavano. Il menu della squadra si allinea al bordo destro, quello del modello resta dentro lo schermo anche nel wizard e nelle impostazioni.
- **Topbar ordinata e responsive:** i controlli vanno a capo in sequenza e le azioni del progetto restano allineate a destra; i selettori si restringono senza tagliare i testi. Sotto i 760px il selettore squadra diventa un pannello in basso a tutta larghezza, e sotto i 560px anche il selettore modello.
- **Niente più testi tagliati:** i banner vanno a capo (comprese le URL lunghe) e la ✕ non copre più il testo; il messaggio del provider non ripete più due volte il nome; il footer della sidebar resta sempre visibile; la textarea del messaggio non cresce oltre la finestra.
- **Wizard squadra, impostazioni e pannelli laterali su finestre strette:** campi, textarea e selettori restano dentro il contenitore; sotto gli 860px i pannelli Modifiche e Pannello occupano l’intera finestra; anteprime e mascotte si ridimensionano senza uscire dallo schermo.

## Changes in 0.2.0

- **Squadre globali e squadre di progetto:** ogni squadra vive in un ambito esplicito. Le squadre **globali** stanno in `~/.charliecode/routing.yaml` e valgono in tutti i progetti; le squadre **di progetto** stanno in `.charliecode/routing.yaml` e compaiono solo quando apri quel progetto. I file di altri progetti non vengono mai letti, quindi le loro squadre restano nascoste.
- **Scegli la squadra prima o durante la chat:** nuovo selettore in barra (topbar) con le squadre del progetto e quelle globali separate; la scelta vale per il turno successivo e viene ricordata. «Automatica» usa la prima squadra attiva del progetto, poi quella globale.
- **Gestisci le squadre da Impostazioni e dal wizard:** il wizard ora apre una libreria con tutte le squadre, il loro ambito, gli agenti e l’anteprima delle mascotte. Da lì puoi creare una squadra nuova (progetto o globale), modificarla o eliminarla; in **Impostazioni → Progetto** ogni squadra ha i pulsanti **Modifica** ed **Elimina**. Eliminando una squadra si rimuovono anche i file `.md` degli agenti usati solo da lei.
- **Più squadre nello stesso file:** `routing.yaml` accetta ora una sezione `teams:` con più squadre nominate; il vecchio formato con `agents:` viene letto e migrato senza perdere nulla. Modificare una squadra non tocca le altre né i ruoli legacy.
- **Grafica futuristica su tutta l’app:** nuova pelle con aurora e griglia tecnica sullo sfondo, superfici in vetro, bordi e bagliori neon ciano/viola, bottoni e campi con glow, card che si illuminano al passaggio. Il wizard e il selettore squadra seguono lo stesso stile, con badge di ambito e animazioni disattivate con *reduce motion*.
- **Responsive:** layout adattato a finestre strette: il selettore squadra apre un pannello a tutta larghezza in basso, la libreria delle squadre passa a una colonna, header e footer del wizard si compattano e la sidebar si restringe senza perdere le chat.

## Changes in 0.1.0

- **Costruisci la squadra con un wizard visuale:** da **Impostazioni → Progetto → Squadra e routing** (o dal riquadro «La squadra di Charlie») si apre un percorso a due passi: panoramica della squadra e scheda del singolo agente. Ogni membro ha un nome, un id usato dal modello, un ruolo (Esploratore, Analista/Revisore, Sviluppatore), il suo modello, il livello di ragionamento, le skill consentite e un file `.md` di istruzioni.
- **Un modello per agente:** ogni membro può usare un modello nativo diverso (ChatGPT, Claude, Gemini, DeepSeek…) o una CLI esterna con il suo modello; il caposquadra (Charlie) ha il suo modello, salvato come predefinito per le nuove chat. Senza scelta l’agente eredita worker o modello predefinito, come prima.
- **Mascotte personalizzabile:** per ogni agente si sceglie carnagione, capelli, colore, accessorio, maglia e specie (umano o collega), con anteprima dal vivo. La stessa faccia compare nei ritratti del wizard, nel riquadro della squadra e accanto ai worker mentre lavorano.
- **Skill dedicate al singolo agente:** le skill spuntate nella scheda sono le uniche che quell’agente vede nel prompt e può caricare con il tool `skill`. Nessuna spunta = tutte le skill installate, come prima.
- **I file restano semplici:** il wizard scrive `.charliecode/routing.yaml` (sezione `agents:`), i file `.charliecode/agents/<id>.md` e conserva gli eventuali ruoli legacy `explorer`/`reviewer`/`implementer`. Tutto è modificabile a mano; gli agenti si scelgono in `task` passando il loro id (o il nome).
- **Il modello conosce la squadra:** il tool `task` elenca i membri disponibili con ruolo e skill, e il prompt di sistema descrive il file e il formato, così Charlie delega all’agente giusto.

## Changes in 0.0.9

- **Charlie senza barba, dappertutto:** la mascotte, la scena alla scrivania e la squadra usano lo stesso volto senza barba.
- **Una frusta vera:** manico corto avvolto in cuoio con pomolo e ghiera, corda lunga e tesa che si allunga sopra il team e schiocca con un lampo sulla punta.
- **Il menu dei modelli non finisce più dietro la mascotte:** la topbar ora sta sopra il contenuto scrollabile e il menu del modello ha uno sfondo pieno, non trasparente. I nomi dei gruppi restano leggibili mentre si scorre la lista.
- **Correzioni grafiche incluse:** via il filtro `pixelated` dallo SVG della mascotte (bordi morbidi come prima), il menu del modello non ha più uno spazio vuoto extra sotto il pulsante.

## Changes in 0.0.8

- **I plugin li scrivi tu:** oltre ai tre di base, un plugin è una cartella con `plugin.json` e `PLUGIN.md`, nel progetto (`.charliecode/plugins`) o per tutti i progetti (`~/.charliecode/plugins`). **⚙ Impostazioni → Plugin** crea il template, apre la cartella e installa da un repository git; ogni plugin ha il suo interruttore accanto a quelli di base e, spento, non lascia né prompt né tool.
- **Un plugin non esegue codice all’avvio:** dichiara istruzioni e comandi. Ogni comando diventa un tool `plugin_<plugin>_<comando>` che passa dallo stesso permesso di `bash` (allow once, allow always per prefisso, deny), con lo stesso timeout, lo stesso tetto di output e lo stesso pulsante di stop. Quello che può fare è scritto nel manifest e lo vedi prima di approvarlo.
- **Il testo entra nel prompt solo se il plugin è acceso,** con un tetto per plugin e uno totale; la richiesta attuale vince sempre sulle sue istruzioni, e il plugin del progetto batte quello globale con lo stesso nome.
- **Un manifest rotto non finge di funzionare:** compare nella lista con il motivo (JSON non valido, nessuna istruzione e nessun comando) e resta spento.
- **Chiave di configurazione separata:** i plugin dell’utente vivono in `config.plugins` come `user:<slug>`, così una cartella chiamata `memory` non può accendere o spegnere il plugin di memoria dell’app.
- **Sicurezza:** in modalità piano i comandi dei plugin non esistono; la rimozione cancella solo cartelle dentro `plugins/`, qualunque percorso arrivi dal renderer.

## Changes in 0.0.2

- **Una pelle nuova, morbida e sfumata:** il guscio non è più fatto di riquadri netti. Raggi generosi (8–28px, e pill per i bottoni), gradienti tenui, vetro sulle superfici sospese, ombre larghe e basse, una tipografia con più respiro: la stessa app, con meno spigoli. Il layer vive in `theme.css`, quindi si cambia senza toccare il resto del foglio di stile.
- **Impostazioni a sezioni:** il drawer non è più un'unica colonna di tutto. A sinistra quattro gruppi — **Connessioni**, **Progetto**, **Estensioni**, **Sicurezza** — e a destra solo il pannello scelto, con un sottotitolo che dice a cosa serve. Cercare un interruttore non è più uno scroll.
- **La mascotte è un cartone animato, non pixel:** Charlie è disegnato a curve (occhiali tondi, maglia con gradiente, respiro lento, riflesso sulle lenti). Quando un turno lancia subagenti torna il laboratorio: Charlie **schiocca la frusta** (animazione dedicata, con la scia) e ogni worker è seduto al suo posto con spalle, gomiti e mani sulla tastiera — non un busto rettangolare. Il team è misto per scelta: carnagioni, capelli e maglie diverse, un dettaglio a testa (catenina d'oro, fascia, bindi, cappello conico, turbante) e, quando la squadra cresce, un collega grigio arrivato da un altro pianeta. Mani, sudore e frusta hanno ritardi diversi per non sembrare un fotogramma fermo; con *reduce motion* si ferma tutto.
- **La squadra non muore più con un worker:** un worker che lancia un'eccezione (binario mancante, spawn rifiutato) non fa più rigettare l'intera ondata: chiude la sua card con il motivo vero e resta ritentabile dalla card.
- **Squadra contro le CLI single-instance:** quando una CLI non regge due processi (lock, istanza singola, store locale, porta occupata) la prima contesa viene riconosciuta, i lavori falliti vengono ripetuti **uno alla volta** sulle stesse card e il resto del turno continua in sequenza; l'avviso in chat dice perché è rallentato. Lo stesso gate serializza i subagenti CLI di un turno.
- **Il turno non si butta più via:** se i worker falliscono ma l'integrazione chiude il lavoro, la risposta resta quella del turno, con un avviso che riporta il primo errore reale al posto del vecchio "Tutti i worker della squadra sono falliti".
- **Correzioni incluse:** il tetto di output non è più fisso a 4096 token (seguiva già la finestra del modello, ma main lo riportava a 4096); gli id dei `fileWrite` sono progressivi invece di essere il percorso; **Stop** attende davvero la fine del turno e non lascia eventi orfani; il permesso di lettura degli appunti non viene più chiesto; la finestra si apre a 720px minimi invece di 980.

## Changes in 0.0.3

- **Nuova icona:** Charlie alla scrivania, disegnato in vettoriale coerente con la mascotte; rigenerate le icone per macOS (icns) e Windows (ico).
- **Barra di sistema su Windows/Linux:** la barra grigia di sistema è nascosta (`titleBarStyle: hidden` + overlay dei tre pulsanti), il topbar dell'app diventa la barra trascinabile su tutte le piattaforme.
- **Rimuovere un progetto dalla lista:** pulsante ✕ su hover nei progetti non attivi, solo dalla lista (cartella e chat restano intatte); il progetto aperto non è rimovibile.
- **Refactor del motore:** estratti in moduli dedicati la ricerca degli eseguibili (cli-discovery), le guardie di sicurezza dei tool (tool-safety) e la risoluzione dei path (tool-paths); il drawer impostazioni e gli handler CLI/turno di chat sono usciti dai due monoliti (App.tsx e main/index.ts). Nessun cambio di comportamento.
- **Frusta più lunga:** manico corto e corda allungata verso il team.


- **I modelli preferiti stanno in cima:** ogni riga del selettore ha una stella; i modelli stellati finiscono in un gruppo **Preferiti** sopra i provider, così su un router con centinaia di voci non bisogna cercare il modello di ogni giorno nella lista lunga. Le stelle restano tra un avvio e l'altro, e ricercare non le nasconde: i preferiti che corrispondono restano in cima ai risultati.
- **Il modello scelto sopravvive al riavvio:** il selettore ripartiva sempre dal predefinito del catalogo, quindi chiudere l'app buttava via il backend scelto. Ora l'ultimo modello usato viene rimesso al posto suo, e ogni CLI ricorda il proprio: tornando su opencode ritrovi il modello che le avevi assegnato, anche dopo aver usato nel frattempo un modello nativo.
- **La CLI ha un selettore, non un campo libero:** i modelli che una CLI ha elencato l'ultima volta viaggiano con il profilo, così il selettore accanto al modello è pieno già al primo disegno invece di mostrare una casella di testo in attesa della risposta della CLI (e resta pieno quando la CLI è lenta o non risponde). Se un modello scelto non è più nell'elenco resta comunque selezionabile.
- **Answers have room to finish:** the app capped every answer at 4096 tokens (2048 in chat), so a `write` that had to produce a whole file was cut mid-way, the tool call failed and the model looked unable to code — while the same model wrote the file fine in a CLI. The cap now follows the model's context window: 8192 tokens on a 32k window, 16384 on 128k, never below 2048.
- **Reasoning is sent in the provider's own dialect:** `reasoning_effort` is the OpenAI field, so on OpenRouter the effort you picked was ignored and the model answered at its default; and `max`, one of our levels, is not a value OpenAI-compatible endpoints accept. OpenRouter now gets `reasoning: { effort }`, the other providers get `reasoning_effort` with a valid level, and a model that does not advertise a level is never asked for it.
- **Big files can be read:** `read` refused any file over 400 KB even when the model asked for a window, which left it blind on large sources. A request with `offset`/`limit` is now honoured up to 20 MB, and a whole-file read says to read it in slices.
- **The update checks what it downloads:** the file is hashed and compared with the `sha256` digest GitHub computes for the asset at upload, and a mismatch is deleted before the installer sees it. The dialog also quotes the release notes, so you know what changed before saying yes, and when the macOS swap fails it offers the dmg it already downloaded instead of only a link.
- **A fresh HOME writes its config:** the first launch on a machine (or with a portable `CHARLIECODE_CONFIG_DIR`) where `~/.charliecode` does not exist yet used to fail on the rename with `ENOENT`. The write now creates its folder, so a first run is a first run.
- **The app updates itself:** at startup it asks this repository for the latest release, picks the installer for its own system (Apple Silicon, Intel, Windows) and — if it is newer than the build you are running — asks whether to update. *Aggiorna ora* downloads it and installs it: the dmg is mounted and the bundle replaced on macOS, the NSIS installer runs silently on Windows, and the app reopens updated. The download shows its progress in a banner; *Più tardi* is remembered for that build and asked again on the next one, while **Controlla aggiornamenti** at the bottom of the settings drawer asks on the spot and says whether you are up to date. The bundle an update replaces is kept as `CharlieCode.app.old` until the next launch has loaded, so a build that does not start can be restored by hand. Because the `v0.0.1` tag is rolling, "newer" also compares the asset's upload time with the build stamped into the app, so a rebuild of the same version is offered too. Offline is silent, and a failure links to the release page.
- **You can see what the CLI is doing:** a CLI turn used to show a single line — "sta scrivendo" — while the CLI ran commands, read files and edited them. Now the profile asks for the structured output its own help advertises (`--format json`, `--output-format stream-json`, `--json`) and every call becomes a row: the command, the path, the pattern, the status, the time and the first lines of the output. Profiles saved before this are repaired on the next turn, reading the subcommand's help (`opencode run --help`) when the flag lives there; the field is *Output strutturato* in the CLI panel. The same repair asks for the reasoning (`--thinking`) when the CLI's help documents it, so the wait before the first command is no longer silent.
- **The workshop works with a CLI:** a delegated worker (`task`, `subagent`, an `agent` with a description) opens its own card, so Charlie stands up with the whip while the CLI's subagents work. **Squadra auto** with a CLI now reads its plan from the answer text, so a JSON output stream no longer makes the plan unparsable and the turn falls back to a single process.
- **Retry one worker:** a failed subagent card now has its own ↻. It runs that worker again, with the same card, while the others keep working — no need to resend the whole request and pay for the workers that already succeeded. It only appears while the turn is running, because after the integration the parent answer would not know about the new work.
- **A subagent no longer ends the turn:** its completion reached the parent stream, so the transcript stopped saying the answer was still being written, the message was stamped with the worker's model and timings, and a worker error marked the whole turn as failed. A nested turn now reports only through its own card.
- **One worker at a time:** each subagent card has its own stop button, so a worker that is stuck no longer forces you to kill the whole turn (and the other workers with it). Stopping the turn still stops everything.
- **What a worker cost:** a card now reports its time and, when its backend says so, the tokens it spent, instead of a bare "ok".
- **Subagents:** the number of parallel `task` agents is now bounded (3 by default, `maxParallelSubagents` in `config.json`), and two of them never work on the same file: a task declares its files and waits for them. A subagent that fails before doing anything is retried once instead of losing the delegated work.
- **CLI sessions:** a profile with `--continue` keeps the conversation inside the CLI, so the next turn sends only the new request instead of the whole briefing. The record is per profile and workspace; if the CLI lost its session the turn is repeated with the full briefing, so nothing breaks after an update.
- **Squadra CLI:** the plan is shown and must be approved before any worker process starts, and each worker's text now streams into its own card instead of leaving it on "in corso".
- **Permissions:** the prompt names the subagent that asked, so three workers writing at once are no longer indistinguishable.
- **Earlier fixes in this line:** context always keeps the last request, tool sandbox for paths and symlinks, atomic config writes, cached catalog and throttled draft saves.

## Changes in 0.0.4

- **CLI esterne, prompt troppo lungo:** un turno diretto a opencode o a un'altra CLI non muore più con `spawn ENAMETOOLONG`. Il prompt viaggia sulla riga di comando solo quando ci sta: oltre 28.000 caratteri su Windows o 100.000 altrove, o con un singolo argomento oltre 64.000 caratteri (il limite per argomento di macOS/Linux, che il controllo sul totale non vedeva), passa allo stdin. Se il sistema rifiuta comunque la riga, il turno viene ripetuto con il prompt nel pipe (`ENAMETOOLONG` su Windows, `E2BIG` su POSIX).
- **Il retry adesso parte davvero:** prima lo spawn error diventava un risultato invece di un'eccezione, quindi il codice che ripeteva il turno non veniva mai eseguito; e il prompt restava negli argomenti anche quando il turno usava lo stdin, riproducendo lo stesso errore. Ora il prompt viaggia in un solo posto, anche se il profilo lo mette dentro `args` come `{prompt}`.
- **Errori di spawn raccontati, non appesi:** un binario che non parte (permessi, uno shim `.cmd` senza entry JavaScript, un percorso sbagliato) chiude il turno con il motivo invece di lasciarlo in attesa; e quando il prompt sta negli argomenti lo stdin viene chiuso subito, così opencode non resta fermo su un EOF che non arriva.

## Changes in 0.0.7

- **Indice locale del progetto: `find`, cioè RAG senza rete né chiavi.** Nessun plugin nuovo: l'indice vive nel motore, dove stanno la cache, le guardie di percorso e i permessi. Una passata sui file di testo — `node_modules`, `dist`, `vendor` e le cache di build restano fuori — costruisce un indice in `<config>/index` (su questo repository: 166 file, 834 simboli, 405 ms la prima volta, ~5 ms a ricerca, riuso dalla cache per 5 minuti). Il ranking è BM25 sui termini degli identificatori: `saveSession` viene spezzato in `save`+`session` e uno stemmer leggero fa incontrare «sessione» con `session`. Una definizione che corrisponde pesa più di un paragrafo che la nomina, e i file di test non superano più l'implementazione. La risposta è `file:riga`, estratto e definizioni corrispondenti.
- **`outline`:** la mappa delle definizioni di un file — funzioni, classi, tipi, con il numero di riga — oppure dell'intero progetto. Riconosce TypeScript/JavaScript, Python, Go, Rust, Java/Kotlin/C#/Swift/Dart, Ruby, PHP, C/C++ e gli script shell. Su un repository grande si sceglie cosa leggere invece di leggere tutto.
- **L'indice segue il codice:** ogni `write`/`edit` lo invalida, quindi una ricerca subito dopo una modifica vede il file com'è adesso.
- **Prompt e subagenti:** il system prompt spiega quando usare `find` (dove sta una cosa), `grep` (tutte le occorrenze di un pattern esatto) e `outline` (mappa prima di leggere); gli explorer hanno i due tool; la modalità Piano li include perché sono in sola lettura, senza prompt di permesso.
- **Task lunghi:** il tetto di passi predefinito passa da 24 a 32 e quello dei subagenti da 12 a 20 (per le configurazioni nuove; chi ha già un `config.json` può alzarlo dalle impostazioni o chiedendolo all'agente).

## Changes in 0.0.6

- **Le righe della CLI restano separate:** una risposta in testo semplice veniva importata senza i newline, quindi arrivava su una riga sola: titoli `##`, elenchi e code fence finivano incollati e il Markdown non veniva riconosciuto. Ora ogni riga di prosa è una riga intera (i frammenti JSON restano concatenati) e i paragrafi in chat conservano a capo e indentazione invece di collassare in un'unica riga.
- **Niente più codici colore nel testo:** le sequenze di escape che le CLI scrivono comunque — colori, spostamento del cursore, frame di spinner riscritti con `\r` — arrivavano in chat e rompevano il parsing del Markdown (un titolo dietro `ESC[1m` restava un paragrafo con `##` visibile). Ora vengono filtrate, e di una riga riscritta resta l'ultimo frame, quello che si vedeva a terminale.
- **Si vede cosa sta facendo la CLI:** molte CLI scrivono il progresso su stderr e la risposta su stdout; stderr non era collegato a nessun canale e veniva scartato, quindi la chat restava ferma fino al testo finale. Ora ogni riga diventa una riga di attività (fino a 50 per turno, come le altre).

## Changes in 0.0.5

- **Il contesto non perde più il codice che l'agente ha letto:** ogni risultato dei tool veniva tagliato a ~4.000 caratteri *prima* di verificare se il contesto ci stava, quindi un file da 300 righe arrivava al modello come primi 2.400 caratteri più ultimi 1.600, con il centro sostituito da una nota. Al turno dopo il modello rispondeva su un frammento: era questo il motivo per cui lo stesso modello sembrava più debole che in una CLI. Ora un contesto che sta nel budget parte intatto; il taglio (24.000 caratteri per risultato, 3.000 come ultima risorsa) arriva solo quando serve davvero.
- **Prima si scartano i turni vecchi, interi:** quando il contesto supera il budget, l'app elimina i turni più vecchi (sostituiti dal riepilogo) e solo dopo accorcia i risultati recenti, così l'evidenza del lavoro in corso resta completa.
- **Il prompt chiede profondità:** il system prompt ora chiede di leggere tutto il codice che la risposta tocca, di citare file:riga, di aggiungere il dettaglio che mancava quando l'utente chiede di approfondire, e di rileggere un file uscito dal contesto compattato invece di rispondere a memoria.
- **Briefing più ampio per le CLI:** la conversazione passata a opencode o Claude Code passa da 24.000 a 48.000 caratteri, così un «approfondisci» non arriva più alla CLI senza l'analisi appena prodotta.

## What is in this build

- Streaming with retry, mid-stream fallback, and a catalog that hides providers with no key
- Tools: read, ls, glob, grep, write, edit, bash, task — each with per-tool permissions and command auto-approve
- `fetch_url` for reading documentation and pages as clean text, with SSRF protection
- Subagents, plan/build modes, per-model effort levels
- Diff viewer, JSONL sessions with a context sidecar, `AGENTS.md` layering
- Plugins on by default: project memory, setup advisor, web reach
- Skills: `SKILL.md` packages, installable from a git URL, loaded on demand
- The mascot: Charlie walks, thinks, sits at his PC — and while subagents run he stands up and cracks a whip at up to four workers, each typing and sweating at its own desk

## Notes

- Keys live in `~/.charliecode/credentials.json` (mode `600`) or environment variables.
- Third-party plugins and an MCP client are not in this build; they need a sandbox and a per-tool permission model first.
