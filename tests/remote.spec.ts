import { test, expect } from '@playwright/test'

const overview = {
  gateway: 'ready', checkedAt: new Date().toISOString(), auditAvailable: true,
  devices: [
    { id: 'desktop', label: 'Studio desktop', platform: 'windows', configured: true, connection: 'online' },
    { id: 'laptop', label: 'Travel laptop', platform: 'windows', configured: true, connection: 'offline' },
  ],
  activity: [{ id: '1', action: 'launch_desktop', deviceLabel: 'Studio desktop', createdAt: new Date().toISOString() }],
}

test.beforeEach(async ({ page }) => {
  await page.route('**/api/admin/overview', route => route.fulfill({ json: overview }))
  await page.route('https://mesh.chatroom.balajios.xyz/**', route => route.fulfill({ contentType: 'text/html', body: '<h1>MeshCentral test viewer</h1><button>Connect</button>' }))
  await page.goto('/admin/login')
  await page.getByLabel('Admin Username').fill('remote-qa')
  await page.getByLabel('Password', { exact: true }).fill('remote-qa-password')
  await page.getByRole('button', { name: 'Enter Admin Console' }).click()
  await expect(page.getByRole('heading', { name: 'Your devices', exact: true })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Studio desktop', exact: true })).toBeVisible()
})

test('device search, favourites and status filters work without launching remote control', async ({ page }) => {
  let launches = 0
  page.on('request', req => { if (req.url().endsWith('/launch')) launches++ })
  await expect(page.getByText('Agent online', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Favourite Travel laptop', exact: true }).click()
  await page.getByRole('button', { name: 'Favourites', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Studio desktop' })).toHaveCount(0)
  await expect(page.getByRole('heading', { name: 'Travel laptop' })).toBeVisible()
  await page.reload()
  await page.getByRole('button', { name: 'Favourites', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Travel laptop' })).toBeVisible()
  await page.getByRole('button', { name: 'All', exact: true }).click()
  await page.getByLabel('Search devices').fill('missing')
  await expect(page.getByText('No matching devices')).toBeVisible()
  await page.getByRole('button', { name: 'Clear filters' }).click()
  await page.getByRole('button', { name: 'Online', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Travel laptop' })).toHaveCount(0)
  expect(launches).toBe(0)
})

test('explicit launches, fresh reconnects, mode confirmation and teardown work', async ({ page }) => {
  const modes: string[] = []
  await page.route('**/api/admin/devices/*/launch', async route => {
    modes.push(route.request().postDataJSON().mode)
    await route.fulfill({ json: { url: `https://mesh.chatroom.balajios.xyz/?test=${modes.length}`, auditRecorded: true, tokenExpiresAt: new Date(Date.now() + 300_000).toISOString() } })
  })
  await page.getByRole('link', { name: 'Open desktop' }).first().click()
  await expect(page.getByRole('heading', { name: 'Your computer, a click away.' })).toBeVisible()
  expect(modes).toEqual([])
  await page.getByRole('button', { name: 'Start session' }).click()
  await expect(page.locator('iframe')).toHaveCount(1)
  await expect(page.getByText('Viewer loaded', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Terminal', exact: true }).click()
  await expect(page.getByRole('dialog')).toBeVisible()
  await page.getByRole('button', { name: 'Keep working' }).click()
  await expect(page.locator('iframe')).toHaveCount(1)
  await page.getByRole('button', { name: 'Terminal', exact: true }).click()
  await page.getByRole('button', { name: 'Continue', exact: true }).click()
  await expect(page.locator('iframe')).toHaveCount(0)
  await page.getByRole('button', { name: 'Start session' }).click()
  await expect(page.getByText('Viewer loaded', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Reconnect session', exact: true }).click()
  await page.getByRole('button', { name: 'Continue', exact: true }).click()
  await expect.poll(() => modes.length).toBe(3)
  await expect(page.getByText('Viewer loaded', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Toggle focus mode', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Toggle focus mode' })).toHaveAttribute('aria-pressed', 'true')
  await page.getByRole('button', { name: 'End session', exact: true }).click()
  await page.getByRole('button', { name: 'Continue', exact: true }).click()
  await expect(page.locator('iframe')).toHaveCount(0)
  expect(modes).toEqual(['desktop', 'terminal', 'terminal'])
  const stored = await page.evaluate(() => JSON.stringify({ local: { ...localStorage }, session: { ...sessionStorage } }))
  expect(stored).not.toContain('mesh.chatroom')
})

test('failed launch, missing audit, offline and expired sign-in have truthful recovery states', async ({ page, context }) => {
  await page.getByRole('link', { name: 'Open desktop' }).first().click()
  await page.route('**/api/admin/devices/*/launch', route => route.fulfill({ status: 503, json: { error: 'Gateway unavailable' } }))
  await page.getByRole('button', { name: 'Start session' }).click()
  await expect(page.getByRole('alert').filter({ hasText: 'Gateway unavailable' })).toBeVisible()
  await page.route('**/api/admin/devices/*/launch', route => route.fulfill({ json: { url: 'https://mesh.chatroom.balajios.xyz/?test=audit', auditRecorded: false, tokenExpiresAt: new Date(Date.now() + 300_000).toISOString() } }))
  await page.getByRole('button', { name: 'Start session' }).click()
  await expect(page.getByRole('alert').filter({ hasText: 'audit record could not be saved' })).toBeVisible()
  await context.setOffline(true)
  await expect(page.locator('iframe')).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Start session' })).toBeDisabled()
  await context.setOffline(false)
  await page.route('**/api/admin/devices/*/launch', route => route.fulfill({ status: 401, json: { error: 'Unauthorized' } }))
  await page.getByRole('button', { name: 'Start session' }).click()
  await expect(page.getByRole('link', { name: 'Sign in again' })).toBeVisible()
  await expect(page.locator('iframe')).toHaveCount(0)
})

test('mobile layout and reduced motion remain usable', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await expect(page.getByRole('heading', { name: 'Your devices', exact: true })).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  await page.screenshot({ path: 'test-results/remote-mobile.png', fullPage: true, animations: 'disabled' })
  await page.getByRole('link', { name: 'Open desktop' }).first().click()
  await expect(page.getByRole('button', { name: 'Start session' })).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  await page.getByRole('button', { name: 'Session help', exact: true }).click()
  await expect(page.getByText('Session essentials')).toBeVisible()
})

test('desktop dashboard has no runtime errors or overflow', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  await page.setViewportSize({ width: 1440, height: 1000 })
  await page.reload()
  await expect(page.getByRole('heading', { name: 'Studio desktop' })).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  await page.screenshot({ path: 'test-results/remote-desktop.png', fullPage: true, animations: 'disabled' })
  expect(errors).toEqual([])
})
