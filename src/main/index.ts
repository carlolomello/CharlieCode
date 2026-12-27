import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { app, BrowserWindow, dialog, ipcMain, Menu, nativeImage, shell } from 'electron'
import { applyConfigPatch, type AppConfigPatch } from '../engine/app-config'
import {
  deleteSessionAttachments,
  materializeModelHistory,
} from '../engine/attachments'
import { findModel, loadCatalog, pickDefaultModel } from '../engine/catalog'
import { complete, resetProviderCache } from '../engine/client'
import {
  CONFIG_FILE,
  CREDENTIALS_FILE,
  loadConfig,
  saveConfig
} from '../engine/config'
import {
  compactAgentContext,
  deleteAgentContext,
  readAgentContextStats,
} from '../engine/context-store'
import { contextBudget } from '../engine/context'
import { platform } from './platform'
import { registerLibraryIpc } from './ipc/library'
import { registerProvidersIpc } from './ipc/providers'
import { registerRuntimesIpc } from './ipc/runtimes'
import { registerChatIpc } from './ipc/chat'
import { registerRemoteIpc } from './ipc/remote'
import { RemoteBridge } from './remote/bridge'
import { cliStatus, registerClisIpc } from './ipc/clis'
import { registerWorkspaceIpc } from './ipc/workspace'
import { notifyConfigChanged, notifyModelsChanged } from './events'
import { checkForUpdates, cleanupPreviousBundles } from './updater'
import { appMenuTemplate, REPOSITORY_URL } from './menu'
import { normalizeLanguage, translate } from '../shared/i18n'
import { presenceSink, TurnPresence } from './presence'
import {
  deleteSession,
  listSessions,
  readSession,
  toChatHistory,
  updateSession,
  type SessionSummary
} from '../engine/sessions'
import { cliModelEntries } from '../engine/backends'
import { setEngineLanguage, tr } from '../engine/i18n'
import type {
  CharlieCodeConfig,
} from '../engine/types'
import type {
  AppInfo,
  ModelsResponse,
  UpdateCheckResult,
  UpdateStatus
} from '../shared/ipc'

/** Progress of a self-update, to every window that is open. */
function sendUpdateStatus(status: UpdateStatus): void {
  for (const window of BrowserWindow.getAllWindows()) {
    if (!window.isDestroyed()) window.webContents.send('charliecode:update:status', status)
  }
}


const OPEN_EXTERNAL_HOSTS = [
  'openrouter.ai',
  'github.com',
  'ollama.com',
  'lmstudio.ai',
  'aistudio.google.com',
  'console.groq.com',
  'cloud.cerebras.ai',
  'console.mistral.ai',
  'docs.vllm.ai',
  'huggingface.co',
  'freellmapi.com'
]

function isAllowedExternal(url: string): boolean {
  try {
    const parsed = new URL(url)
    // Local addresses are never on the silent list: a link to localhost could
    // trigger a GET on a local service, so it always asks first.
    if (parsed.protocol !== 'https:') return false
    return OPEN_EXTERNAL_HOSTS.some(
      (host) => parsed.hostname === host || parsed.hostname.endsWith(`.${host}`)
    )
  } catch {
    return false
  }
}

/**
 * Links the user clicked are untrusted content. Known documentation hosts over
 * HTTPS open directly; anything else, including local addresses, asks first
 * with the full URL visible. Silently refusing a link (the old allowlist)
 * looked like a broken click.
 */
async function openExternalWithConsent(rawUrl: string): Promise<boolean> {
  let url: URL
  try {
    url = new URL(rawUrl)
  } catch {
    return false
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return false

  if (isAllowedExternal(rawUrl)) {
    await shell.openExternal(rawUrl)
    return true
  }

  const options: Electron.MessageBoxOptions = {
    type: 'question',
    buttons: [tr("Apri nel browser"), 'Annulla'],
    defaultId: 1,
    cancelId: 1,
    noLink: true,
    message: tr("Aprire questo link?"),
    detail: rawUrl
  }
  const parent = BrowserWindow.getFocusedWindow()
  const { response } = parent
    ? await dialog.showMessageBox(parent, options)
    : await dialog.showMessageBox(options)
  if (response !== 0) return false
  await shell.openExternal(rawUrl)
  return true
}

function isAppNavigation(rawUrl: string): boolean {
  const devUrl = process.env.ELECTRON_RENDERER_URL
  if (devUrl) {
    try {
      return new URL(rawUrl).origin === new URL(devUrl).origin
    } catch {
      return false
    }
  }
  const appUrl = pathToFileURL(join(__dirname, '../renderer/index.html')).toString()
  return rawUrl === appUrl || rawUrl.startsWith(`${appUrl}#`)
}

function createWindow(): BrowserWindow {
  const window = new BrowserWindow({
    width: 1360,
    height: 900,
    // Narrow layouts need room to exist: at 980 the 1080px breakpoint only had
    // a 100px band, so the compact shell was effectively unreachable.
    minWidth: 720,
    minHeight: 600,
    show: false,
    backgroundColor: '#0b0e14',
    title: 'CharlieCode',
    // The title bar is never the system's: macOS keeps the traffic lights over
    // the sidebar, Windows and Linux hide the strip and let the OS draw its own
    // buttons over the app topbar. That grey bar was the only chrome ignoring
    // the theme.
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'hidden',
    ...(process.platform === 'darwin'
      ? { trafficLightPosition: { x: 16, y: 18 } }
      : { titleBarOverlay: { color: '#0f131b', symbolColor: '#cdd7e6', height: 40 } }),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  })

  window.once('ready-to-show', () => window.show())

  window.webContents.setWindowOpenHandler(({ url }) => {
    void openExternalWithConsent(url)
    return { action: 'deny' }
  })

  // A remote page loaded in this window would keep the preload bridge and
  // could call chat:start, changes:revert or skills:install. Only our own app
  // may navigate; links go to the browser, with consent.
  window.webContents.on('will-navigate', (event, url) => {
    if (isAppNavigation(url)) return
    event.preventDefault()
    void openExternalWithConsent(url)
  })
  window.webContents.on('will-attach-webview', (event) => {
    event.preventDefault()
  })

  // The app needs no camera, microphone, geolocation or notifications. Copy
  // still works: clipboard writes are the only permission we grant.
  // Reads are not granted: a renderer that can read the clipboard can exfiltrate
  // whatever the user copied. Copy and paste inside the app keep working.
  const allowedPermissions = new Set<string>(['clipboard-sanitized-write'])
  window.webContents.session.setPermissionRequestHandler(
    (_contents, permission, callback) => callback(allowedPermissions.has(permission))
  )
  window.webContents.session.setPermissionCheckHandler((_contents, permission) =>
    allowedPermissions.has(permission)
  )

  window.webContents.on('did-finish-load', () => {
    console.log('[charliecode] renderer loaded')
  })

  // In dev, surface renderer errors in the terminal: a React crash otherwise
  // only shows up in a DevTools window nobody opened.
  if (process.env.ELECTRON_RENDERER_URL) {
    window.webContents.on('console-message', (event) => {
      if (event.level === 'error' || event.level === 'warning') {
        console.log(`[renderer:${event.level}] ${event.message} (${event.sourceId}:${event.lineNumber})`)
      }
    })
  }

  window.webContents.on('render-process-gone', (_event, details) => {
    console.error('[charliecode] renderer crashed:', details.reason)
  })

  if (process.env.ELECTRON_RENDERER_URL) {
    void window.loadURL(process.env.ELECTRON_RENDERER_URL)
  } else {
    void window.loadFile(join(__dirname, '../renderer/index.html'))
  }

  return window
}

/** Token budget of the model in use, for the context badge and compaction. */
async function modelContextBudget(modelKey?: string): Promise<number> {
  const { config } = await loadConfig(platform)
  const { models } = await loadCatalog(platform, config)
  const entry =
    (modelKey ? findModel(models, modelKey) : undefined) ?? pickDefaultModel(models, config)
  return contextBudget(entry?.caps)
}


function registerIpc(): void {
  // Domain registrars: each file owns its channels, this only wires them.
  registerWorkspaceIpc()
  registerLibraryIpc()
  registerProvidersIpc()
  registerRuntimesIpc()
  // The drawer's own "Controlla aggiornamenti": the same check, but the user
  // is asking, so a previous "più tardi" does not silence it.
  ipcMain.handle('charliecode:updates:check', async (): Promise<UpdateCheckResult> => {
    const [window] = BrowserWindow.getAllWindows()
    return checkForUpdates(
      {
        window: window ?? null,
        configPath: (...segments) => platform.configPath(...segments),
        send: sendUpdateStatus
      },
      { manual: true }
    )
  })

  const appInfo = (config: CharlieCodeConfig, recovered?: string): AppInfo => {
    setEngineLanguage(config.language)
    return {
    version: app.getVersion(),
    language: config.language ?? 'en',
    platform: platform.id,
    configDir: platform.configDir,
    configPath: platform.configPath(CONFIG_FILE),
    credentialsPath: platform.configPath(CREDENTIALS_FILE),
    electron: process.versions.electron,
    workspacePath: config.workspace,
    recentWorkspaces: config.recentWorkspaces,
    defaultModel: config.defaultModel,
    effort: config.effort,
    ...(recovered ? { configRecovered: recovered } : {})
    }
  }

  ipcMain.handle('charliecode:info', async (): Promise<AppInfo> => {
    const { config, recovered } = await loadConfig(platform)
    return appInfo(config, recovered)
  })

  ipcMain.handle(
    'charliecode:config:set-language',
    async (_event, language: unknown): Promise<AppInfo> => {
      const { config } = await loadConfig(platform)
      const next: CharlieCodeConfig = {
        ...config,
        language: normalizeLanguage(language)
      }
      await saveConfig(platform, next)
      setEngineLanguage(next.language)
      await installMenu()
      notifyConfigChanged()
      return appInfo(next)
    }
  )

  ipcMain.handle('charliecode:models', async (): Promise<ModelsResponse> => {
    const { config } = await loadConfig(platform)
    const { models, errors } = await loadCatalog(platform, config)
    // CLI profiles are backends too: they appear in the same picker as native
    // models, so the user chooses one without leaving the conversation.
    const cli = await cliStatus()
    // The resolved default, not the raw config value: the renderer uses it to
    // repair a stale selection (a model whose provider is gone).
    return {
      models: [...models, ...cliModelEntries(cli.profiles)],
      errors,
      defaultModel: pickDefaultModel(models, config)?.key ?? config.defaultModel
    }
  })

  /* ----------------------------- agent CLIs ----------------------------- */

  /**
   * One question to the model the app already uses. CLI setup needs it: an
   * unknown CLI says in its own help which command prints its models, and a
   * model reads that far more reliably than a list of spellings.
   */
  const askModel = async (prompt: string): Promise<string> => {
    const { config } = await loadConfig(platform)
    const { models } = await loadCatalog(platform, config)
    const entry = pickDefaultModel(models, config)
    if (!entry) throw new Error(tr("Nessun modello configurato per leggere la CLI."))
    const { text } = await complete(
      {
        modelKey: entry.key,
        messages: [{ role: 'user', content: prompt }],
        maxOutputTokens: 400,
        temperature: 0
      },
      { platform, config, models }
    )
    return text
  }

  /**
   * Persists a patch the agent validated against the catalog of its turn. The
   * config is re-read first, so a change the user made in the drawer during the
   * turn is not overwritten by a stale snapshot.
   */
  const applyAgentConfig = async (
    patch: AppConfigPatch,
    validKeys?: string[]
  ): Promise<{ config: CharlieCodeConfig; path: string; summary: string }> => {
    const { config: current } = await loadConfig(platform)
    const result = applyConfigPatch(current, patch, validKeys)
    const path = await saveConfig(platform, result.config)
    resetProviderCache()
    notifyModelsChanged()
    notifyConfigChanged()
    return {
      config: result.config,
      path,
      summary: result.changes.join('\n')
    }
  }

  registerChatIpc({ presence, applyAgentConfig })
  registerRemoteIpc(remoteBridge)
  registerClisIpc({ askModel })

  ipcMain.handle('charliecode:open-external', async (_event, url: string): Promise<void> => {
    const opened = await openExternalWithConsent(url)
    if (!opened && !/^https?:/i.test(url)) throw new Error(tr("URL non consentito: {0}", [url]))
  })

  ipcMain.handle('charliecode:sessions:list', async (): Promise<SessionSummary[]> => {
    return listSessions(platform)
  })

  ipcMain.handle('charliecode:sessions:load', async (_event, id: string) => {
    return (await readSession(platform, id)) ?? null
  })

  ipcMain.handle('charliecode:sessions:delete', async (_event, id: string): Promise<boolean> => {
    const removed = await deleteSession(platform, id)
    await deleteAgentContext(platform, id)
    await deleteSessionAttachments(platform, id).catch(() => undefined)
    return removed
  })

  ipcMain.handle('charliecode:sessions:rename', async (_event, id: string, title: string) => {
    const trimmed = title.trim()
    if (!trimmed) return null
    return (await updateSession(platform, id, { title: trimmed })) ?? null
  })

  ipcMain.handle(
    'charliecode:context:stats',
    async (_event, sessionId: string, modelKey?: string) => {
      const budget = await modelContextBudget(modelKey)
      const session = await readSession(platform, sessionId)
      // Legacy sessions predate the sidecar: measure the transcript instead of
      // showing 0 tokens for a conversation that is clearly long.
      const fallback = session
        ? await materializeModelHistory(platform, toChatHistory(session))
        : []
      return readAgentContextStats(platform, sessionId, budget, fallback)
    }
  )

  ipcMain.handle(
    'charliecode:context:compact',
    async (_event, sessionId: string, modelKey?: string) => {
      const budget = await modelContextBudget(modelKey)
      const session = await readSession(platform, sessionId)
      const fallback = session
        ? await materializeModelHistory(platform, toChatHistory(session))
        : []
      return compactAgentContext(platform, sessionId, budget, fallback)
    }
  )

  ipcMain.handle('charliecode:open-config', async (): Promise<void> => {
    await shell.openPath(platform.configDir)
  })

}

const presence = new TurnPresence(
  presenceSink({
    platform: process.platform,
    window: () => BrowserWindow.getAllWindows()[0] ?? null,
    ...(process.platform === 'darwin'
      ? { dock: { setBadge: (text: string) => app.dock?.setBadge(text) } }
      : {})
  })
)

const remoteBridge = new RemoteBridge({
  platform,
  onStatus: (status) => {
    for (const window of BrowserWindow.getAllWindows()) {
      if (!window.isDestroyed() && !window.webContents.isDestroyed()) {
        window.webContents.send('charliecode:remote:changed', status)
      }
    }
  }
})

/** The menu is data; this is the only place that turns it into a real one. */
async function installMenu(): Promise<void> {
  const { config } = await loadConfig(platform)
  setEngineLanguage(config.language ?? 'en')
  Menu.setApplicationMenu(
    Menu.buildFromTemplate(
      appMenuTemplate({
        platform: process.platform,
        appName: 'CharlieCode',
        language: config.language ?? 'en',
        onCommand: (command) => {
          const [window] = BrowserWindow.getAllWindows()
          // About is the one item the window does not handle: each platform
          // renders it with its own native surface.
          if (command === 'about') {
            if (process.platform === 'darwin') app.showAboutPanel()
            else if (window && !window.isDestroyed()) void showAboutDialog(window)
            return
          }
          if (!window || window.isDestroyed()) return
          window.webContents.send('charliecode:app:command', command)
        },
        onOpenRepository: () => void shell.openExternal(REPOSITORY_URL)
      })
    )
  )
}

/** Windows has no about panel: the same content, in a native dialog. */
async function showAboutDialog(window: BrowserWindow): Promise<void> {
  const { config } = await loadConfig(platform)
  const language = config.language ?? 'en'
  const tr = (text: string, vars?: unknown[]): string => translate(language, text, vars)
  const result = await dialog.showMessageBox(window, {
    type: 'info',
    title: tr('Informazioni su CharlieCode'),
    message: `CharlieCode ${app.getVersion()}`,
    detail: [
      tr('Un agente di coding con una GUI vera.'),
      `Electron ${process.versions.electron} · ${process.platform}/${process.arch}`,
      '',
      REPOSITORY_URL
    ].join('\n'),
    buttons: ['OK', tr('Apri il sito')],
    defaultId: 0,
    cancelId: 0,
    noLink: true
  })
  if (result.response === 1) void shell.openExternal(REPOSITORY_URL)
}

app.setName('CharlieCode')

// Windows groups the taskbar entry, and later the notifications, by this id: it
// must be the same appId electron-builder writes into the installed shortcut.
if (process.platform === 'win32') app.setAppUserModelId('co.charliecode.app')

/**
 * In development Electron runs from `node_modules`, so the Dock would show the
 * Electron name and logo. Point it at our own icon; a packaged build already
 * gets both from the bundle (Info.plist + icon.icns).
 */
if (process.platform === 'darwin' && !app.isPackaged) {
  const devIcon = join(__dirname, '../../build/icon.png')
  if (existsSync(devIcon)) {
    const image = nativeImage.createFromPath(devIcon)
    if (!image.isEmpty()) app.dock?.setIcon(image)
  }
}

// Two instances would write the same config, sessions and context sidecars.
// The second one hands focus to the first and exits.
const gotSingleInstanceLock = app.requestSingleInstanceLock()

if (!gotSingleInstanceLock) {
  app.quit()
} else {
  app.on('second-instance', () => {
    const [window] = BrowserWindow.getAllWindows()
    if (!window) return
    if (window.isMinimized()) window.restore()
    window.show()
    window.focus()
  })

  app.whenReady().then(() => {
    registerIpc()
    const window = createWindow()
    void installMenu()
    void loadConfig(platform).then(({ config }) => {
      remoteBridge.setWorkspaces(
        [config.workspace, ...config.recentWorkspaces].filter(
          (path): path is string => typeof path === 'string' && path.length > 0
        )
      )
      return remoteBridge.init()
    })

    if (process.platform === 'darwin') {
      app.setAboutPanelOptions({
        applicationName: 'CharlieCode',
        applicationVersion: app.getVersion(),
        version: app.getVersion(),
        copyright: '© 2026 CharlieCode',
        website: REPOSITORY_URL
      })
    }

    // The bundle an update replaced is kept until a launch gets this far, so a
    // build that does not start still has its backup next to the app. The
    // removal waits a little: deleting it the instant the window loaded raced
    // with the processes of the previous app still shutting down, and left
    // the backup half deleted.
    window.webContents.once('did-finish-load', () => {
      setTimeout(() => void cleanupPreviousBundles(), 10_000)
    })

    // A new release is offered once the window is up: a dialog before the app
    // is visible looks like a crash. Offline is the normal case, and a failed
    // check stays silent.
    setTimeout(() => {
      void loadConfig(platform).then(({ config }) =>
        checkForUpdates({
          window,
          configPath: (...segments) => platform.configPath(...segments),
          language: config.language ?? 'en',
          send: sendUpdateStatus
        })
      )
    }, 2_500)

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow()
    })
  })
}

app.on('before-quit', () => {
  void remoteBridge.stop()
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
