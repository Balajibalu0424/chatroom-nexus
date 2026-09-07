import assert from 'node:assert/strict'
import test from 'node:test'
import { WebSocketServer } from 'ws'
import { deviceConnection, parseMeshNodes, readMeshNodes } from '@/lib/meshcentral-status'
import { buildMeshCentralControlUrl, buildMeshCentralSessionUrl } from '@/lib/meshcentral'
import { safeAdminReturnPath } from '@/lib/admin-remote'
import type { AdminDevice } from '@/lib/types'

const device: AdminDevice = { id: 'desktop', label: 'Desktop', mesh_node_id: 'abc', platform: 'windows', sort_order: 1, enabled: true, created_at: '', updated_at: '' }

test('only agent connectivity marks a catalog device online; missing nodes remain unknown', () => {
  const snapshot = { gateway: 'ready' as const, nodes: [{ _id: 'node//abc', conn: 1 }], checkedAt: '' }
  assert.equal(deviceConnection(device, snapshot).connection, 'online')
  assert.equal(deviceConnection(device, { ...snapshot, nodes: [{ _id: 'node//abc', conn: 2 }] }).connection, 'offline')
  assert.equal(deviceConnection(device, { ...snapshot, nodes: [{ _id: 'node//abc' }] }).connection, 'offline')
  assert.equal(deviceConnection(device, { ...snapshot, nodes: [] }).connection, 'unknown')
  assert.equal(deviceConnection(device, { ...snapshot, gateway: 'unavailable' }).connection, 'unknown')
  assert.equal(deviceConnection({ ...device, mesh_node_id: 'REPLACE_WITH_NODE' }, snapshot).connection, 'unconfigured')
  assert.equal('mesh_node_id' in deviceConnection(device, snapshot), false)
})

test('inventory parser discards unneeded metadata and rejects malformed inventories', () => {
  assert.deepEqual(parseMeshNodes({ group: [{ _id: 'node//abc', conn: 1, ip: 'private' }] }), [{ _id: 'node//abc', conn: 1 }])
  assert.throws(() => parseMeshNodes({ group: 'invalid' }))
  assert.throws(() => parseMeshNodes(null))
})

test('control URL preserves domain paths and uses a separate server-only auth cookie', () => {
  const url = new URL(buildMeshCentralControlUrl('https://mesh.example.com/tenant', 'user/tenant/integration', 'ab'.repeat(80)))
  assert.equal(url.protocol, 'wss:')
  assert.equal(url.pathname, '/tenant/control.ashx')
  assert.ok(url.searchParams.get('auth'))
  assert.equal(url.searchParams.has('login'), false)
})

test('remote URLs reject insecure destinations and unbounded token lifetimes', () => {
  const input = { baseUrl: 'https://mesh.example.com', userId: 'user//integration', keyHex: 'ab'.repeat(80), nodeId: 'node//abc', mode: 'desktop' as const }
  for (const baseUrl of ['http://mesh.example.com', 'https://user:secret@mesh.example.com', 'https://mesh.example.com?key=secret', 'javascript:alert(1)']) {
    assert.throws(() => buildMeshCentralSessionUrl({ ...input, baseUrl }))
  }
  for (const expireMinutes of [0, -1, Infinity, 6]) assert.throws(() => buildMeshCentralSessionUrl({ ...input, expireMinutes }))
})

test('admin login return paths cannot escape the admin area', () => {
  for (const path of ['https://evil.example', '//evil.example', '/admin\\evil', '/administrator', 'javascript:alert(1)']) assert.equal(safeAdminReturnPath(path), '/admin')
  assert.equal(safeAdminReturnPath('/admin/devices/desktop?mode=files'), '/admin/devices/desktop?mode=files')
})

test('status observer requests nodes and always closes after success, malformed data, or timeout', async () => {
  for (const outcome of ['success', 'invalid', 'timeout', 'close']) {
    const server = new WebSocketServer({ port: 0, host: '127.0.0.1' })
    await new Promise<void>(resolve => server.once('listening', resolve))
    const address = server.address() as { port: number }
    server.on('connection', socket => socket.on('message', raw => {
      assert.deepEqual(JSON.parse(raw.toString()), { action: 'nodes', responseid: 'portal-status' })
      if (outcome === 'success') socket.send(JSON.stringify({ action: 'nodes', responseid: 'portal-status', nodes: { group: [{ _id: 'node//abc', conn: 1 }] } }))
      if (outcome === 'invalid') socket.send('invalid JSON')
      if (outcome === 'close') socket.close()
    }))
    try {
      const request = readMeshNodes(`ws://127.0.0.1:${address.port}`, 200)
      if (outcome === 'success') assert.deepEqual(await request, [{ _id: 'node//abc', conn: 1 }])
      else await assert.rejects(request, /status unavailable/)
    } finally {
      server.clients.forEach(socket => socket.terminate())
      await new Promise<void>(resolve => server.close(() => resolve()))
    }
  }
})
