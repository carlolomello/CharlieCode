import { describe, expect, it, vi } from 'vitest'
import type { AppCommand } from '../../shared/ipc'
import { runAppCommand, type AppCommandHandlers } from './app-commands'

function handlers(): AppCommandHandlers {
  return {
    openSettings: vi.fn(),
    startNewChat: vi.fn(),
    focusSearch: vi.fn(),
    openProject: vi.fn(),
    checkUpdates: vi.fn()
  }
}

const EXPECTED: Partial<Record<AppCommand, keyof AppCommandHandlers>> = {
  settings: 'openSettings',
  'new-chat': 'startNewChat',
  'search-chats': 'focusSearch',
  'open-project': 'openProject',
  'check-updates': 'checkUpdates'
}

describe('runAppCommand', () => {
  for (const [command, handler] of Object.entries(EXPECTED) as [
    AppCommand,
    keyof AppCommandHandlers
  ][]) {
    it(`runs only ${handler} for ${command}`, () => {
      const spy = handlers()
      runAppCommand(command, spy)

      expect(spy[handler]).toHaveBeenCalledTimes(1)
      for (const [name, fn] of Object.entries(spy)) {
        if (name !== handler) expect(fn).not.toHaveBeenCalled()
      }
    })
  }

  it('leaves about to the main process', () => {
    const spy = handlers()
    runAppCommand('about', spy)

    for (const fn of Object.values(spy)) expect(fn).not.toHaveBeenCalled()
  })
})
