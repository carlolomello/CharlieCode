# CharlieCode — istruzioni per chi lavora qui

App desktop per il coding multi-agente: Electron 45, React 19, Vite 8, TypeScript 5.9,
pnpm. Interfaccia e copy in italiano, identificatori e commenti tecnici in inglese;
i commenti spiegano **perché** una scelta è stata fatta, non cosa fa il codice.

## Comandi

```bash
pnpm typecheck   # tsc sui due progetti (node + web), con noUnusedLocals
pnpm test        # vitest, un file accanto a ogni modulo
pnpm build       # electron-vite build
pnpm dev         # app + renderer con HMR
```

Nessun controllo va saltato o indebolito: se un test fallisce si corregge la causa.

## Confini dei moduli (non attraversarli)

- `src/engine/` — il motore: puro Node, nessun import di `electron` o `react`, nessuno stato
  globale non azzerabile. È la parte testabile senza GUI.
- `src/shared/` — contratto condiviso: tipi e `ipc.ts` con `CharlieCodeApi`. Solo dati e
  funzioni pure; nessun side effect all'import.
- `src/main/` — Electron e IPC. Le decisioni testabili (menu, update-check, presence) stanno in
  moduli puri accanto; `index.ts` fa da bootstrap e ciclo di vita. Gli handler IPC vivono in
  `main/ipc/<dominio>.ts` (uno `register<Dominio>Ipc()` per dominio), leggono `main/platform.ts`
  e validano i path con `main/guards.ts`. Un canale nuovo tocca tre file: `shared/ipc.ts`,
  il dominio in `main/ipc/` e `preload/index.ts` — `ipc/channels.test.ts` verifica che i due
  insiemi coincidano.
- `src/preload/` — unico ponte: ogni canale esposto va dichiarato in `shared/ipc.ts`.
- `src/renderer/src/` — React. Non tocca fs, process o rete: passa dall'API del preload.
- CSS: `styles.css` è la base storica, `theme.css` il livello di redesign; entrambi importati
  da `main.tsx`. Prima di aggiungere un selettore, cerca se esiste già.

## Regola fissa: commit e push a fine lavoro

Ogni volta che finisco un'implementazione:

1. `pnpm typecheck && pnpm test && pnpm build` verdi.
2. Commit in italiano, una o due frasi sul **perché**, con footer Codebuff.
3. `git push origin main`.

Il push da solo non raggiunge i betatester: l'app aggiorna sé stessa leggendo
`releases/latest` su GitHub, non i commit. Quindi, se la modifica deve arrivare a loro:

4. Bump di `version` in `package.json` e sezione `Changes in X.Y.Z` in `RELEASE_NOTES.md`.
5. `git tag vX.Y.Z && git push origin vX.Y.Z`.

Il workflow `release` compila dmg (x64 + arm64) e l'installer Windows e li allega alla release
del tag; da lì "Controlla aggiornamenti" nell'app li trova. Un tag che non si muove può anche
essere riusato con asset ricaricati: l'updater confronta la data di upload dell'asset con quella
della build in esecuzione.

Mai committare chiavi, `.env`, build o `scripts/.preview`.
