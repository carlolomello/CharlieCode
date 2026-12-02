import { BrowserWindow } from 'electron'

/**
 * Broadcasts a change to every open window.
 *
 * The renderer keeps its own copy of the catalog and of the config, and both
 * change underneath it: a CLI profile is saved, the agent edits its own config
 * mid-turn. A stale picker is the visible symptom, so whoever changes the data
 * says so.
 */
function broadcast(channel: string): void {
  for (const window of BrowserWindow.getAllWindows()) {
    if (!window.isDestroyed()) window.webContents.send(channel)
  }
}

/** A CLI profile, provider or key changed: the model list is stale. */
export function notifyModelsChanged(): void {
  broadcast('charliecode:models:changed')
}

/** The config file changed: providers, plugins and routing may differ. */
export function notifyConfigChanged(): void {
  broadcast('charliecode:config:changed')
}
