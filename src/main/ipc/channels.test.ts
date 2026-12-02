import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * The IPC surface is a contract: what the preload bridge invokes must be
 * registered by the main process, and vice versa.
 *
 * After the handlers were split into `ipc/` modules, the realistic mistake is
 * no longer a typo: it is a channel that moved to another file and stopped
 * being registered, which only shows up when the user clicks that button. This
 * test reads both sides as text and compares the sets, so a move that loses a
 * handler fails here instead of in front of a beta tester.
 */

const ROOT = join(import.meta.dirname, '..', '..', '..')

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return sourceFiles(path)
    return /\.ts$/.test(entry.name) && !/\.test\.ts$/.test(entry.name) ? [path] : []
  })
}

function channelsIn(files: string[]): string[] {
  return files.flatMap((file) => readFileSync(file, 'utf8').match(/charliecode:[a-z0-9:-]+/g) ?? [])
}

describe('IPC channels', () => {
  const main = channelsIn(sourceFiles(join(ROOT, 'src', 'main')))
  const preload = channelsIn([join(ROOT, 'src', 'preload', 'index.ts')])

  it('registers exactly the channels the preload invokes', () => {
    expect([...new Set(main)].sort()).toEqual([...new Set(preload)].sort())
  })

  it('registers each channel once', () => {
    const files = sourceFiles(join(ROOT, 'src', 'main'))
    const registered = files.flatMap((file) => {
      const text = readFileSync(file, 'utf8')
      return [...text.matchAll(/ipcMain\.(?:handle|on)\(\s*'([^']+)'/g)].map((match) => match[1])
    })
    const duplicates = registered.filter((channel, index) => registered.indexOf(channel) !== index)
    expect(duplicates).toEqual([])
  })
})
