import assert from 'node:assert/strict'
import test from 'node:test'

const { withAdminShortcut } = require('../../scripts/mesh-admin-shortcut.cjs')

test('MeshCentral admin shortcut preserves settings and existing redirects without changing the input', () => {
  const config = { settings: { port: 443 }, domains: { '': { title: 'Remote', redirects: { help: '/terms' } } } }
  const next = withAdminShortcut(config)
  assert.deepEqual(next, { settings: { port: 443 }, domains: { '': { title: 'Remote', redirects: { help: '/terms', admin: '/', 'admin/': '/' } } } })
  assert.deepEqual(config.domains[''].redirects, { help: '/terms' })
  assert.deepEqual(withAdminShortcut(next), next)
})

test('MeshCentral admin shortcut supports case-insensitive configuration keys', () => {
  const next = withAdminShortcut({ Domains: { '': { Redirects: { ADMIN: '/' } } } })
  assert.deepEqual(next.Domains[''].Redirects, { ADMIN: '/', 'admin/': '/' })
})

test('MeshCentral admin shortcut refuses conflicting routes and malformed configuration', () => {
  assert.throws(() => withAdminShortcut({ domains: { '': { redirects: { admin: '/elsewhere' } } } }))
  assert.throws(() => withAdminShortcut({ domains: { '': { redirects: [] } } }))
  assert.throws(() => withAdminShortcut({ domains: {} }))
})
