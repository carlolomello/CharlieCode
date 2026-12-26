import { existsSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { BrowserWindow, dialog, ipcMain, shell } from 'electron'
import { globalAgentsPath } from '../../engine/agents'
import {
  changeDiff,
  initRepository,
  listChanges,
  revertChange,
  workspacePath
} from '../../engine/changes'
import { loadConfig, saveConfig } from '../../engine/config'
import { listSessions } from '../../engine/sessions'
import { listWorkspaceDir, readWorkspaceFile } from '../../engine/workspace-files'
import type {
  WorkspaceChange,
  WorkspaceChanges,
  WorkspaceDirListing,
  WorkspaceFile
} from '../../shared/ipc'
import { forgetWorkspace, rememberWorkspace } from '../config-edit'
import { assertDirectory, assertWorkspace } from '../guards'
import { platform } from '../platform'
import { tr } from '../../engine/i18n'

/**
 * The handlers that own "which folder we are working in": choosing it, opening
 * it outside the app, browsing it, its git changes and the two files the user
 * edits by hand (global instructions).
 *
 * Every path that arrives from the renderer is re-checked here: `assertWorkspace`
 * against what the user actually opened, `assertDirectory` for the read-only
 * browser.
 */
export function registerWorkspaceIpc(): void {
  ipcMain.handle('charliecode:workspace:pick', async (event): Promise<{ path?: string }> => {
    const window = BrowserWindow.fromWebContents(event.sender)
    const options: Electron.OpenDialogOptions = {
      title: tr("Scegli il progetto"),
      buttonLabel: tr("Apri progetto"),
      properties: ['openDirectory', 'createDirectory', 'promptToCreate']
    }
    const result = window
      ? await dialog.showOpenDialog(window, options)
      : await dialog.showOpenDialog(options)
    const picked = result.filePaths[0]
    if (result.canceled || !picked) return {}

    const { config } = await loadConfig(platform)
    await saveConfig(platform, rememberWorkspace(config, picked))
    return { path: picked }
  })

  ipcMain.handle(
    'charliecode:workspace:use',
    async (_event, path: string): Promise<{ path?: string }> => {
      if (!path) return {}
      const valid = await assertDirectory(path)
      const { config } = await loadConfig(platform)
      // A stored session can point at a folder older than the last eight, so it
      // may enter the recent list again. Any other folder must already be
      // known: accepting an arbitrary existing directory here let the renderer
      // widen the allow-list by itself.
      const known = [config.workspace, ...config.recentWorkspaces]
        .filter((entry): entry is string => Boolean(entry))
        .map((entry) => resolve(entry))
      if (!known.includes(resolve(valid))) {
        const sessions = await listSessions(platform)
        const fromSession = sessions.some(
          (session) =>
            typeof session.workspacePath === 'string' &&
            resolve(session.workspacePath) === resolve(valid)
        )
        if (!fromSession) throw new Error(tr("Progetto non valido o non aperto di recente."))
      }
      await saveConfig(platform, rememberWorkspace(config, valid))
      return { path: valid }
    }
  )

  ipcMain.handle(
    'charliecode:workspace:forget',
    async (_event, path: string): Promise<{ recentWorkspaces: string[] }> => {
      if (typeof path !== 'string' || !path.trim()) return { recentWorkspaces: [] }
      const { config } = await loadConfig(platform)
      const next = forgetWorkspace(config, path)
      await saveConfig(platform, next)
      return { recentWorkspaces: next.recentWorkspaces }
    }
  )

  ipcMain.handle('charliecode:workspace:open', async (): Promise<void> => {
    const { config } = await loadConfig(platform)
    if (config.workspace) await shell.openPath(config.workspace)
  })

  ipcMain.handle(
    'charliecode:workspace:tree',
    async (_event, workspace: string, path?: string): Promise<WorkspaceDirListing> => {
      // The renderer is untrusted: browsing and reading require a project the
      // user actually opened, not just any folder that exists on disk.
      const root = await assertWorkspace(workspace)
      return listWorkspaceDir(root, path ?? '')
    }
  )

  ipcMain.handle(
    tr("charliecode:workspace:file"),
    async (_event, workspace: string, path: string): Promise<WorkspaceFile> => {
      const root = await assertWorkspace(workspace)
      return readWorkspaceFile(root, path)
    }
  )

  ipcMain.handle('charliecode:agents:open-global', async (): Promise<void> => {
    const path = globalAgentsPath(platform)
    if (!existsSync(path)) {
      await writeFile(
        path,
        tr("# Istruzioni globali per CharlieCode\n\nValgono per ogni progetto aperto. Le istruzioni nel `AGENTS.md` del progetto\nhanno priorità su queste.\n\n- Rispondi in italiano.\n- Preferisci soluzioni semplici e leggibili.\n- Prima di modificare un file, spiega cosa stai cambiando.\n"),
        'utf8'
      )
    }
    await shell.openPath(path)
  })

  ipcMain.handle(
    'charliecode:changes:list',
    async (_event, workspace: string): Promise<WorkspaceChanges> => {
      const valid = await assertWorkspace(workspace)
      return listChanges(valid)
    }
  )

  ipcMain.handle(
    'charliecode:changes:init',
    async (_event, workspace: string): Promise<WorkspaceChanges> => {
      const valid = await assertWorkspace(workspace)
      return initRepository(valid)
    }
  )

  ipcMain.handle(
    'charliecode:changes:diff',
    async (_event, payload: { workspace: string; path: string }) => {
      const valid = await assertWorkspace(payload.workspace)
      return changeDiff(valid, payload.path)
    }
  )

  ipcMain.handle(
    'charliecode:changes:revert',
    async (
      _event,
      payload: { workspace: string; change: WorkspaceChange }
    ): Promise<WorkspaceChanges> => {
      const valid = await assertWorkspace(payload.workspace)
      await revertChange(valid, payload.change)
      return listChanges(valid)
    }
  )

  ipcMain.handle(
    tr("charliecode:file:open"),
    async (_event, payload: { workspace: string; path: string }): Promise<void> => {
      const valid = await assertWorkspace(payload.workspace)
      const target = workspacePath(valid, payload.path)
      const error = await shell.openPath(target)
      if (error) throw new Error(error)
    }
  )
}
