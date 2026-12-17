import { cpSync, mkdirSync, rmSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const cloudDir = dirname(dirname(fileURLToPath(import.meta.url)))
const root = dirname(cloudDir)
const out = join(cloudDir, 'dist', 'public')

rmSync(out, { recursive: true, force: true })
mkdirSync(out, { recursive: true })
cpSync(join(root, 'site'), out, { recursive: true })

// The PWA builds with its own Vite config and lands under /app/.
const pwaDir = join(cloudDir, 'pwa')
execFileSync('pnpm', ['--dir', pwaDir, 'build'], { stdio: 'inherit' })
cpSync(join(pwaDir, 'dist'), join(out, 'app'), { recursive: true })
