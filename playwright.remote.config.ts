import { defineConfig, devices } from '@playwright/test'

export default defineConfig({
  testDir: './tests', testMatch: 'remote.spec.ts', fullyParallel: false, workers: 1,
  timeout: 60_000, expect: { timeout: 15_000 },
  reporter: 'list', outputDir: 'test-results/remote',
  use: { baseURL: 'http://127.0.0.1:3100', trace: 'retain-on-failure' },
  projects: [{ name: 'remote-chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: { command: 'node scripts/start-remote-qa.mjs', url: 'http://127.0.0.1:3100', reuseExistingServer: false, timeout: 120_000 },
})
