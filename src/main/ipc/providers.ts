import { ipcMain } from 'electron'
import { resetProviderCache } from '../../engine/client'
import {
  deleteCredential,
  loadConfig,
  maskKey,
  resolveApiKey,
  saveConfig,
  writeCredentials
} from '../../engine/config'
import type { CharlieCodeConfig } from '../../engine/types'
import type { AddProviderPayload, ProviderStatus } from '../../shared/ipc'
import { platform } from '../platform'
import { tr } from '../../engine/i18n'

/**
 * Model providers as the drawer sees them: which ones exist, whether each has
 * a key, and the four small edits the panel makes (key, enable, all-models,
 * add). Nothing here calls a model; it only reads and writes the config.
 */

async function providerStatuses(config: CharlieCodeConfig): Promise<ProviderStatus[]> {
  const statuses: ProviderStatus[] = []
  for (const provider of config.providers) {
    const key = await resolveApiKey(platform, provider)
    statuses.push({
      id: provider.id,
      label: provider.label,
      baseUrl: provider.baseUrl,
      kind: provider.kind,
      enabled: provider.enabled,
      hasKey: Boolean(key.apiKey),
      keyHint: key.apiKey ? maskKey(key.apiKey) : key.hint,
      keySource: key.source,
      showAllModels: Boolean(provider.showAllModels),
      ...(provider.docs ? { docs: provider.docs } : {}),
      ...(provider.free ? { free: true } : {})
    })
  }
  return statuses
}

export function registerProvidersIpc(): void {
  ipcMain.handle('charliecode:providers:list', async (): Promise<ProviderStatus[]> => {
    const { config } = await loadConfig(platform)
    return providerStatuses(config)
  })

  ipcMain.handle(
    'charliecode:providers:set-key',
    async (_event, providerId: string, apiKey: string): Promise<ProviderStatus[]> => {
      const trimmed = apiKey.trim()
      if (trimmed) await writeCredentials(platform, providerId, trimmed)
      else await deleteCredential(platform, providerId)
      resetProviderCache()
      const { config } = await loadConfig(platform)
      return providerStatuses(config)
    }
  )

  ipcMain.handle(
    'charliecode:providers:toggle',
    async (_event, providerId: string, enabled: boolean): Promise<ProviderStatus[]> => {
      const { config } = await loadConfig(platform)
      const next: CharlieCodeConfig = {
        ...config,
        providers: config.providers.map((provider) =>
          provider.id === providerId ? { ...provider, enabled } : provider
        )
      }
      await saveConfig(platform, next)
      resetProviderCache()
      return providerStatuses(next)
    }
  )

  ipcMain.handle(
    'charliecode:providers:show-all-models',
    async (_event, providerId: string, showAll: boolean): Promise<ProviderStatus[]> => {
      const { config } = await loadConfig(platform)
      const next: CharlieCodeConfig = {
        ...config,
        providers: config.providers.map((provider) =>
          provider.id === providerId ? { ...provider, showAllModels: showAll } : provider
        )
      }
      await saveConfig(platform, next)
      resetProviderCache()
      return providerStatuses(next)
    }
  )

  ipcMain.handle(
    'charliecode:providers:add',
    async (_event, payload: AddProviderPayload): Promise<ProviderStatus[]> => {
      const id = payload.id.trim().toLowerCase().replace(/[^a-z0-9._-]/g, '-')
      const baseUrl = payload.baseUrl.trim().replace(/\/+$/, '')
      if (!id) throw new Error(tr("Serve un id per il provider."))
      if (!/^https?:\/\//i.test(baseUrl)) {
        throw new Error(tr("La base URL deve iniziare con http:// o https://"))
      }

      const { config } = await loadConfig(platform)
      if (config.providers.some((provider) => provider.id === id)) {
        throw new Error(tr("Esiste già un provider con id \"{0}\".", [id]))
      }

      const next: CharlieCodeConfig = {
        ...config,
        providers: [
          ...config.providers,
          {
            id,
            label: payload.label.trim() || id,
            baseUrl,
            kind: payload.kind === 'router' ? 'router' : 'direct',
            enabled: true
          }
        ]
      }
      await saveConfig(platform, next)
      resetProviderCache()
      return providerStatuses(next)
    }
  )
}
