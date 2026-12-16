import type { MenuItemConstructorOptions } from 'electron'
import type { AppCommand } from '../shared/ipc'
import { translate, type Language } from '../shared/i18n'

/**
 * The application menu, as data.
 *
 * It is built as a plain template so it can be tested without starting
 * Electron: the platform difference (an app menu on macOS, a Help menu with
 * About and updates on Windows and Linux) is just a branch here.
 */
export interface MenuContext {
  platform: NodeJS.Platform
  appName: string
  /** Defaults to English, the application default. */
  language?: Language
  /** Every custom item ends up here: the window decides what to do. */
  onCommand: (command: AppCommand) => void
  onOpenRepository: () => void
}

/** `Cmd` on macOS, `Ctrl` everywhere else: one spelling per platform. */
export function menuAccelerator(platform: NodeJS.Platform, key: string): string {
  return `${platform === 'darwin' ? 'Cmd' : 'Ctrl'}+${key}`
}

export const REPOSITORY_URL = 'https://github.com/carlolomello/CharlieCode'

export function appMenuTemplate(context: MenuContext): MenuItemConstructorOptions[] {
  const { platform, appName, onCommand, onOpenRepository } = context
  const language = context.language ?? 'en'
  const tr = (text: string, vars?: unknown[]): string => translate(language, text, vars)
  const mac = platform === 'darwin'

  const item = (
    label: string,
    command: AppCommand,
    accelerator?: string
  ): MenuItemConstructorOptions => ({
    label,
    ...(accelerator ? { accelerator } : {}),
    click: () => onCommand(command)
  })

  const preferences = item(tr('Preferenze…'), 'settings', menuAccelerator(platform, ','))
  const updates = item(tr('Controlla aggiornamenti…'), 'check-updates')
  const about = mac
    ? ({ role: 'about', label: tr('Informazioni su {0}', [appName]) } as MenuItemConstructorOptions)
    : item(tr('Informazioni su {0}', [appName]), 'about')
  const repository: MenuItemConstructorOptions = {
    label: tr('Repository su GitHub'),
    click: onOpenRepository
  }

  const template: MenuItemConstructorOptions[] = []

  if (mac) {
    // macOS wants the app menu first: About, Preferences and Quit live there,
    // not under File.
    template.push({
      label: appName,
      submenu: [
        about,
        { type: 'separator' },
        preferences,
        updates,
        { type: 'separator' },
        { role: 'services' },
        { type: 'separator' },
        { role: 'hide' },
        { role: 'hideOthers' },
        { role: 'unhide' },
        { type: 'separator' },
        { role: 'quit', label: tr('Esci da {0}', [appName]) }
      ]
    })
  }

  template.push({
    label: 'File',
    submenu: [
      item(tr('Nuova chat'), 'new-chat', menuAccelerator(platform, 'N')),
      item(tr('Cerca chat'), 'search-chats', menuAccelerator(platform, 'K')),
      item(tr('Apri progetto…'), 'open-project', menuAccelerator(platform, 'O')),
      ...(mac
        ? []
        : [
            { type: 'separator' } as MenuItemConstructorOptions,
            preferences,
            { type: 'separator' } as MenuItemConstructorOptions
          ]),
      // Closing the window and quitting are different things on macOS.
      mac
        ? ({ role: 'close', label: tr('Chiudi finestra') } as MenuItemConstructorOptions)
        : ({ role: 'quit', label: tr('Esci') } as MenuItemConstructorOptions)
    ]
  })

  template.push({
    label: tr('Modifica'),
    submenu: [
      { role: 'undo' },
      { role: 'redo' },
      { type: 'separator' },
      { role: 'cut' },
      { role: 'copy' },
      { role: 'paste' },
      ...(mac ? [{ role: 'pasteAndMatchStyle' } as MenuItemConstructorOptions] : []),
      { role: 'delete' },
      { role: 'selectAll' }
    ]
  })

  template.push({
    label: tr('Vista'),
    submenu: [
      { role: 'reload' },
      { role: 'forceReload' },
      { role: 'toggleDevTools' },
      { type: 'separator' },
      { role: 'resetZoom' },
      { role: 'zoomIn' },
      { role: 'zoomOut' },
      { type: 'separator' },
      { role: 'togglefullscreen' }
    ]
  })

  template.push({
    label: tr('Finestra'),
    submenu: mac
      ? [{ role: 'minimize' }, { role: 'zoom' }, { type: 'separator' }, { role: 'front' }]
      : [{ role: 'minimize' }, { role: 'zoom' }, { role: 'close' }]
  })

  template.push({
    label: tr('Aiuto'),
    submenu: mac ? [repository] : [about, updates, { type: 'separator' }, repository]
  })

  return template
}
