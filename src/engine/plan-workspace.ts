import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { cp, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'

/**
 * A disposable copy of the project, for CLIs that cannot be told to stay
 * read-only.
 *
 * Plan mode promises the user that nothing will be written. A profile with
 * `planArgs` keeps that promise with a flag; one without it would have the CLI
 * writing into the real folder. Running the turn on a copy keeps the promise
 * whatever the CLI does, and the copy is deleted afterwards.
 *
 * What this does *not* do is sandbox the process: a CLI that writes outside
 * its working directory (a cache, `$HOME`, `/tmp`) still does. That is the
 * CLI's own permission model, and no argument of ours changes it — which is
 * why the flag, when it exists, is still the better answer.
 */

/** Folders a plan never reads, and that would make the copy slow or huge. */
const SKIPPED = new Set([
  '.git',
  'node_modules',
  'dist',
  'out',
  'build',
  'coverage',
  '.next',
  '.turbo',
  '.cache',
  '.venv',
  'venv',
  '__pycache__'
])

export interface PlanWorkspace {
  path: string
  /** How the isolation was obtained. */
  via: 'git-worktree' | 'copy'
  dispose(): Promise<void>
}

function git(args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn('git', args, { stdio: ['ignore', 'pipe', 'pipe'] })
    let output = ''
    child.stdout?.on('data', (chunk: Buffer) => {
      output += chunk.toString()
    })
    child.stderr?.on('data', (chunk: Buffer) => {
      output += chunk.toString()
    })
    child.on('error', reject)
    child.on('close', (code) => {
      if (code === 0) resolve(output)
      else reject(new Error(`git ${args.join(' ')}: uscita ${code} ${output.trim()}`))
    })
  })
}

/**
 * A detached worktree: cheap, the CLI keeps a real git repo, and no branch the
 * user is on can move. The objects a commit adds land in the shared `.git`,
 * never in the working tree.
 */
async function fromWorktree(
  workspace: string,
  parent: string
): Promise<PlanWorkspace | undefined> {
  if (!existsSync(join(workspace, '.git'))) return undefined
  const path = join(parent, 'piano')

  try {
    await git(['-C', workspace, 'worktree', 'add', '--detach', path, 'HEAD'])
  } catch {
    await rm(path, { recursive: true, force: true }).catch(() => undefined)
    return undefined
  }

  return {
    path,
    via: 'git-worktree',
    dispose: async () => {
      await git(['-C', workspace, 'worktree', 'remove', '--force', path]).catch(() => undefined)
      await rm(path, { recursive: true, force: true }).catch(() => undefined)
      await rm(parent, { recursive: true, force: true }).catch(() => undefined)
    }
  }
}

/** The fallback: a filtered copy, for a project that is not a repository. */
async function fromCopy(workspace: string, parent: string): Promise<PlanWorkspace> {
  const path = join(parent, 'piano')
  await cp(workspace, path, {
    recursive: true,
    filter: (source) => !SKIPPED.has(basename(source))
  })
  return {
    path,
    via: 'copy',
    dispose: async () => {
      await rm(parent, { recursive: true, force: true }).catch(() => undefined)
    }
  }
}

export async function createPlanWorkspace(workspace: string): Promise<PlanWorkspace> {
  const parent = await mkdtemp(join(tmpdir(), 'charliecode-piano-'))
  const worktree = await fromWorktree(workspace, parent)
  if (worktree) return worktree

  try {
    return await fromCopy(workspace, parent)
  } catch (error) {
    await rm(parent, { recursive: true, force: true }).catch(() => undefined)
    throw error
  }
}
