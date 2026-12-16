import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { loadEnv } from 'payload/node'
import tsconfigPaths from 'vite-tsconfig-paths'
import { defineConfig } from 'vitest/config'

const dirname = path.dirname(fileURLToPath(import.meta.url))

loadEnv(path.resolve(dirname, 'dev'))

export default defineConfig({
  plugins: [tsconfigPaths({ ignoreConfigErrors: true })],
  test: {
    environment: 'node',
    globalSetup: ['dev/vitest.globalSetup.ts'],
    hookTimeout: 30_000,
    include: ['dev/**/*int.spec.ts'],
    maxWorkers: 4,
    testTimeout: 30_000,
  },
})
