import { test, expect } from '@playwright/test'

const adminEnabled = Boolean(
  process.env.PLAYWRIGHT_ADMIN_USERNAME &&
  process.env.PLAYWRIGHT_ADMIN_PASSWORD
)

test.describe('Admin Console', () => {
  test.skip(!adminEnabled, 'Admin Playwright flow requires PLAYWRIGHT_ADMIN_* env vars')

  test('admin can open the dashboard and a device session view', async ({ page }) => {
    await page.goto('/admin/login')

    await page.getByLabel('Admin Username').fill(process.env.PLAYWRIGHT_ADMIN_USERNAME!)
    await page.getByLabel('Password').fill(process.env.PLAYWRIGHT_ADMIN_PASSWORD!)
    await page.getByRole('button', { name: /enter admin console/i }).click()

    await expect(page.getByRole('heading', { name: /your devices/i })).toBeVisible()

    await page.getByRole('link', { name: /desktop/i }).first().click()
    await page.getByRole('button', { name: 'Start session', exact: true }).click()
    await expect(page.locator('iframe')).toBeVisible()
  })
})
