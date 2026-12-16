import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { ipcMain } from 'electron'
import { dockerAvailable, hasBinary, probeEndpoint, scanLocalEndpoints } from '../../engine/local'
import type { DetectedLocal, RoutersStatus } from '../../shared/ipc'
import { platform } from '../platform'
import { tr } from '../../engine/i18n'

/**
 * Local routers and runtimes: is FreeLLMAPI or Ollama listening, what else is
 * on this machine, and the button that starts them. Probes only — no config,
 * no model calls.
 */

function launchRuntime(id: 'freellmapi' | 'ollama'): boolean {
  const label = id === 'freellmapi' ? 'FreeLLMAPI' : 'Ollama'
  const track = (child: ReturnType<typeof spawn>): void => {
    // Without this listener a missing binary emits an unhandled `error` and,
    // on Linux, can take the whole app down.
    child.on('error', (error) => {
      console.error(`[charliecode] impossibile avviare ${label}:`, error)
    })
    child.unref()
  }

  try {
    if (platform.id === 'darwin') {
      track(spawn('open', ['-a', label], { detached: true, stdio: 'ignore' }))
      return true
    }
    if (platform.isWindows) {
      const command = id === 'freellmapi' ? 'FreeLLMAPI' : 'ollama'
      track(
        spawn('cmd.exe', ['/c', 'start', '', command], {
          detached: true,
          stdio: 'ignore'
        })
      )
      return true
    }
    track(
      spawn(id === 'freellmapi' ? 'freellmapi' : 'ollama', ['serve'], {
        detached: true,
        stdio: 'ignore'
      })
    )
    return true
  } catch {
    return false
  }
}

export function registerRuntimesIpc(): void {
  ipcMain.handle('charliecode:routers:status', async (): Promise<RoutersStatus> => {
    const freePrimary = await probeEndpoint('http://127.0.0.1:31415/v1')
    const freeFallback = freePrimary.ok
      ? freePrimary
      : await probeEndpoint('http://127.0.0.1:3001/v1')
    const ollamaProbe = await probeEndpoint('http://localhost:11434/v1')
    const detected = await scanLocalEndpoints()

    const freellmapiInstalled =
      platform.id === 'darwin'
        ? existsSync('/Applications/FreeLLMAPI.app')
        : existsSync(join(process.env.LOCALAPPDATA ?? '', 'Programs', 'freellmapi', 'FreeLLMAPI.exe'))

    return {
      freellmapi: {
        id: 'freellmapi',
        label: 'FreeLLMAPI',
        running: freeFallback.ok,
        installed: freellmapiInstalled,
        baseUrl: freeFallback.baseUrl,
        hint: freeFallback.ok
          ? tr("{0} modelli dal router locale", [freeFallback.models ?? '?'])
          : tr("Router locale non in esecuzione")
      },
      ollama: {
        id: 'ollama',
        label: 'Ollama',
        running: ollamaProbe.ok,
        installed: hasBinary('ollama') || existsSync('/Applications/Ollama.app'),
        baseUrl: ollamaProbe.baseUrl,
        hint: ollamaProbe.ok
          ? tr("{0} modelli locali", [ollamaProbe.models ?? '?'])
          : tr("Nessun modello locale in ascolto su 11434")
      },
      detected: detected.map((entry): DetectedLocal => ({
        id: entry.preset.id,
        label: entry.preset.label,
        baseUrl: entry.preset.baseUrl,
        models: entry.models,
        needsKey: entry.preset.needsKey,
        docs: entry.preset.docs,
        startCommand: entry.preset.startCommand,
        container: entry.preset.container
      })),
      docker: await dockerAvailable()
    }
  })

  ipcMain.handle('charliecode:routers:launch', (_event, id: 'freellmapi' | 'ollama'): boolean => {
    return launchRuntime(id)
  })
}
