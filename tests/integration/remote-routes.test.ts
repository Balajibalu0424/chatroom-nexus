import assert from 'node:assert/strict'
import test from 'node:test'
import { createAdminSessionToken } from '@/lib/admin-session'
import { buildAdminLaunchDescriptor, getEnvAdminDevices } from '@/lib/admin-devices'
import { POST as launch } from '@/app/api/admin/devices/[id]/launch/route'
import { GET as overview } from '@/app/api/admin/overview/route'
import { GET as session } from '@/app/api/admin/session/route'
import type { AdminAuditLogInsert } from '@/lib/types'

process.env.ADMIN_SESSION_SECRET = 'test-remote-only'
process.env.MESHCENTRAL_URL = 'https://mesh.example.com'
process.env.MESHCENTRAL_USERID = 'user//integration'
process.env.MESHCENTRAL_LOGIN_TOKEN_KEY = 'ab'.repeat(80)
delete process.env.ADMIN_DEVICES_JSON_BASE64
process.env.ADMIN_DEVICES_JSON = JSON.stringify([{ id: 'desktop', label: 'Desktop', mesh_node_id: 'node//abc' }])

async function request(body: unknown, origin = 'http://localhost') {
  const cookie = await createAdminSessionToken('qa', process.env.ADMIN_SESSION_SECRET!)
  return new Request('http://localhost/api/admin/devices/desktop/launch', {
    method: 'POST', headers: { cookie: `admin_session=${cookie}`, origin, 'content-type': 'application/json' }, body: JSON.stringify(body),
  })
}

test('all new remote endpoints reject unauthenticated callers', async () => {
  assert.equal((await overview(new Request('http://localhost/api/admin/overview'))).status, 401)
  assert.equal((await session(new Request('http://localhost/api/admin/session'))).status, 401)
  assert.equal((await launch(new Request('http://localhost/api/admin/devices/desktop/launch', { method: 'POST' }), { params: { id: 'desktop' } })).status, 401)
})

test('launch rejects cross-site requests and malformed bodies without issuing tokens', async () => {
  assert.equal((await launch(await request({ mode: 'desktop' }, 'https://evil.example'), { params: { id: 'desktop' } })).status, 403)
  for (const body of [null, [], {}, { mode: 'reboot' }, { mode: 4 }]) {
    const response = await launch(await request(body), { params: { id: 'desktop' } })
    assert.equal(response.status, 400)
    assert.equal(response.headers.get('cache-control'), 'private, no-store')
    assert.equal('url' in await response.json(), false)
  }
})

test('launch audits the actual target and mode without logging an access token', async () => {
  let entry: AdminAuditLogInsert | undefined
  const result = await buildAdminLaunchDescriptor({
    device: getEnvAdminDevices()![0], mode: 'files', adminUsername: 'qa', ipAddress: null, userAgent: 'test',
    now: 1_800_000_000_000, logAudit: async value => { entry = value },
  })
  assert.equal(result.auditRecorded, true)
  assert.equal(result.tokenExpiresAt, new Date(1_800_000_300_000).toISOString())
  assert.equal(entry?.action, 'launch_files')
  assert.equal(entry?.device_id, null)
  assert.equal(entry?.metadata?.catalog_device_id, 'desktop')
  assert.equal(JSON.stringify(entry).includes('login='), false)
  assert.equal(new URL(result.url).searchParams.get('viewmode'), '13')
})

test('required audit failures do not silently report a successful launch', async () => {
  await assert.rejects(buildAdminLaunchDescriptor({
    device: getEnvAdminDevices()![0], mode: 'desktop', adminUsername: 'qa', ipAddress: null, userAgent: null,
    logAudit: async () => { throw new Error('Audit unavailable') },
  }), /Audit unavailable/)
})

test('expired admin sessions cannot query session state', async () => {
  const cookie = await createAdminSessionToken('qa', process.env.ADMIN_SESSION_SECRET!, Date.now() - 5000, 1)
  const response = await session(new Request('http://localhost/api/admin/session', { headers: { cookie: `admin_session=${cookie}` } }))
  assert.equal(response.status, 401)
  assert.equal(response.headers.get('cache-control'), 'private, no-store')
})
