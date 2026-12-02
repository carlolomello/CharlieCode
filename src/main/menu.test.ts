import { describe, expect, it, vi } from 'vitest'
import type { MenuItemConstructorOptions } from 'electron'
import { appMenuTemplate, menuAccelerator, REPOSITORY_URL } from './menu'
import type { AppCommand } from '../shared/ipc'

const submenu = (item: MenuItemConstructorOptions | undefined): MenuItemConstructorOptions[] =>
  (item?.submenu as MenuItemConstructorOptions[] | undefined) ?? []

const byLabel = (
  items: MenuItemConstructorOptions[],
  label: string
): MenuItemConstructorOptions | undefined => items.find((item) => item.label === label)

const click = (item: MenuItemConstructorOptions | undefined): void => {
  const handler = item?.click as unknown as (() => void) | undefined
  handler?.()
}

const menu = (platform: NodeJS.Platform) => {
  const onCommand = vi.fn<(command: AppCommand) => void>()
  const onOpenRepository = vi.fn()
  const template = appMenuTemplate({
    platform,
    appName: 'CharlieCode',
    onCommand,
    onOpenRepository
  })
  return { template, onCommand, onOpenRepository }
}

describe('menuAccelerator', () => {
  it('usa Cmd su macOS e Ctrl altrove', () => {
    expect(menuAccelerator('darwin', ',')).toBe('Cmd+,')
    expect(menuAccelerator('win32', ',')).toBe('Ctrl+,')
    expect(menuAccelerator('linux', 'N')).toBe('Ctrl+N')
  })
})

describe('appMenuTemplate su macOS', () => {
  it('mette Informazioni, Preferenze e aggiornamenti nel menu dell’app', () => {
    const { template, onCommand } = menu('darwin')
    expect(template[0]?.label).toBe('CharlieCode')

    const app = submenu(template[0])
    expect(app.some((item) => item.role === 'about')).toBe(true)

    const preferences = byLabel(app, 'Preferenze…')
    expect(preferences?.accelerator).toBe('Cmd+,')
    click(preferences)
    expect(onCommand).toHaveBeenCalledWith('settings')

    click(byLabel(app, 'Controlla aggiornamenti…'))
    expect(onCommand).toHaveBeenCalledWith('check-updates')

    expect(app.some((item) => item.role === 'services')).toBe(true)
    expect(app.some((item) => item.role === 'quit')).toBe(true)
  })

  it('tiene le Preferenze fuori da File e chiude la finestra, non l’app', () => {
    const { template } = menu('darwin')
    const file = submenu(byLabel(template, 'File'))
    expect(byLabel(file, 'Preferenze…')).toBeUndefined()
    expect(file.some((item) => item.role === 'close')).toBe(true)
    expect(file.some((item) => item.role === 'quit')).toBe(false)
  })
})

describe('appMenuTemplate su Windows e Linux', () => {
  it('non ha il menu dell’app e mette tutto dove lo cerca un utente Windows', () => {
    const { template, onCommand } = menu('win32')
    expect(template[0]?.label).toBe('File')

    const file = submenu(template[0])
    const preferences = byLabel(file, 'Preferenze…')
    expect(preferences?.accelerator).toBe('Ctrl+,')
    click(preferences)
    expect(onCommand).toHaveBeenCalledWith('settings')
    expect(file.some((item) => item.role === 'quit')).toBe(true)

    const help = submenu(byLabel(template, 'Aiuto'))
    expect(byLabel(help, 'Informazioni su CharlieCode')).toBeDefined()
    click(byLabel(help, 'Informazioni su CharlieCode'))
    expect(onCommand).toHaveBeenCalledWith('about')
    expect(byLabel(help, 'Controlla aggiornamenti…')).toBeDefined()
  })

  it('le scorciatoie usano Ctrl', () => {
    const { template } = menu('win32')
    const file = submenu(byLabel(template, 'File'))
    expect(byLabel(file, 'Nuova chat')?.accelerator).toBe('Ctrl+N')
    expect(byLabel(file, 'Cerca chat')?.accelerator).toBe('Ctrl+K')
    expect(byLabel(file, 'Apri progetto…')?.accelerator).toBe('Ctrl+O')
  })
})

describe('voci comuni', () => {
  it('Nuova chat, Cerca chat e Apri progetto chiamano il comando giusto', () => {
    const { template, onCommand } = menu('darwin')
    const file = submenu(byLabel(template, 'File'))
    click(byLabel(file, 'Nuova chat'))
    click(byLabel(file, 'Cerca chat'))
    click(byLabel(file, 'Apri progetto…'))
    expect(onCommand.mock.calls.map(([command]) => command)).toEqual([
      'new-chat',
      'search-chats',
      'open-project'
    ])
  })

  it('Modifica porta i role di testo su entrambe le piattaforme', () => {
    for (const platform of ['darwin', 'win32'] as const) {
      const { template } = menu(platform)
      const roles = submenu(byLabel(template, 'Modifica')).map((item) => item.role)
      expect(roles).toEqual(
        expect.arrayContaining(['undo', 'redo', 'cut', 'copy', 'paste', 'selectAll'])
      )
    }
  })

  it('Aiuto apre il repository, su ogni piattaforma', () => {
    for (const platform of ['darwin', 'win32'] as const) {
      const { template, onOpenRepository } = menu(platform)
      click(byLabel(submenu(byLabel(template, 'Aiuto')), 'Repository su GitHub'))
      expect(onOpenRepository).toHaveBeenCalledTimes(1)
    }
    expect(REPOSITORY_URL).toMatch(/github\.com\/carlolomello\/CharlieCode/)
  })

  it('Vista e Finestra ci sono sempre', () => {
    const { template } = menu('win32')
    expect(byLabel(template, 'Vista')).toBeDefined()
    expect(byLabel(template, 'Finestra')).toBeDefined()
  })
})
