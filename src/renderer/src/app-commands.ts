import type { AppCommand } from '../../shared/ipc'
import { t } from './i18n'

/**
 * What each application-menu command does inside the window.
 *
 * The menu sends an id and nothing else, so this table is the only place where
 * a command becomes an action: the effect in `App` stays one line and the
 * mapping can be tested without a DOM. Adding an item means adding a case here
 * and a label in `src/main/menu.ts`, nowhere else.
 */
export interface AppCommandHandlers {
  /** Opens the settings drawer on the Models pane. */
  openSettings: () => void
  startNewChat: () => void
  focusSearch: () => void
  openProject: () => void
  checkUpdates: () => void
}

export function runAppCommand(command: AppCommand, handlers: AppCommandHandlers): void {
  switch (command) {
    case 'settings':
      handlers.openSettings()
      return
    case t("new-chat"):
      handlers.startNewChat()
      return
    case 'search-chats':
      handlers.focusSearch()
      return
    case 'open-project':
      handlers.openProject()
      return
    case 'check-updates':
      handlers.checkUpdates()
      return
    case 'about':
      // The main process shows its native about surface: the window has nothing to do.
      return
  }
}
