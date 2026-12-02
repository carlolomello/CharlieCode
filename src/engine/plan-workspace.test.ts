import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { describe, expect, it } from 'vitest'
import { createPlanWorkspace } from './plan-workspace'

const execFileAsync = promisify(execFile)

/** `git` with an argv array; promisify's overload only types the file name. */
function git(args: string[]): Promise<{ stdout: string }> {
  return execFileAsync('git', args)
}

describe('plan workspace', () => {
  it('copia il progetto e lascia intatto l’originale', async () => {
    const root = await mkdtemp(join(tmpdir(), 'charliecode-plan-'))
    const workspace = join(root, 'progetto')
    await mkdir(workspace)
    await mkdir(join(workspace, 'node_modules', 'pkg'), { recursive: true })
    await writeFile(join(workspace, 'nota.txt'), 'originale', 'utf8')
    await writeFile(join(workspace, 'node_modules', 'pkg', 'index.js'), 'x', 'utf8')

    const copy = await createPlanWorkspace(workspace)
    try {
      expect(copy.via).toBe('copy')
      expect(await readFile(join(copy.path, 'nota.txt'), 'utf8')).toBe('originale')
      // `node_modules` is skipped: the copy must be quick even on a big project.
      expect(existsSync(join(copy.path, 'node_modules'))).toBe(false)

      await writeFile(join(copy.path, 'nota.txt'), 'modificato', 'utf8')
      await writeFile(join(copy.path, 'nuovo.txt'), 'roba', 'utf8')
      expect(await readFile(join(workspace, 'nota.txt'), 'utf8')).toBe('originale')
      expect(existsSync(join(workspace, 'nuovo.txt'))).toBe(false)
    } finally {
      await copy.dispose()
      await rm(root, { recursive: true, force: true })
    }

    expect(existsSync(copy.path)).toBe(false)
  })

  it('usa un worktree per un repository e non sposta il branch', async () => {
    const root = await mkdtemp(join(tmpdir(), 'charliecode-plan-git-'))
    const workspace = join(root, 'repo')
    await mkdir(workspace)
    await git(['-C', workspace, 'init'])
    await git(['-C', workspace, 'config', 'user.email', 'test@example.com'])
    await git(['-C', workspace, 'config', 'user.name', 'Test'])
    await writeFile(join(workspace, 'nota.txt'), 'committata', 'utf8')
    await git(['-C', workspace, 'add', '.'])
    await git(['-C', workspace, 'commit', '-m', 'primo'])

    const before = (await git(['-C', workspace, 'rev-parse', '--abbrev-ref', 'HEAD'])).stdout.trim()
    const copy = await createPlanWorkspace(workspace)
    try {
      expect(copy.via).toBe('git-worktree')
      expect(await readFile(join(copy.path, 'nota.txt'), 'utf8')).toBe('committata')
      await writeFile(join(copy.path, 'nota.txt'), 'modificata nella copia', 'utf8')
      expect(await readFile(join(workspace, 'nota.txt'), 'utf8')).toBe('committata')
    } finally {
      await copy.dispose()
    }

    expect(existsSync(copy.path)).toBe(false)
    // The branch the user is on did not move: the plan ran on a detached head.
    const after = (await git(['-C', workspace, 'rev-parse', '--abbrev-ref', 'HEAD'])).stdout.trim()
    expect(after).toBe(before)
    expect(after).not.toBe('HEAD')
    await rm(root, { recursive: true, force: true })
  })
})
