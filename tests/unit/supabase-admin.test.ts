import assert from 'node:assert/strict'
import test from 'node:test'
import { getSupabaseAdminClient } from '@/lib/supabase-admin'

test('server database reads explicitly bypass the shared Next fetch cache', async () => {
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://database.example.test'
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-only-key'
  const originalFetch = globalThis.fetch
  const cacheModes: (RequestCache | undefined)[] = []
  globalThis.fetch = async (_input, init) => {
    cacheModes.push(init?.cache)
    return new Response('[]', { status: 200, headers: { 'Content-Type': 'application/json' } })
  }
  try {
    await getSupabaseAdminClient().from('admin_audit_logs').select('id')
    await getSupabaseAdminClient().from('admin_devices').select('id')
    assert.deepEqual(cacheModes, ['no-store', 'no-store'])
  } finally { globalThis.fetch = originalFetch }
})
