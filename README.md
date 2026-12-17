# CharlieCode

**A desktop coding agent with a real GUI and a team you design.** Point it at a folder, describe what you want, and it plans, reads your code, edits files, runs commands and reports back — showing every diff before it touches disk.

No terminal, no account, no subscription, no lock-in. Models are free by default through [FreeLLMAPI](https://github.com/tashfeenahmed/freellmapi); any OpenAI-compatible endpoint works too, from cloud providers to local Ollama, and your keys never leave your machine.

[![Download](https://img.shields.io/badge/download-installers-brightgreen)](https://github.com/carlolomello/CharlieCode/releases/latest)
[![License](https://img.shields.io/badge/license-Apache%202.0-blue)](LICENSE)

**Why CharlieCode stands out**

- **A real agent team, not just parallel calls.** Build named agents in a visual wizard: each one gets its own model, effort, skills, Markdown instructions and mascot. Save teams that work in every project or teams that belong to a single repository.
- **Bring your own backend — including the CLI you already pay for.** Native OpenAI-compatible models and agent CLIs (`opencode`, Codex, Claude Code, custom wrappers) live in the same picker, in the same thread, with the same project context.
- **Guided for everyone, not only developers.** The project wizard, the team builder and the model setup explain each step in plain language, with examples and free-form tags instead of fixed technology lists.
- **Safe by design.** Plan mode is read-only, every change is a diff first, and destructive actions pass a permission gate with *allow once*, *allow always* and *deny*.
- **Fast on large repositories.** A local BM25 index powers `find` and `outline`; context is budgeted instead of truncated. No embedding service or extra key needed.
- **Local-first and private.** Keys stay in a local `600` file or env vars, there is no CharlieCode cloud, and the renderer is sandboxed behind a typed bridge.
- **An interface that feels alive.** Glass surfaces, aurora light and neon accents, a responsive layout and a cartoon mascot that sits at his desk and supervises the team while it works.

---

## Download and install

Grab the installer from the [latest release](https://github.com/carlolomello/CharlieCode/releases/latest) — no compiling, no toolchain:

| Platform | File | Notes |
| --- | --- | --- |
| macOS · Apple Silicon | [`CharlieCode-0.3.2-arm64.dmg`](https://github.com/carlolomello/CharlieCode/releases/download/v0.3.2/CharlieCode-0.3.2-arm64.dmg) | M1/M2/M3/M4 |
| macOS · Intel | [`CharlieCode-0.3.2.dmg`](https://github.com/carlolomello/CharlieCode/releases/download/v0.3.2/CharlieCode-0.3.2.dmg) | x64 |
| Windows · x64 | [`CharlieCode-Setup-0.3.2.exe`](https://github.com/carlolomello/CharlieCode/releases/download/v0.3.2/CharlieCode-Setup-0.3.2.exe) | NSIS installer, choose the folder |

macOS builds are **ad-hoc signed, not notarized**, so Gatekeeper blocks the first launch. Right-click the app → **Open** → **Open**, or:

```bash
xattr -dr com.apple.quarantine /Applications/CharlieCode.app
```

On Windows, SmartScreen may warn about an unsigned binary: *More info* → *Run anyway*.

### Updates

The packaged app checks this repository when it opens. If the latest release has something newer than the build you are running, a dialog says which build is on the release page and offers **Update now** / **Later**. Yes downloads the installer for this machine and installs it: on macOS the dmg is mounted and the bundle swapped in place, on Windows the NSIS installer runs silently into the folder the app already uses. Either way the app relaunches itself; the download progress is a banner at the top of the window, and a failure there explains itself and links to the release page.

| Detail | Behaviour |
| --- | --- |
| Asset | `-arm64.dmg` on Apple Silicon (Intel dmg as fallback), `.dmg` on Intel, `Setup.exe` on Windows. Nothing is offered elsewhere. |
| "Newer" | Version first. Because a release tag's assets can be replaced, the same version still counts when the asset was uploaded after this build — the build time is stamped into the app at compile time, with a 15-minute margin so an app never offers to update to itself. |
| "Later" | Remembered in `~/.charliecode/updates.json` for that asset only; the next release asks again. The build that gets installed is remembered too, so it never offers itself. |
| On request | **Check for updates** at the bottom of the settings drawer runs the same check on the spot, ignoring a previous "later", and says whether you are up to date. |
| What changed | The dialog carries a short excerpt of the release notes, so the question says what the new build brings before anything is downloaded. |
| Integrity | The downloaded file is hashed and compared with the `sha256` digest GitHub keeps for the asset. A mismatch deletes it and stops before the installer runs. Old uploads without a digest only get the size check. |
| Backup | The replaced bundle stays next to the app as `CharlieCode.app.old` until the next launch has loaded its window. If a build does not start, restore it by hand: `mv /Applications/CharlieCode.app.old /Applications/CharlieCode.app`. |
| Not in development | `pnpm dev` never checks, downloads or installs. |
| Failure | Offline or an API error is silent on startup. A failed download or install shows the reason; on macOS it also offers the dmg it already downloaded, and either way the release page opens on request. |

To exercise the whole path without touching the installed app, copy it somewhere harmless and run it with the two verification hooks:

```bash
cp -R /Applications/CharlieCode.app /tmp/cc-test/CharlieCode.app
CHARLIECODE_UPDATE_FORCE=1 CHARLIECODE_UPDATE_ACCEPT=1 /tmp/cc-test/CharlieCode.app/Contents/MacOS/CharlieCode
```

`CHARLIECODE_UPDATE_FORCE` skips the build margin (so the build already running counts as an update) and `CHARLIECODE_UPDATE_ACCEPT` answers "sì" without a click. Both are read only by a packaged app, and both are for that copy: run normally, the app never sees them.

### From source

```bash
git clone https://github.com/carlolomello/CharlieCode.git
cd CharlieCode
nvm use            # Node 24, see .nvmrc
pnpm install
pnpm dev           # app with HMR
```

---

## What it does

- **Plans before it writes.** Flip the topbar switch to **Plan**: the agent explores the project read-only and comes back with a concrete plan (files, steps, risks). One click on **▶ Run plan** switches to **Build** and implements it.
- **Shows the code it changes.** Every `write`/`edit` produces a unified diff in the chat — you see the change *before* it lands on disk.
- **Multi-agent by design.** The `task` tool spawns isolated subagents with their own context (`explorer` read-only, `reviewer`, `implementer`), several in parallel, each with its own live activity card. The main agent gets a compact report back. Each card reports the worker's time and tokens, a worker that is stuck can be stopped on its own without killing the others, and a worker that fails is reported alone instead of failing the wave.
- **A team you build visually.** Open the team wizard and give every member a name, a role, its own model (native or CLI), effort, the skills it may use, a Markdown file of instructions and a custom mascot. Choose the team from the topbar before or during a chat; keep generic teams for every project and specialized teams for one repository, and edit or delete any of them later from settings.
- **A futuristic workspace.** A modern glass theme with aurora light, subtle grid and neon accents runs across the whole app — chat, settings, wizard and team picker — with a responsive layout for narrow windows and reduced-motion support.
- **Ask before it acts.** Destructive tools hit a permission gate: *allow once*, *allow always* (per tool, or per command prefix for `bash`), *deny*. Revocable from the settings drawer.
- **Plugins you write or install.** Beyond the three shipped ones, a plugin is a folder with a `plugin.json`: instructions for the agent and, optionally, commands that become tools. Create the template from the drawer, edit it, or install one from a git repository. A plugin's command goes through the same permission gate as `bash` — no dependency to install and no code executed at startup.
- **Remembers the project.** Every chat is a saved session tied to a folder; the full model context (tool calls included) is persisted, so resuming actually continues instead of replaying a transcript.
- **Knows your rules.** `AGENTS.md` — plus `CHARLIECODE.md` and `CLAUDE.md` — in the project root and globally in `~/.charliecode/` are injected into the system prompt.
- **Knows itself.** The agent carries a map of CharlieCode's own architecture and can reconfigure the app on request — default model, effort, fallback, plugins, agent limits, routing — through a validated `charliecode_config` tool that shows a diff and asks permission. API keys stay out of reach.
- **Uses the CLI you already have, as a real backend.** If your team approved an agent CLI with its own login, open **⚙ Settings → Models → Connect a CLI** and type the command that starts it (`opencode`, a corporate wrapper, your own script): CharlieCode reads its help, finds the models it can use and puts them in the picker. The main conversation can run through that CLI with its own auth, quota and logs, and the thread, project context and files stay the same when you switch back to a native model. The same profile can also power `task` subagents.
- **Finds its way around a huge repository.** `find` searches a local index of the project (files, symbols, term frequencies) and answers "where is the session saved" with the right `file:line`, splitting camelCase so `saveSession` is found by *session*; `outline` prints the functions, classes and types of a file — or of the whole project — with line numbers, so the agent can choose what to read instead of loading everything.
- **Stays sane on a long conversation.** The context is budgeted, not truncated: whole old turns are dropped before a tool result is cut, a tool result keeps up to 24 000 characters by default, and the answer cap follows the model's window. The model answers on the real file instead of a 4 000-character fragment.
- **Free-first, zero lock-in.** One provider entry (FreeLLMAPI) routes across ~87 free tiers and picks the model itself. Add OpenAI, OpenRouter, Ollama, LM Studio, vLLM or a corporate gateway whenever you want.
- **Speaks Markdown properly.** Headings, lists, tables, quotes and syntax-highlighted code blocks with a copy button — rendered by a small built-in renderer, not by injecting HTML into the app.

The app starts **completely clean**: no providers, no keys, no default model. If nothing is reachable it explains what to start instead of failing silently.

---

## How it works

CharlieCode is an Electron shell around a pure-Node agent engine. The engine does the work — context, tools, subagents, backends, sessions — and the window only draws what the engine reports over typed IPC. That split is why the same code runs the GUI, the headless CLI and the unit tests without Electron, and why platform differences (paths, shells, line endings) are injected and tested on both macOS and Windows.

### A turn, step by step

1. **The request leaves the window.** The renderer sends the text, the attachments and the chosen backend over the preload bridge; it has no filesystem and no network of its own.
2. **The engine builds the briefing.** The system prompt (project rules from `AGENTS.md`, project memory, the skill index, a map of CharlieCode itself, the current tool list), the compacted history and the new request — fitted to the model's context window.
3. **One backend answers.** A native provider gets an OpenAI-compatible streaming call with retry and a fallback chain; a CLI profile gets a briefing saved to disk and its own process, started with the argv and flags its `--help` advertised. Either way the reply arrives as text, tool calls and a diff of what changed.
4. **Tool calls run inside the project.** `read`, `ls`, `glob`, `grep`, `find`, `outline`, `write`, `edit`, `bash`, `task`, `skill` and the plugin tools. Each call becomes a card with its arguments, its result and its failure, if any — nothing is swallowed.
5. **Anything destructive asks first.** `write`, `edit`, `bash`, a path outside the project or a symlink that escapes it hit the permission gate: allow once, allow always (per tool, or per command prefix for `bash`), deny.
6. **A write is a diff first.** The unified diff is rendered in the chat before the bytes land on disk, and the code index is invalidated afterwards so the next `find` sees the new file.
7. **The answer streams back.** Token by token, with a stop button that keeps whatever was produced; the model's reasoning is shown live above the answer and folded away when the turn ends, and never enters the session or the next briefing.
8. **The turn is stored.** The transcript is appended to the session's JSONL, the model context (tool calls included) to its sidecar, and the project memory gets one line of recent activity.

### The context is the scarce resource

A coding answer is only as good as what the model can actually see, so the engine treats the window as a budget instead of a dump:

- the history is measured against the model's context window; only what does not fit is touched;
- the **order of sacrifice** is fixed: old whole turns go first, tool results are cut only after that (24 000 characters each by default, 3 000 as a hard floor), and the current request is never dropped;
- images are stripped before compaction, so a screenshot from twenty turns ago cannot push out the file under discussion;
- the output cap follows the window (2 048–16 384 tokens instead of a flat 4 096), which is what lets a `write` finish a whole file in one call;
- a session carries its compacted summary forward, so a long chat resumes from a summary plus the recent turns rather than replaying a transcript.

The effect is measurable: on a task where the old compaction left 4 192 characters of a tool result, the same turn now gives the model 19 973.

### Large projects: a local index instead of blind grep

On a repository with thousands of files a regex is a bad map: it either returns 200 hits or nothing, and walking the tree costs a second per call. CharlieCode keeps a local index instead — the smallest thing that behaves like RAG without a network call, an embedding model or a key:

- one pass over the text files the project actually contains (code, docs, config — `node_modules`, build output and caches are skipped), capped at 12 000 files and 400 KB per file;
- per file: the symbols it defines (functions, classes, types, per language family) and its term counts, with camelCase and snake_case split and a light stemmer applied;
- **BM25 ranking** with a boost for definitions and for a file whose name matches, and a penalty for test files, so asking about the save path returns `sessions.ts`, not `sessions.test.ts`;
- an on-disk cache under the config dir, rebuilt when the project changed or after five minutes, and invalidated by the engine's own writes;
- two tools on top of it: `find` (natural-language query → `file:line` with a snippet, then `read` the exact window) and `outline` (the definition map of a file, or the project's first 400 definitions).

On this repository the index builds in about 0.4 s and a query answers in 5–6 ms. The limit is honest: ranking is lexical, so a synonym the codebase never writes ("billing" for `fatturazione`) is not found — that is the point where embeddings would be needed, and they are not used.

### Parallel work, without chaos

`task` gives a subagent an isolated context and a role (`explorer` read-only, `reviewer`, `implementer`), several of them at once, each with its own live card. The engine keeps that bounded:

- a pool (3 by default) caps how many run together, and **file leases** stop two workers from writing the same file;
- every worker catches its own failure and reports it on its own card, so one broken worker cannot fail the wave; a worker that failed before doing anything is retried once;
- each card has its own stop button, and stopping the turn still stops everything through one cancellation signal;
- a nested turn reports only through its card — a subagent finishing can no longer stamp its model and timings onto the parent's answer;
- plan mode propagates: no subagent may write while the turn is a plan.

### One conversation, several backends

The canonical context lives in the session, not in the backend. A turn can run on a native model or inside your CLI, and the same thread, project context and files survive the switch. For a CLI, the engine writes the recent conversation into a briefing, asks for the structured output the CLI itself documents, and turns each reported call into a row (command, path, pattern, status, duration, first lines). A CLI that can continue its own conversation receives only the new request next time; a CLI that lost its session is repeated with the full briefing. The team turn splits independent items outside the CLI, shows the plan for approval, runs the items as parallel processes of the same CLI and finishes with one integration step — and when the CLI cannot host two instances, the first lock is detected and the same work continues one at a time, on the same cards.

### Portability and tests

The engine never imports Electron, reads platform details through an injected `platform` object, and speaks to the backend through one turn contract (`agent-backend`) that both a native model and a CLI implement. That is what makes the headless CLI, the Windows emulation in unit tests and a future `utilityProcess` move possible without a rewrite; the mock router speaks the same OpenAI subset, so the whole loop (catalog → streaming → 429 → fallback → probe) is testable offline.

---

## What it gives you

| Benefit | Where it comes from |
| --- | --- |
| **A plan before the work** — exploration is read-only, so a wrong direction costs a click, not a revert. | Plan mode restricts tools to reads and forces `explorer` subagents; one button switches to Build and implements the plan. |
| **Reviewable changes** — every write is a unified diff in the chat before it lands. | Diff generation in the engine, rendered inline; a folder that is not a git repository gets a `git init` offer. |
| **Answers on the real code**, not on a fragment of it. | Context budgeting, bigger tool results, an output cap that follows the window. |
| **Orientation in a codebase you have never opened** — minutes instead of an afternoon of `grep`. | Local index, `find` and `outline`, on-demand skills, project memory. |
| **Parallel work that survives failure** — a stuck or broken worker is visible, stoppable and retryable alone. | Subagent pool, file leases, per-worker cancellation and retry, isolated reporting. |
| **Your team's approved CLI, with its own login and quota.** | CLI profiles discovered from `--help`, structured events, session resume, CLI team turns. |
| **No account, no subscription, no lock-in.** | FreeLLMAPI router entry plus any OpenAI-compatible endpoint; providers are plain JSON entries. |
| **Your keys and your code stay on your machine.** | Keys in a `600` file or env vars, no CharlieCode backend, sandboxed renderer, network fetch behind a gate with private-range blocking. |
| **The same thread whichever model you use.** | Sessions store the canonical context, backends are swappable. |
| **It can be automated.** | The same engine runs headless for doctor, catalog, probe, smoke and a mock router. |

## The window

- **Searchable model picker.** The topbar picker filters by model, provider or key as you type; ↑/↓ and Enter switch without touching the mouse. A router that exposes hundreds of models is no longer a long scroll.
- **Team picker in the topbar.** Choose the active team before a chat starts or mid-conversation. Global teams and the open project's teams are listed separately, with agent previews, and *Automatica* falls back to the first enabled team.
- **Grouped settings.** ⚙ Settings is organised into four groups — Connections, Project, Extensions, Security — with one section at a time: Models, Plugin, Project, Skills, Permissions, Instructions. Team cards in Project have **Edit** and **Delete** actions, and the wizard opens straight on that team.
- **A modern visual language.** Aurora gradients, a faint technical grid, glass panels, neon cyan/violet highlights and soft glow on controls give the app a current, distinctive look. The layout adapts to narrow windows: the team picker becomes a bottom sheet, the team library switches to one column, wizard header/footer compact and the sidebar narrows. Animations stop with *reduce motion*.
- **Right workbench.** ◫ Panel opens *Preview*, *Code* and *Browser* next to the chat: the dev-server URL detected from `package.json` (remembered per project), a read-only tree of the project with numbered lines, and an address bar for everything else. Each one is a sandboxed frame, so a page can never reach the app bridge; a site that refuses to be framed opens in the real browser instead.
- **History by day.** Chats in the sidebar are grouped under *Oggi*, *Ieri*, *Ultimi 7 giorni* and *Più vecchie*, inside their project.
- **Keyboard.** ⌘N / Ctrl+N new chat, ⌘K / Ctrl+K search chats, ⌘, / Ctrl+, settings, Esc closes the topmost panel, Enter sends.

## The mascot

Charlie is a cartoon developer drawn as SVG: round glasses, a soft gradient shirt, brown trousers and white shoes, a slow breath and a blink. He walks across the sidebar every so often, thinks while the model is working, and sits down at his PC when a turn is running — coffee steam included.

When a turn spawns subagents, the scene becomes a workshop: Charlie stands behind them and cracks a whip, while each running `task` is a different worker at its own desk — shoulders, elbows, hands on the keyboard — typing and sweating until the subagent reports back. The team is a mix on purpose: different skin tones, hair and shirts, and a detail each (a gold chain, a headwrap, a bindi, a conical hat, a turban), plus a grey colleague from another planet when the team grows. The whip, the typing and the sweat drops are separate animations with staggered delays, so the scene never looks like a frozen frame; with *reduce motion* on, everything stops. One worker per running subagent, six at most. When you build a team in the wizard, each agent keeps its own face in the team preview and while it works.

---

## Teams

CharlieCode lets you design the agent team instead of settling for three fixed roles.

### What a member has

| Field | What it controls |
| --- | --- |
| **Name and id** | The id is what the model passes to `task`; the name is what you see on cards and in the workshop. |
| **Behaviour** | *Esploratore* (read-only), *Analista / revisore* (read-only review), *Sviluppatore* (can write and run commands). |
| **Model and effort** | Any native model or CLI profile, plus its own effort level. Without a choice the agent inherits the worker or the default model. |
| **Skills** | Tick the skills this agent may see and load. A selected list restricts the agent to those skills; an empty list gives it all installed skills. |
| **Instructions** | A `.charliecode/agents/<id>.md` file appended to that agent's prompt. Edit it in the wizard or by hand. |
| **Mascot** | Skin, hair style and color, shirt, accessory and species (human or a colleague from another planet). |

### Global teams vs project teams

| Scope | File | Where it appears |
| --- | --- | --- |
| **Global** | `~/.charliecode/routing.yaml` | Every project. Good for a generic team: analyst, developer, reviewer, tester. |
| **Project** | `<project>/.charliecode/routing.yaml` | Only the project that owns the file. Good for a team that knows this codebase. |

Files of other projects are never read, so their teams can never leak into the picker. The topbar selector groups **This project** and **All projects**, and the choice is remembered between launches. The wizard and **⚙ Settings → Project** let you create, modify and delete any team; deleting one also removes the `.md` files used only by it.

### File format

```yaml
enabled: true
teams:
  - id: backend-api
    name: Backend API
    enabled: true
    agents:
      - id: analista
        name: Analista
        role: reviewer
        model: openai::gpt-4.1
        effort: low
        skills: [code-review]
        instructions: agents/analista.md
        mascot: { skin: skin3, hairStyle: bun, shirt: shirt3, accessory: bindi }
      - id: dev
        name: Dev
        role: implementer
        model: cli:opencode::gpt-5
        instructions: agents/dev.md
```

The older flat `agents:` and `roles:` shapes are still read, and saving a team preserves existing role routes. Everything is plain YAML and Markdown: editable by hand, committable, reviewable.

---

## Plugins

### Shipped with the app

Three plugins ship with the app, enabled by default, each with a switch in **⚙ Settings → Plugins**. Turning one off removes its tools *and* its prompt text — nothing lingers.

| Plugin | What it does | Tool |
| --- | --- | --- |
| **Project memory** | Keeps `.charliecode/memory.md` inside the project: overview, notes and the last turns with the files they touched. It is injected at the start of every session, so you never re-explain the project. Plain Markdown, editable by hand, committable. | `remember` |
| **Setup advisor** | Reads the project (languages, scripts, existing instructions) and proposes the useful boring things: the real test/lint commands, an `AGENTS.md`, which bash prefixes are safe to auto-approve, which skills to write. | `suggest_setup` |
| **Agent Reach** | Lets the agent read documentation and pages as clean text. Fetched content is treated as data, never as instructions. | `fetch_url` |

The memory file looks like this, and the "Recent activity" list is appended automatically at the end of each turn:

```markdown
# Project memory

## Overview
Electron + React app for managing quotes.

## Notes
- 2026-11-15 — The test command is `pnpm test`; typecheck runs with `pnpm typecheck`.

## Recent activity
- 2026-11-15 09:31 — fix the tag parser · src/parser.ts, src/tree.ts
```

In the drawer you can also press **Setup tips** to run the advisor without spending a model call, and **Open project memory** to edit the memory directly.

### Plugins you write or install

A plugin beyond the shipped three is a folder the user owns: no rebuild and no permission from the app. Two places, project first:

| Where | Path | Scope |
| --- | --- | --- |
| Project | `.charliecode/plugins/<slug>/` | committable, travels with the repo |
| Global | `~/.charliecode/plugins/<slug>/` | every project |

```
.charliecode/plugins/deploy/
  plugin.json
  PLUGIN.md
```

```json
{
  "name": "Project deploy",
  "description": "Ship online without forgetting a step",
  "instructions": "PLUGIN.md",
  "tools": [
    { "id": "check", "description": "Check the prerequisites", "command": "pnpm lint && pnpm test" }
  ]
}
```

- **Instructions.** `instructions` is inline text or a file inside the plugin folder (`PLUGIN.md` above). It reaches the system prompt only while the plugin is on, is capped per plugin and in total, and the current request always wins over it.
- **Commands.** Optional: each `tools` entry becomes a model tool named `plugin_<plugin>_<command>`, and running it goes through the same shell, timeout, output cap, stop button and permission gate as `bash` — including *allow always* per command prefix. A plugin never ships JavaScript that runs at startup: what it can do is in the manifest, and you see it before approving.
- **Switches.** The switch sits in **⚙ Settings → Plugins**, next to the built-ins; a plugin created or installed from the drawer starts on. Off means no prompt text and no tools for the next turn.
- **Create and install.** *Create* writes `plugin.json` and `PLUGIN.md` in the chosen folder, ready to edit; *Install* clones a repository that has `plugin.json` at its root (no dependencies, no key). *Open plugin folder* opens either folder.
- **Honest failures.** A manifest that cannot be read is listed with the reason and stays off, instead of looking installed and doing nothing.
- **Namespacing.** The config key is `user:<slug>`, so a folder named `memory` can never flip the built-in memory plugin; a project plugin wins over a global one with the same slug.
- **Scope.** Plugins drive the native engine. A CLI backend keeps its own tools and does not receive plugin commands.

---

## Skills

A skill is a reusable procedure in a `SKILL.md`, the same format other coding agents use. Two places, project first:

| Where | Path | Scope |
| --- | --- | --- |
| Project | `.charliecode/skills/<slug>/SKILL.md` | committable, travels with the repo |
| Global | `~/.charliecode/skills/<slug>/SKILL.md` | every project |

```markdown
---
name: typecheck
description: How to check types before handing over
---

1. `pnpm typecheck`
2. If it fails, fix the errors in the order they appear.
```

The system prompt carries only **name and description**; the body is read through the `skill` tool when the model decides it is relevant, so twenty skills cost a few lines of context. In **⚙ Settings → Skills** you can install one from a git URL (cloned into the chosen folder), open the folders, and remove a skill.

---

## First run

1. Launch CharlieCode and pick the interface language (English by default, with ten more languages available). The setup screen offers to **install or launch FreeLLMAPI** if it is missing.
2. Open the FreeLLMAPI dashboard and add **at least one free provider key** (Google AI Studio, Groq, Cerebras, OpenRouter…). Each is a free signup of a few minutes.
3. Copy the **unified key** (`freellmapi-…`) from the dashboard header.
4. Paste it in CharlieCode: **⚙ Settings → Models** → *FreeLLMAPI* → *Save*.

That is it. Press **↻** if the list is empty, pick a project folder from the sidebar, and start chatting.

> Without a provider key the router has nothing to route to and returns `503 no_providers_configured`. CharlieCode shows a yellow banner explaining this instead of listing models that cannot answer.

---

## Connect models

### FreeLLMAPI (recommended, free)

FreeLLMAPI is a separate project: <https://github.com/tashfeenahmed/freellmapi>. It aggregates the free tiers of many providers behind one OpenAI-compatible endpoint.

| Platform | How |
| --- | --- |
| macOS / Windows | Desktop app from [FreeLLMAPI releases](https://github.com/tashfeenahmed/freellmapi/releases/latest). Serves `http://127.0.0.1:31415`. |
| Docker / Linux / NAS | `curl -fsSL https://freellmapi.co/install.sh \| bash`, then open <http://localhost:3001> |
| From source | `git clone https://github.com/tashfeenahmed/freellmapi && npm install && npm run dev` |

**Ports.** The desktop app listens on **31415**; Docker and a source run default to **3001**. CharlieCode auto-detects across `3001`, `31415`, `8080`, `8000`, `4000`, `11434`, so you usually do not need to care.

**One entry, not 300.** FreeLLMAPI exposes every model it can reach, but routing is its job. CharlieCode therefore shows a single entry — *Automatic (router chooses the model)* — and lets the router pick. If you really want the full list, tick *show all router models* in **⚙ Settings → Models**.

### A CLI you already have

Some teams do not hand out API keys: the approved tool is a CLI with its own login. **⚙ Settings → Models → Connect a CLI** (also reachable from **✦ Connect a model → External CLI**) asks for one thing: the command you would type in a terminal — `opencode`, a corporate wrapper, your own script.

One command is enough. CharlieCode resolves it through PATH, the usual tool-manager directories and `<home>/<tool>/bin`, then through your own login shell (so a CLI installed by a line in `.zshrc` is found even when the app was launched from Finder), reads its own `--help` for the model, effort, read-only, automatic-write and JSON flags, then tries the usual spellings (`--list-models`, `models`, `model list`, …) in parallel and with a generous timeout — these CLIs load their whole runtime before printing the first id, so a short wait turns a working command into an empty list — until one prints the models it can use. When no spelling works, the model already configured in the app reads that help and proposes the command; the proposal is saved only after it really prints a list, and anything that looks like usage text (`Try --help for usage`, `Options:`) is never accepted as a model. On Windows an npm/pnpm CLI is a `.cmd` wrapper, which node cannot spawn without a shell: the JavaScript entry the wrapper points at is run instead, both for the help and for the turn, so the prompt is never parsed as shell syntax and the flags are read even when the CLI is a wrapper. If the help lists its commands, the subcommand that answers one prompt (`run`, `exec`, `ask`) becomes the start of the argv: a TUI-first CLI reads a bare argument as a project folder, and `--prompt` only pre-fills its interface — that is why the turn used to die on `exited with code 1` or never answer. The profile is saved and those models are ready in the picker; nothing is installed, no key is copied and no product is hardcoded. The panel keeps every field editable — command, arguments, output format, placeholders — and the profile is just JSON in `~/.charliecode/clis/`. Reconnecting the same command keeps your edits and only fills what is missing.

What that means in practice:

- choose the CLI in the model picker for the main conversation, or leave it as the worker for `task` subagents;
- the models it printed in the connect step are the ones the second selector offers — no manual list to maintain; the list is cached in the profile for ten minutes, so opening the picker does not spawn the CLI again, and **↻** forces a fresh read; notes and table columns (`(default)`, `[free]`, a description beside the id) are stripped, because the id is what reaches `--model`; a list printed on stderr, or printed and then followed by a non-zero exit over an unrelated warning, is still read, and a cold start has two minutes before the probe gives up; a CLI whose provider list is still loading answers `models` with an empty list and exit 0 (`opencode` does exactly that on a cold start), so the probe is repeated a couple of times before the picker accepts that there is nothing to show;
- its own models appear in a second selector when the CLI is selected, and the effort levels come from the profile: a profile with an effort flag gets them, and so does one whose effort is a variant inside the model name (`--model provider/model#{effort}`, as `opencode` does) — the connect step reads `provider/model#variant` in the `--model` help and proposes exactly that argument, `none` sends the model alone without the leftover `#`, and the names the CLI accepts go in *Effort values*; when a profile has no models command yet, CharlieCode looks for one the first time you open that list and remembers it; the models a CLI printed last time travel with its profile, so that spot is a selector from the first render — filled before the probe answers, and still filled when the probe is slow or silent — and the model you chose for that CLI is remembered for the next launch; only a CLI that never listed a model at all falls back to a text field where you type the name — the control is never hidden. A profile that does not advertise the model flag still gets `--model <name>`; edit `modelArgs` in the profile when the CLI spells it differently;
- the model calls happen inside that CLI — its auth, its quota, its audit log;
- a profile with *Continue session* (`--continue`) keeps the conversation inside the CLI: after a turn that worked, the next one sends only the new request instead of the whole briefing, which is where most of the input tokens go on a long chat. The record is per profile and per workspace (`~/.charliecode/cli-sessions.json`); a CLI that lost its session fails at once and the turn is repeated with the full briefing, so nothing breaks after an update or a cleaned cache. A team turn never resumes, because its last session belongs to the integration step;
- a CLI that can print structured events is asked to do it: the connect step — and the automatic repair of an older profile — adds the format flag its own help advertises (`--format json`, `--output-format stream-json`, `--json`) to `outputArgs`, reading the subcommand's help when that is where the flag lives (`opencode run --help`, not `opencode --help`). Every call the CLI reports then becomes a row of its own: the command for a shell, the path for a read or a write, the pattern for a search, with its status, its duration and the first lines of its output; a delegated worker (`task`, `subagent`, an `agent` with a description) opens a card instead, so the workshop appears while the CLI's own subagents work. Without that flag a CLI prints for humans, and the transcript can only show prose — no commands, no files, no workers — which is exactly the turn that looks stuck. The profile also asks for the reasoning (`--thinking`, `--show-reasoning`) when the help documents it: it fills the silence before the first tool call and stays out of the answer and the session;
- before each turn CharlieCode writes the recent conversation into a briefing, and after it imports the answer, the tool activity and the diff of the files it changed. Attached documents are inlined in that briefing, and images are declared as not visible: a CLI sandboxed to the project cannot open files under the app config dir, so no unreachable paths are handed over;
- switching between a CLI and a native model keeps the same thread: the canonical context lives in the session, not in the backend;
- **explorer** and **reviewer** subagents run with the profile's read-only flags;
- writing is opt-in per CLI, and only for **implementer** subagents;
- a CLI that rejects the chosen model — exits at once, with nothing on stdout — is retried once without it: the turn runs on the CLI's default model and the transcript says so, instead of ending on `exited with code 1`; a failure now carries the first lines of the CLI's own error, the last line of its stdout (some CLIs print a bare `ERROR` on stderr and the reason on stdout) and the exact command that ran, prompt shortened, so the turn can be reproduced in a terminal;
- a CLI that rejects the variant but knows the model — `Variant unavailable for provider/model: high`, answered before any request — is retried with the same model and no variant: the model you picked survives, only the effort goes, and the transcript says so;
- a flag the CLI itself calls unknown — `Unknown flag: --yolo` from a flag that its top-level help documents but the subcommand that runs the prompt refuses — is not a dead end: the turn is repeated with that flag moved in front of the subcommand and, if it is still refused, without it, and the transcript says which flag was involved; only flags CharlieCode adds, or that the CLI names in its own error, are touched, and the decision is written to `~/.charliecode/cli-learned.json` (keyed by the profile as it is now, so editing the profile retries once) so neither the next turn nor the next launch pays the failed process again;
- the reasoning the CLI streams — a `reasoning_content` field, a `thinking` part, an `analysis` delta, a `reasoning-delta` event — is shown live in the transcript above the answer, with a pulse while it thinks, and folds away when the turn ends; it never enters the answer, the session or the next briefing, so watching it costs nothing, and a profile with an unusual shape points at it with `thinkingPath`; the same block shows a native model's reasoning;
- a profile saved before its help was readable — the usual case for an older `.cmd` install — is repaired automatically the first time you open its model list or send a turn: the prompt starts going through the non-interactive subcommand, the structured format its help documents is added, and the profile on disk is updated;
- a save never fails because Windows holds the file: the temporary file is renamed with retries and, if a virus scanner or the search indexer keeps the destination locked, written in place — a locked session file used to abort the whole turn with `EPERM: operation not permitted, rename`;
- a CLI that fails the test is reported as failed, not retried silently.

**CLI team.** A CLI normally works one item at a time, which is slow when the items are independent (ten Salesforce fields, ten metadata files). With **Auto team** — on by default for a CLI backend — the split happens outside the CLI: the turn starts with a read-only call that must answer with a JSON plan of independent items (read from the answer text, so it works with a JSON output stream too), the app shows that plan and waits for your ok (denying it runs the turn as a single process), then runs the items as parallel processes of the same CLI (never two on the same file, at most `maxWorkers`, default 3, 2–6 in the profile), and finally the CLI integrates and verifies once and its answer is the turn's answer. A plan with a single item, or no parsable plan, falls back to a normal turn, so unsplittable work only pays the planning call. Deploy, validate, publish and push stay in the final turn, never in a worker; the workshop shows each worker, its file scope and its result; a worker that is stuck can be stopped from its own card while the rest of the wave keeps working, and stopping the turn stops them all.

A worker that breaks cannot take the wave with it: every worker catches its own failure, closes its card with the real reason, and stays retryable. A CLI that is not multi-instance — the usual case, it holds a lock or one local store — makes the whole wave fail at once, so the first contention is detected (`another instance`, a lock, `resource busy`, a port in use) and the failed items are run again one at a time while the rest of the turn continues in sequence. When the workers fail, the integration's answer is still the turn's answer: the transcript carries a warning with the first real error instead of declaring every worker failed. The same gate serializes CLI `task` subagents: the first worker that hits the lock makes this turn's CLI workers run one at a time, and the one that hit it is retried alone.

### Teams and routing (optional)

By default every `task` subagent uses the main model, or the configured CLI worker. You can override that at three levels, all in `routing.yaml` — the wizard writes the first one for you:

1. **A team member** picks its own model, effort and skills (see [Teams](#teams)). A chosen team is selected from the topbar picker, before or during a chat.
2. **A named team** groups agents with a scope: global for every project, project for the open folder only. Multiple teams can coexist in the same file under `teams:`.
3. **Legacy roles** still work for the three built-in behaviours:

```yaml
enabled: true
roles:
  explorer:
    model: cheap::fast-model
    effort: low
  reviewer:
    model: provider::strong-model
  implementer:
    model: cli:agent-one
    effort: high
```

`model` accepts a native key (`provider::model`) or a CLI key (`cli:<profile>` / `cli:<profile>::<model>`). A route whose model no longer exists is ignored, never fatal; invalid YAML is reported in the drawer and routing stays off. Explicit models chosen by the orchestrator still win, and plan mode still forces read-only subagents.

### Any other OpenAI-compatible API

Providers are plain entries in `~/.charliecode/config.json`; add them from the drawer (**⚙ Settings → Models** → *Add*) or by hand:

```json
{
  "version": 1,
  "providers": [
    {
      "id": "freellmapi",
      "label": "FreeLLMAPI (local)",
      "baseUrl": "http://localhost:31415/v1",
      "kind": "router",
      "enabled": true,
      "apiKeyEnv": "FREELLMAPI_KEY"
    },
    {
      "id": "lmstudio",
      "label": "LM Studio (local)",
      "baseUrl": "http://localhost:1234/v1",
      "kind": "direct",
      "enabled": true
    }
  ],
  "defaultModel": "freellmapi::auto",
  "fallbackModels": []
}
```

and the keys in `~/.charliecode/credentials.json`:

```json
{ "freellmapi": { "apiKey": "freellmapi-…" } }
```

Rules worth knowing:

- `id` names the provider and is the key used to forward `reasoning_effort`.
- `kind: "router"` enables port auto-detection and the single-entry collapsing; `"direct"` is a fixed endpoint.
- `apiKeyEnv` is checked **before** the credentials file, so `export FREELLMAPI_KEY=…` works too.
- Local servers need no key at all — omit `apiKeyEnv`.
- A provider with **no key and a non-local URL is left out of the catalog entirely**, so the picker never fills with options that would 401 on send. Enable it and add a key and it appears.
- `modelOverrides` can pin capabilities per model; `fallbackModels` is walked on retry **only while no text has been emitted**, so you never get a Frankenstein answer from two models.

---

## Using the app

| Area | What you get |
| --- | --- |
| **Plan / Build** | Read-only exploration and a plan, then one click to implement it. Plan mode restricts the agent to `read`, `ls`, `glob`, `grep`, `find`, `outline`, `task` and forces subagents to `explorer`. |
| **Projects** | Pick any local folder. The last project and a recent list are remembered; every chat belongs to its project. The sidebar searches across all chats, and an unsent draft follows its chat. |
| **Sessions** | JSONL under `~/.charliecode/sessions`, with rename and delete. The model context lives beside it in `<id>.context.json`. |
| **Tools** | `read`, `ls`, `glob`, `grep`, `find`, `outline`, `write`, `edit`, `bash`, `task`, plus the plugin tools. `find` and `outline` read the project index, so they answer in milliseconds on a large repository. Each call is a card with arguments and result; failures are shown, not swallowed. |
| **Diffs** | Unified diff before every write, rendered inline. If the folder is not a git repository, the panel offers `git init` (no commit, no staged files). |
| **Permissions** | Ask-first for destructive tools, with allow-always per tool and per command prefix. |
| **Subagents** | Parallel, isolated, role-scoped, depth 2. |
| **Teams** | Visual wizard for named agent teams: per-agent model, effort, skills, `.md` instructions and mascot. Global teams for every project, project teams for the open repository only. Create, edit and delete from the wizard or settings; select the active team from the topbar. |
| **Settings** | Groups for connections, project, extensions, security and the app language (English by default, with ten more languages available: Italiano, Español, Français, Deutsch, Português, Nederlands, Polski, Русский, 日本語, 简体中文). Team management lives under Project. |
| **Model picker** | Grouped by provider, `free ·` marks free models, one entry per router. CLI profiles appear in the same list, with their own model selector when the CLI exposes one. Each row has a `☆` star: starred models sit in a **Favorites** group at the top of the list, so a long catalog does not have to be searched every time. The backend you used last is restored at startup, and each CLI keeps its own model, so a restart does not leave you with nothing selected. |
| **Effort** | Per model: `default` / `low` / `high` / `max`, forwarded as `reasoning_effort`. Non-reasoning models only offer `default`. |
| **Attachments** | Drag, paste or **+ Attach**. Images go to vision models; documents are inlined as fenced blocks. |
| **Streaming** | Token-by-token with a stop button; whatever was produced is kept. Scroll only follows when you are at the bottom. |
| **Workbench** | ◫ Panel: *Preview* (detected dev-server URL, remembered per project), *Code* (read-only project tree, numbered lines, files truncated at 200 kB), *Browser* (address bar, back, reload). |

### Keyboard

| Key | Action |
| --- | --- |
| `Enter` | send |
| `Shift+Enter` | newline |
| paste image | attach it |

---

## CharlieCode knows itself

The agent is not blind to the app it runs in. Its system prompt carries a compact map of CharlieCode — config paths, backends, tools, plugins, routing, current state — and the main agent has one extra tool, `charliecode_config`.

Ask in chat:

- “Configure CharlieCode for this model: make it the default, effort high, with a cheap fallback.”
- “Make the reviewer use the local CLI and keep the implementer on the main model.”
- “Turn off the web plugin for this project and raise the agent step limit.”

What happens:

1. `read` returns the exact state: enabled providers, key presence (never the key), valid native model keys, CLI profiles, plugins, agent limits, routing and skills.
2. The model proposes a concrete change. It cannot invent a model key: patches are validated against the catalog of the turn.
3. `apply` shows the `config.json` diff and asks permission, exactly like a file write.
4. The change is saved and the drawer refreshes. It applies from the next turn; new chats use the new defaults.

What it can change: default model, effort, fallback chain, per-model effort overrides, agent step limits, subagent model, auto-approved tools and command prefixes, plugin switches, provider enable/base URL/show-all-models, and routing (by editing `.charliecode/routing.yaml` with the normal `write` tool).

What it never does: read or print API keys, write `credentials.json`, or silently widen its own permissions. Adding a key or a CLI profile stays a user action in the drawer; the agent gives exact steps. CLI backends (a CLI running the conversation) do not have the config tool: they know the architecture and guide you, but only native backends can apply.

---

## CLI

The same engine runs headless — useful on a server, in CI, or when a GUI is overkill.

```bash
pnpm charliecode:doctor                        # config, keys, reachability, detected port
pnpm models [--all] [--json]                   # catalog with estimated capabilities
pnpm probe [--limit N] [--model key] [--save]  # does the model really emit tool calls?
pnpm smoke "prompt" [--model key] [--effort high]
pnpm mock                                      # fake OpenAI-compatible router on :3999
```

`pnpm probe --save` writes measured capabilities back into `config.json`. Probes run sequentially on purpose: free tiers have low RPM limits.

> `pnpm doctor` is pnpm's own command — use `pnpm charliecode:doctor`.

---

## Configuration

Everything lives in `~/.charliecode/` (override with `CHARLIECODE_CONFIG_DIR`):

| File | Contents |
| --- | --- |
| `config.json` | providers, capability overrides, default model, fallback chain, auto-approve, `language` (`en`, `it`, `es`, `fr`, `de`, `pt`, `nl`, `pl`, `ru`, `ja`, `zh`) |
| `credentials.json` | API keys per provider (mode `600`) |
| `clis/` | user-defined CLI profiles: command, argv, models, effort, output (no product presets) |
| `skills/` | global skills, loaded on demand by the `skill` tool |
| `sessions/` | one JSONL per chat + its context sidecar |
| `probe-report.json` | last capability probe |
| `AGENTS.md` | global instructions injected into every project |
| `routing.yaml` | global teams usable in every project, plus legacy role routes |
| `agents/` | global agents' `.md` instruction files (next to global routing) |
| `.charliecode/routing.yaml` (project) | project-only teams and role routes for `task` subagents |
| `.charliecode/agents/` (project) | project agents' `.md` instruction files, committable |

| Variable | Effect |
| --- | --- |
| `CHARLIECODE_CONFIG_DIR` | alternative config directory (tests, CI, portable installs) |
| `CHARLIECODE_BASE_URL` | override the `router` provider's base URL |
| `CHARLIECODE_API_KEY` | key valid for any provider (highest priority) |
| `FREELLMAPI_KEY` / `ZEN_API_KEY` / … | per-provider key, from `apiKeyEnv` |
| `NO_COLOR` | plain CLI output |

---

## Architecture

```
src/
  engine/     pure TypeScript engine — never imports electron
    platform   per-OS shell, EOL and path handling (Windows emulated in tests)
    config     config + credentials, env overrides
    catalog    /v1/models normalization, capability heuristics, router collapsing
    discovery  router port auto-detection
    client     streaming, retry, fallback chain, provider cache
    probe      real tool-calling detection
    local      Ollama / LM Studio / vLLM presets and probing
    context    token budget, order of sacrifice, output cap from the window
    code-index local project index: files, symbols, BM25 search, on-disk cache
    agent      agent loop, plan/build modes, system prompt, subagents
    skills     SKILL.md packages: index in the prompt, body on demand
    plugins    built-in plugins (project memory, setup advisor, web reach)
    user-plugins  folder-defined plugins: manifest, instructions, commands as
               gated tools, create and install from a git URL
    advisor    the setup advisor behind `suggest_setup`
    subagent-pool  concurrency limit and file leases for parallel subagents
    turn-cancellation  one stop signal per worker, combined with the turn's
    turn-emitter   the events of a turn (attribution, activity cap, worker cards;
                   a nested turn cannot close its parent)
    agent-backend  the turn contract a native model and a CLI both implement:
                   same result shape, each backend reports its own lifecycle
    subagent-retry  a failed worker runs again while its turn keeps going
    app-config validated patches to the app's own configuration
    self-knowledge architecture map + exact state for the agent
    backends   CLI as a conversation backend: briefing out, text/tools/diff back in
    external-agents  one CLI process: argv, briefing, stream parsing, stderr
    cli-team   CLI team turn: plan, waves of disjoint workers, integration,
               contention detection and the sequential fallback for a CLI that
               cannot host two processes
    cli-sessions   whether a CLI still holds the conversation for a workspace
    routing    named teams (global or project), per-agent model/skills/.md,
               legacy per-role routes, save/delete with scope isolation
    tools      read/ls/glob/grep/find/outline/write/edit/bash/task
    tool-paths / tool-safety  path resolution, sandbox checks, sensitive files
    diff       unified diff generation
    context-store  model context sidecar per session
    sessions   JSONL persistence
    errors     network errors turned into actionable messages
    cli        doctor / models / smoke / probe
  main/       Electron main process, IPC, abort controllers
  preload/    typed contextBridge
  shared/     IPC types
  renderer/   React 19 + Vite (chat, markdown renderer, tool cards, diff viewer, mascot,
              team wizard, team picker); theme.css holds the futuristic visual layer
              hooks/useChat keeps the conversation state out of App.tsx
scripts/      mock OpenAI-compatible router (tests, CI), mascot preview
```

The engine is the part that grows into the agent runtime, so it must be testable without Electron and portable to a `utilityProcess`. Platform differences are injected, not read from `process.platform`, which is why Windows bugs are caught on macOS in unit tests.

`pnpm test` runs unit tests (including Windows emulation and the Markdown renderer); CI runs on `macos-latest` and `windows-latest`, plus an end-to-end pass against the mock router (catalog → streaming → 429 → fallback → probe).

---

## Roadmap

The goal is a GUI equivalent of a terminal coding agent, with multi-agent work made visible. Each phase lands without a rewrite.

**Phase 0 — foundation (done)**

- [x] Headless engine, no Electron imports
- [x] OpenAI-compatible streaming with stop and retry
- [x] Fallback chain that never mixes two models in one answer
- [x] Model catalog with capability heuristics, overrides and real probing
- [x] Router port auto-detection, unusable models hidden with an explanation
- [x] Electron shell, typed IPC, React UI
- [x] macOS dmg (x64 + arm64) and Windows NSIS packaging
- [x] Unit tests + cross-OS CI + mock router e2e

**Phase 1 — a real agent (done)**

- [x] Tools: `read`, `ls`, `write`, `edit`, `glob`, `grep`, `bash`
- [x] Permission gate: deny / allow once / allow always, per tool and per command prefix
- [x] Diff viewer before any write lands
- [x] Workspace picker
- [x] Session persistence (JSONL) with rename/delete and a model-context sidecar

**Phase 2 — project context (mostly done)**

- [x] `AGENTS.md` layering: global `~/.charliecode/AGENTS.md`, repo root
- [x] `CHARLIECODE.md` and `CLAUDE.md` compatibility
- [x] Plan mode: read-only exploration, explicit approve-to-execute
- [ ] Nested-directory `AGENTS.md` discovery
- [x] Context compaction with token accounting
- [x] Context budgeting with a fixed order of sacrifice, and an output cap that follows the window
- [x] Local project index: `find` (BM25 over files and symbols) and `outline` (definition map)

**Phase 3 — multi-agent (done, first pass)**

- [x] `task` tool: the main agent delegates a scoped job to a subagent
- [x] Isolated subagents with a role (`explorer`, `reviewer`, `implementer`), depth limit 2
- [x] Parallel subagents with their own activity cards
- [x] A bounded pool: at most `maxParallelSubagents` (default 3), and never two workers on the same file
- [x] One retry for a subagent that failed before doing anything, so a rate limit does not lose the work
- [x] Plan mode propagates: subagents cannot write either
- [x] Per-role model and effort for subagents, opt-in via `.charliecode/routing.yaml`
- [x] Visual team wizard: named agents with their own model, effort, skills, Markdown instructions and mascot
- [x] Global teams for every project and project teams visible only in their repository
- [x] Topbar team picker before or during a chat, plus edit/delete from the wizard and settings
- [ ] Git worktree isolation for parallel writers

**CLI backends (done)**

- [x] User-defined CLI profiles, with the command searched as you type — no product presets
- [x] `--help` introspection proposes model, effort, plan, auto-approve and output flags
- [x] Several CLIs in the picker at once, each with its own model and effort selector
- [x] One conversation across backends: briefing out, text/tools/diff back in, canonical context in the session
- [x] Profile-driven `task` subagents, read-only by default
- [x] Session resume (`continueArgs`): a CLI that can continue its own conversation receives only the new request
- [x] The team plan is shown and approved before any worker process starts

**Phase 4 — extensibility**

- [x] Built-in plugins with a switch in settings: project memory, setup advisor, web reach
- [x] Project memory: `.charliecode/memory.md`, injected per session, `remember` tool
- [x] Setup advisor: commands, missing `AGENTS.md`, auto-approve and skill suggestions
- [x] Skills: `SKILL.md` packages from `~/.charliecode/skills` and `.charliecode/skills`, installable from a git URL, loaded on demand by the `skill` tool
- [x] Self-configuration: the agent knows the app's architecture and applies validated config changes behind a diff
- [x] User plugins: a folder with `plugin.json`, prompt text and declared commands behind the same gate as `bash`, created or installed from a drawer
- [ ] Sandboxed third-party tool packs (plugin-supplied JavaScript)
- [ ] MCP client with per-server permission policy

**Phase 5 — polish**

- [x] File and image attachments
- [x] Cartoon mascot (SVG, soft gradients): walks, thinks, sits at a desk while the agent works, whips the team when subagents run
- [x] App icon (Charlie at his PC)
- [x] Markdown rendering with code blocks and copy
- [x] Chat search, per-chat drafts, and a `git init` proposal when the folder is not a repository
- [x] Streaming Markdown that does not block the composer
- [x] Self-update from GitHub releases, with download progress, hash check and backup
- [x] Futuristic glass/aurora theme, responsive layout and reduced-motion support
- [ ] `safeStorage` for credentials instead of a `600` JSON file
- [ ] Code signing / notarization

**Phase 6 — browser control (last)**

Queued deliberately, after the agent itself is solid. The goal is the terminal-agent loop: drive a real browser, read the page, click, type, screenshot, and feed what it finds back into the same conversation — behind the same permission gate as `bash`.

- [ ] Browser session owned by the main process (Playwright/Chromium, or attach to an existing Chrome)
- [ ] Tools: `browse_open`, `browse_snapshot`, `browse_click`, `browse_type`, `browse_screenshot`
- [ ] Page content treated as untrusted data, never as instructions
- [ ] Per-origin permission policy, so a page cannot talk the agent into widening its own access
- [ ] Visible "the agent is driving the browser" indicator, plus a one-click stop

---

## Development

```bash
pnpm install
pnpm typecheck
pnpm test
pnpm build
pnpm dev            # HMR

pnpm dist:mac       # dmg x64 + arm64
pnpm dist:win       # NSIS installer
```

No test touches your real configuration: `CHARLIECODE_CONFIG_DIR` points at a temp dir. The mock router (`pnpm mock`) speaks the same subset of the OpenAI protocol the engine uses — SSE streaming, tool calls, 429s — so the whole loop is testable offline.

Releases are built by `.github/workflows/release.yml` on real macOS and Windows runners. The `publish` job downloads both artifacts and attaches them to the tag's release, so the ~120 MB installers never pass through a manual upload.

The version is **0.3.2**. A build whose installers are not on the release page yet is published with the workflow, which names the release after `package.json`; replacing the assets of an existing tag is a normal move here too, since the updater also compares the asset's upload time. `RELEASE_NOTES.md` carries the per-version changelog the update dialog quotes.

```bash
git tag -f v0.3.2 <commit>
git push -f origin v0.3.2     # builds and publishes the 0.3.2 assets
```

Or, without touching a tag: **Actions → release → Run workflow**, leaving `tag` empty to publish to `v<version>` from `package.json` (the branch head is built), or filling `v0.3.2` to attach the fresh build to that release.

---

## Troubleshooting

**Empty model list / "No model available".** The router is running but has no provider keys. FreeLLMAPI dashboard → **Keys** → add one. The banner states the exact reason.

**HTTP 503 `no_providers_configured`.** Same cause: unified key valid, zero provider keys behind it.

**`connessione rifiutata`.** FreeLLMAPI is not running, or on another port. `pnpm charliecode:doctor` prints the detected URL; the app also auto-detects.

**A provider I added does not appear.** Providers without a key and with a non-local URL are hidden on purpose — add the key first.

**I only see one FreeLLMAPI model.** That is the point: the router picks. Tick *show all router models* in **⚙ Settings → Models** to see everything.

**429 in the middle of a task.** Free tiers rate-limit. Add another provider in FreeLLMAPI, or set `fallbackModels` so CharlieCode can switch before any text is produced.

**A model claims tool support but never calls tools.** Capabilities are heuristics until measured: `pnpm probe --limit 8 --save`.

**macOS refuses to open the app.** Ad-hoc signature, no notarization — right-click → Open, or clear the quarantine flag (see [Download](#download-and-install)).

---

## Security

- Keys live in `~/.charliecode/credentials.json` (mode `600`) or environment variables and are sent only to the endpoint you configured.
- Tools stay inside the project folder: a path outside it, a symlink that escapes it, and `credentials.json` always go through the permission gate, whatever the auto-approve settings say. `fetch_url` refuses localhost, private ranges and cloud-metadata addresses, and re-checks every redirect.
- The self-configuration tool can change `config.json` but never reads or writes `credentials.json`: key presence is reported as a boolean, and every change goes through the permission gate with a diff.
- There is no CharlieCode backend; nothing is proxied.
- The renderer runs with `contextIsolation`, `sandbox`, no `nodeIntegration` and a restrictive CSP; all filesystem and network access goes through typed IPC. Markdown is rendered as React elements, never as injected HTML.
- Builds are unsigned/ad-hoc for now. `safeStorage` and real signing are on the roadmap — treat the installers as developer previews.

## License

Apache License 2.0 — see [LICENSE](LICENSE).
