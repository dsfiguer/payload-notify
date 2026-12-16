import { defineConfig, devices } from '@playwright/test'

const sessionPort = process.env.PORT ?? process.env.PPW_PORT_BASE
const port = sessionPort ?? '3000'

export default defineConfig({
  forbidOnly: Boolean(process.env.CI),
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  reporter: 'list',
  retries: process.env.CI ? 2 : 0,
  testDir: './dev',
  testMatch: '**/e2e.spec.ts',
  use: {
    baseURL: `http://localhost:${port}`,
    trace: 'on-first-retry',
  },
  webServer: {
    command: 'pnpm dev',
    reuseExistingServer: sessionPort !== undefined,
    url: `http://localhost:${port}/admin`,
  },
  workers: 1,
})
