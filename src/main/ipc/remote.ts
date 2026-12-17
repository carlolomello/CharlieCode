import { ipcMain } from 'electron'
import type {
  RemoteSettingsPatch,
  RemoteStatus
} from '../../shared/remote'
import type { RemoteBridge } from '../remote/bridge'
import { loadConfig } from '../../engine/config'
import { platform } from '../platform'

/**
 * IPC domain for remote work. Every handler talks to the one bridge instance
 * owned by the bootstrap; the renderer never receives the desktop secret.
 */
export function registerRemoteIpc(bridge: RemoteBridge): void {
  const refreshWorkspaces = async (): Promise<void> => {
    const { config } = await loadConfig(platform)
    bridge.setWorkspaces(
      [config.workspace, ...config.recentWorkspaces].filter(
        (path): path is string => typeof path === 'string' && path.length > 0
      )
    )
  }

  // The renderer cannot change the workspace list while the bridge starts, so
  // sync here before reporting status.
  void refreshWorkspaces()

  ipcMain.handle('charliecode:remote:status', async (): Promise<RemoteStatus> => {
    await refreshWorkspaces()
    return bridge.status()
  })

  ipcMain.handle(
    'charliecode:remote:update',
    async (_event, patch: RemoteSettingsPatch): Promise<RemoteStatus> => {
      await refreshWorkspaces()
      return bridge.updateSettings(patch ?? {})
    }
  )

  ipcMain.handle('charliecode:remote:pairing-start', async () => {
    await refreshWorkspaces()
    return bridge.startPairing()
  })

  ipcMain.handle('charliecode:remote:devices:revoke', async (_event, id: string) => {
    if (typeof id !== 'string' || !id) throw new Error('Dispositivo non valido.')
    return bridge.revokeDevice(id)
  })
}
