import assert from 'node:assert/strict'
import test from 'node:test'
import { POST } from '@/app/api/rooms/list/route'

test('room listing rejects incomplete chat identities before querying the database', async () => {
  for (const body of ['{', '{}', '{"username":"reader","userId":"invalid"}']) {
    const response = await POST(new Request('http://localhost/api/rooms/list', { method: 'POST', body }))
    assert.equal(response.status, 400)
    assert.deepEqual(await response.json(), { error: 'Invalid room list request' })
  }
})
