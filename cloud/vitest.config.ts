import { resolve } from 'node:path'
import { cloudflareTest, readD1Migrations } from '@cloudflare/vitest-pool-workers'
import { defineConfig } from 'vitest/config'

const migrationsDir = resolve(import.meta.dirname, 'migrations')

export default defineConfig({
  plugins: [
    cloudflareTest(async () => ({
      wrangler: { configPath: './wrangler.toml' },
      miniflare: {
        bindings: {
          TEST_MIGRATIONS: await readD1Migrations(migrationsDir),
          SESSION_SECRET: 'test-session-secret'
        }
      }
    }))
  ],
  test: {
    setupFiles: ['./test/apply-migrations.ts']
  }
})
