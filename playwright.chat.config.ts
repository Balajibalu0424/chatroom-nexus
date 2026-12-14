import { defineConfig, devices } from '@playwright/test'

export default defineConfig({
  testDir: './tests', testMatch: 'chat-reliability.spec.ts', workers: 1, fullyParallel: false,
  timeout: 45_000, expect: { timeout: 10_000 }, reporter: 'list', outputDir: 'test-results/chat',
  use: { baseURL: 'http://127.0.0.1:3200', serviceWorkers: 'block', trace: 'retain-on-failure' },
  projects: [{ name: 'chat-chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: { command: `"${process.execPath}" scripts/start-chat-qa.mjs`, url: 'http://127.0.0.1:3200', reuseExistingServer: false, timeout: 120_000 },
})
