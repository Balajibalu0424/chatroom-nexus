import { test, expect, type Page, type WebSocketRoute } from '@playwright/test'
import { hashPin } from '../src/lib/utils'
import { DEFAULT_USER_SETTINGS } from '../src/lib/rich-messaging'

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const user = { id: id(1), username: 'qa-reader', avatar_color: '#087f8c', created_at: '2026-09-07T10:00:00Z', last_seen: '2026-09-07T10:00:00Z' }
const room = (n: number, name: string) => ({ id: id(n), name, code: `QA${n}XYZ`, is_locked: false, created_at: '2026-09-07T10:00:00Z' })
const message = (n: number, roomId = id(10)) => ({ id: id(n), room_id: roomId, user_id: id(2), content: `History ${n}`, type: 'text', created_at: '2026-09-07T12:00:00.123456+00:00', sender: { username: 'Teammate', avatar_color: '#b44c22' }, reactions: [] })

async function fixture(page: Page, options: { signedIn?: boolean; messages?: any[]; settings?: object } = {}) {
  const state = {
    rooms: [room(10, 'Studio'), room(20, 'Weekend')], messages: options.messages ?? [],
    listFailure: false, historyFailure: false, sendFailure: false, loseReply: false, echoBeforeReply: false,
    inserts: [] as any[], historyQueries: [] as string[], joins: [] as string[], pageErrors: [] as string[], external: [] as string[],
    pinHash: await hashPin('567890'), userExists: true,
  }
  page.on('pageerror', error => state.pageErrors.push(error.message))
  await page.addInitScript(({ user, settings, signedIn }) => {
    if (!sessionStorage.getItem('qa-initialized')) {
      localStorage.setItem('chatroom-auth', JSON.stringify({ state: { user: signedIn ? user : null, isAuthenticated: signedIn, settings }, version: 0 }))
      sessionStorage.setItem('qa-initialized', 'true')
    }
    const counters = { contexts: 0, sounds: 0, closed: 0 }
    ;(window as any).__qaAudio = counters
    class QuietAudio {
      state = 'running'; currentTime = 0; destination = {}
      constructor() { counters.contexts++ }
      resume() { return Promise.resolve() }
      close() { counters.closed++; return Promise.resolve() }
      createOscillator() { counters.sounds++; return { frequency: { setValueAtTime() {}, exponentialRampToValueAtTime() {} }, connect() {}, disconnect() {}, start() {}, stop() {} } }
      createGain() { return { gain: { setValueAtTime() {}, exponentialRampToValueAtTime() {} }, connect() {}, disconnect() {} } }
    }
    ;(window as any).AudioContext = QuietAudio
  }, { user: { ...user, pin_hash: state.pinHash }, settings: { ...DEFAULT_USER_SETTINGS, reduced_motion: true, sound_enabled: false, ...options.settings }, signedIn: options.signedIn !== false })

  const subscriptions = new Map<string, { ws: WebSocketRoute; joinRef: string; filters: any[] }>()
  await page.routeWebSocket('ws://127.0.0.1:3199/**', ws => {
    ws.onMessage(raw => {
      if (typeof raw !== 'string') return
      const [joinRef, ref, topic, event, payload] = JSON.parse(raw)
      let response = {}
      if (event === 'phx_join') {
        state.joins.push(topic)
        const filters = (payload.config?.postgres_changes ?? []).map((filter: any, i: number) => ({ ...filter, id: i + 1 }))
        subscriptions.set(topic, { ws, joinRef, filters })
        response = { postgres_changes: filters }
      }
      if (event === 'phx_leave') subscriptions.delete(topic)
      ws.send(JSON.stringify([joinRef, ref, topic, 'phx_reply', { status: 'ok', response }]))
    })
  })
  const emit = (record: any) => {
    if (!state.messages.some(item => item.id === record.id)) state.messages.push(record)
    for (const [topic, sub] of Array.from(subscriptions)) {
      const matching = sub.filters.filter(filter => filter.table === 'messages' && ['INSERT', '*'].includes(filter.event) && (!filter.filter || filter.filter === `room_id=eq.${record.room_id}`))
      if (matching.length) sub.ws.send(JSON.stringify([sub.joinRef, null, topic, 'postgres_changes', { ids: matching.map(filter => filter.id), data: { schema: 'public', table: 'messages', type: 'INSERT', commit_timestamp: record.created_at, columns: [], record, old_record: {}, errors: null } }]))
    }
  }

  await page.route('**/*', async route => {
    const req = route.request(), url = new URL(req.url()), method = req.method()
    const respond = (json: unknown, status = 200) => route.fulfill({ status, json, headers: { 'access-control-allow-origin': '*' } })
    if (!['127.0.0.1', 'localhost'].includes(url.hostname)) { state.external.push(url.hostname); return route.abort() }
    if (url.pathname === '/api/rooms/list') return state.listFailure ? respond({ error: 'Offline' }, 503) : respond({ rooms: state.rooms })
    if (url.pathname.endsWith('/members')) return respond({ members: [], isAdmin: false })
    if (url.pathname.startsWith('/api/')) return respond({ success: true, gifs: [] })
    if (url.port !== '3199') return route.continue()
    if (method === 'OPTIONS') return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' } })
    const table = url.pathname.split('/').pop()
    if (table === 'users') {
      if (method === 'POST') { state.userExists = true; return respond({ ...user, ...req.postDataJSON() }) }
      return respond(state.userExists ? { ...user, pin_hash: state.pinHash } : null)
    }
    if (table === 'rooms' && method === 'POST') {
      const created = { ...room(30, 'New room'), ...req.postDataJSON() }
      state.rooms.push(created); return respond(created)
    }
    if (table === 'messages') {
      if (method === 'POST') {
        const body = req.postDataJSON(); state.inserts.push(body)
        if (state.sendFailure) return respond({ message: 'Offline', code: '503' }, 503)
        if (state.messages.some(item => item.id === body.id)) return respond({ message: 'duplicate key', code: '23505' }, 409)
        const saved = { ...message(1000 + state.inserts.length), ...body, sender: { username: user.username, avatar_color: user.avatar_color }, created_at: '2026-09-07T13:00:00Z' }
        state.messages.push(saved)
        if (state.loseReply) { state.loseReply = false; return route.abort('failed') }
        if (state.echoBeforeReply) { emit(saved); await new Promise(resolve => setTimeout(resolve, 200)) }
        return respond(saved)
      }
      const exactId = url.searchParams.get('id')?.replace('eq.', '')
      if (exactId) return respond(state.messages.find(item => item.id === exactId) ?? null)
      state.historyQueries.push(url.search)
      if (state.historyFailure) return respond({ message: 'Offline' }, 503)
      const roomId = url.searchParams.get('room_id')?.replace('eq.', '')
      const olderId = url.searchParams.get('or')?.match(/id\.lt\.([0-9a-f-]+)/)?.[1]
      const rows = state.messages.filter(item => item.room_id === roomId && (!olderId || item.id < olderId)).sort((a, b) => b.id.localeCompare(a.id)).slice(0, 50)
      return respond(rows)
    }
    return respond([])
  })
  return { state, emit, ready: async () => {
    await page.goto('/')
    if (options.signedIn !== false) {
      await expect(page.getByRole('button', { name: 'Open room Studio', exact: true })).toBeVisible()
      await expect.poll(() => state.joins.some(topic => topic.includes('room-notifications:'))).toBe(true)
    }
  } }
}

test('room refresh failures preserve the list and Retry restores it', async ({ page }) => {
  const { state, ready } = await fixture(page); await ready()
  state.listFailure = true
  await page.getByRole('button', { name: 'Refresh rooms' }).click()
  await expect(page.getByRole('alert').filter({ hasText: 'last loaded list' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Open room Studio', exact: true })).toBeVisible()
  state.listFailure = false
  await page.getByRole('button', { name: 'Retry loading rooms' }).click()
  await expect(page.getByRole('button', { name: 'Retry loading rooms' })).toHaveCount(0)
  expect(state.pageErrors).toEqual([]); expect(state.external).toEqual([])
})

test('a created room remains visible after Back even when refresh fails', async ({ page }) => {
  const { state, ready } = await fixture(page); await ready()
  await page.getByRole('button', { name: 'Create Room', exact: true }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Create Room', exact: true }).click()
  await page.getByLabel('Room Name').fill('Road trip')
  state.listFailure = true
  await page.getByRole('dialog').getByRole('button', { name: 'Create Room', exact: true }).click()
  await expect(page.getByLabel('Message', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Back to rooms' }).click()
  await expect(page.getByRole('button', { name: 'Open room Road trip' })).toBeVisible()
  await expect(page.getByRole('alert').filter({ hasText: 'last loaded list' })).toBeVisible()
})

test('history paging handles timestamp ties, retains loaded pages, and retries failures', async ({ page }) => {
  const { state, ready } = await fixture(page, { messages: Array.from({ length: 75 }, (_, i) => message(100 + i)) }); await ready()
  await page.getByRole('button', { name: 'Open room Studio', exact: true }).click()
  await expect(page.locator('[data-message-id]')).toHaveCount(50)
  state.historyFailure = true
  await page.getByRole('button', { name: 'Load older messages' }).click()
  await expect(page.getByRole('button', { name: 'Retry message history' })).toBeVisible()
  await expect(page.locator('[data-message-id]')).toHaveCount(50)
  state.historyFailure = false
  await page.getByRole('button', { name: 'Retry message history' }).click()
  await expect(page.locator('[data-message-id]')).toHaveCount(75)
  expect(await page.locator('[data-message-id]').evaluateAll(nodes => nodes.map(node => node.getAttribute('data-message-id')))).toEqual(Array.from({ length: 75 }, (_, i) => id(100 + i)))
  expect(state.historyQueries.some(query => decodeURIComponent(query).includes('id.lt.'))).toBe(true)
  expect(state.pageErrors).toEqual([])
})

test('failed text sends keep drafts and recover a committed request without duplicates', async ({ page }) => {
  const { state, ready } = await fixture(page); await ready()
  await page.getByRole('button', { name: 'Open room Studio', exact: true }).click()
  const input = page.getByLabel('Message', { exact: true })
  await input.fill('Keep this draft')
  state.sendFailure = true
  await input.press('Enter')
  await expect(page.getByRole('button', { name: 'Retry message', exact: true })).toBeVisible()
  await expect(input).toHaveValue('Keep this draft')
  state.sendFailure = false; state.loseReply = true
  await page.getByRole('button', { name: 'Retry message', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Retry message', exact: true })).toBeEnabled()
  await expect(input).toHaveValue('Keep this draft')
  await page.getByRole('button', { name: 'Retry message', exact: true }).click()
  await expect(input).toHaveValue('')
  await expect(page.locator('[data-message-id]')).toHaveCount(1)
  expect(new Set(state.inserts.map(row => row.id)).size).toBe(1)
  expect(state.inserts.length).toBe(3)
})

test('rapid Enter and realtime-before-HTTP delivery render only one message', async ({ page }) => {
  const { state, ready } = await fixture(page); await ready()
  await page.getByRole('button', { name: 'Open room Studio', exact: true }).click()
  await expect.poll(() => state.joins.some(topic => topic.startsWith('realtime:room:'))).toBe(true)
  state.echoBeforeReply = true
  const input = page.getByLabel('Message', { exact: true })
  await input.fill('Just once')
  await input.press('Enter'); await input.press('Enter')
  await expect(input).toHaveValue('')
  await expect(page.locator('[data-message-id]')).toHaveCount(1)
  expect(state.inserts.length).toBe(1); expect(state.pageErrors).toEqual([])
})

test('notifications dedupe, respect mute and sound settings, and keep one subscription', async ({ page }) => {
  const { state, emit, ready } = await fixture(page, { settings: { muted_rooms: [id(20)] } }); await ready()
  const joins = state.joins.filter(topic => topic.includes('room-notifications:')).length
  const incoming = message(500)
  emit(incoming); emit(incoming)
  await expect(page).toHaveTitle(/^\(1\)/)
  expect(await page.evaluate(() => (window as any).__qaAudio.sounds)).toBe(0)
  emit(message(501, id(20)))
  await page.getByTitle('Settings', { exact: true }).click()
  await page.getByRole('button', { name: 'Notifications', exact: true }).click()
  await page.getByRole('button', { name: 'Notification sound', exact: true }).click()
  await page.getByRole('button', { name: 'Appearance', exact: true }).click()
  await page.getByRole('button', { name: 'Dark', exact: true }).click()
  await page.getByRole('button', { name: 'Close', exact: true }).click()
  emit(message(502))
  await expect(page).toHaveTitle(/^\(2\)/)
  expect(await page.evaluate(() => (window as any).__qaAudio.sounds)).toBe(1)
  expect(state.joins.filter(topic => topic.includes('room-notifications:')).length).toBe(joins)
  await page.getByRole('button', { name: 'Open room Studio', exact: true }).click()
  await expect(page.getByLabel('Message', { exact: true })).toBeVisible()
  emit(message(503))
  await expect(page).not.toHaveTitle(/^\(/)
})

for (const width of [390, 820, 1440]) test(`layout and settings remain usable at ${width}px`, async ({ page }) => {
  await page.setViewportSize({ width, height: 900 })
  const { state, ready } = await fixture(page); await ready()
  await expect(page.getByLabel('Search rooms')).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  await page.getByTitle('Settings', { exact: true }).click()
  await page.getByRole('button', { name: 'Privacy', exact: true }).click()
  await expect(page.getByRole('button', { name: /Hide message text/ })).toBeVisible()
  await page.getByRole('button', { name: 'Appearance', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Reduced motion', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await page.screenshot({ path: test.info().outputPath(`settings-${width}.png`) })
  await page.getByRole('button', { name: 'Close', exact: true }).click()
  await page.getByRole('button', { name: 'Open room Studio', exact: true }).click()
  await expect(page.getByLabel('Message', { exact: true })).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  await page.screenshot({ path: test.info().outputPath(`chat-${width}.png`) })
  expect(state.pageErrors).toEqual([])
})

test('existing sign-in rejects a wrong PIN and accepts a correct PIN', async ({ page }) => {
  const { ready, state } = await fixture(page, { signedIn: false }); await ready()
  await page.getByLabel('Username').fill(user.username)
  await page.getByLabel('Your PIN').fill('111111')
  await page.getByRole('button', { name: 'Enter Chatroom' }).click()
  await expect(page.getByText('Incorrect PIN', { exact: true })).toBeVisible()
  await page.getByLabel('Your PIN').fill('567890')
  await page.getByRole('button', { name: 'Enter Chatroom' }).click()
  await expect(page.getByRole('button', { name: 'Open room Studio', exact: true })).toBeVisible()
  expect(state.pageErrors).toEqual([])
})

test('existing account creation still opens the room catalog', async ({ page }) => {
  const { ready, state } = await fixture(page, { signedIn: false }); state.userExists = false; await ready()
  await page.getByRole('button', { name: 'Create account', exact: true }).click()
  await page.getByLabel('Username').fill('qa-new-reader')
  await page.getByLabel('Create a PIN (4-6 digits)').fill('567890')
  await page.getByRole('button', { name: 'Create Account', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Open room Studio', exact: true })).toBeVisible()
  expect(state.pageErrors).toEqual([])
})

test('failed replies retain their target and text through retry', async ({ page }) => {
  const { ready, state } = await fixture(page, { messages: [message(100)] }); await ready()
  await page.getByRole('button', { name: 'Open room Studio', exact: true }).click()
  const parent = page.locator(`[data-message-id="${id(100)}"]`)
  await parent.hover()
  await parent.getByRole('button', { name: 'Reply to message' }).click()
  const input = page.getByLabel('Message', { exact: true })
  await input.fill('Reply draft'); state.sendFailure = true; await input.press('Enter')
  await expect(page.getByRole('button', { name: 'Retry message', exact: true })).toBeVisible()
  await expect(page.getByText('Reply to Teammate:', { exact: false })).toBeVisible()
  await expect(input).toHaveValue('Reply draft')
  state.sendFailure = false
  await page.getByRole('button', { name: 'Retry message', exact: true }).click()
  await expect(input).toHaveValue('')
  expect(state.inserts.every(row => row.reply_to === id(100))).toBe(true)
  await expect(page.locator('[data-message-id]')).toHaveCount(2)
})

test('sticker sends deduplicate realtime echoes against the HTTP response', async ({ page }) => {
  const { ready, state } = await fixture(page); await ready()
  await page.getByRole('button', { name: 'Open room Studio', exact: true }).click()
  await expect.poll(() => state.joins.some(topic => topic.startsWith('realtime:room:'))).toBe(true)
  state.echoBeforeReply = true
  await page.getByRole('button', { name: 'Open sticker picker' }).click()
  await page.getByTitle('Approved', { exact: true }).click()
  await expect(page.locator('[data-message-id]')).toHaveCount(1)
  await expect.poll(() => state.inserts.length).toBe(1)
  expect(state.inserts[0].type).toBe('sticker')
  await page.getByLabel('Message', { exact: true }).fill('After sticker')
  await page.getByLabel('Message', { exact: true }).press('Enter')
  await expect(page.getByLabel('Message', { exact: true })).toHaveValue('')
  await expect(page.locator('[data-message-id]')).toHaveCount(2)
  expect(state.pageErrors).toEqual([])
})

test('zero sound volume and private previews keep notifications quiet and content-free', async ({ page }) => {
  const { emit, ready } = await fixture(page, { settings: { sound_enabled: true, sound_volume: 0, privacy_mode: 'private', message_preview: false } }); await ready()
  await page.getByLabel('Search rooms').click()
  emit({ ...message(510), content: 'SECRET QA MESSAGE TEXT' })
  await expect(page).toHaveTitle(/^\(1\)/)
  await expect(page.locator('[data-sonner-toast]')).not.toContainText('SECRET QA MESSAGE TEXT')
  expect(await page.evaluate(() => (window as any).__qaAudio.sounds)).toBe(0)
})

test('system reduced motion and disabled effects remove animation and glass work', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const { ready } = await fixture(page, { settings: { reduced_motion: false, effects_3d: true } }); await ready()
  await page.getByTitle('Settings', { exact: true }).click()
  await page.getByRole('button', { name: '3D glass effects', exact: true }).click()
  await page.getByRole('button', { name: 'Close', exact: true }).click()
  await page.getByRole('button', { name: 'Open room Studio', exact: true }).click()
  await expect(page.getByLabel('Message', { exact: true })).toBeVisible()
  expect(await page.locator('.glass-panel').first().evaluate(node => getComputedStyle(node).backdropFilter)).toBe('none')
  expect(await page.locator('html').evaluate(node => getComputedStyle(node).scrollBehavior)).toBe('auto')
})
