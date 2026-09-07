import test from 'node:test'
import assert from 'node:assert/strict'
import { isRoomList, mergeMessages, olderMessagesFilter, rememberEvent } from '../../src/lib/chat-reliability'
import type { Message } from '../../src/lib/types'

const message = (id: string, created_at = '2026-09-07T12:00:00Z', extra = {}): Message => ({
  id, created_at, room_id: 'room', user_id: 'user', content: id, type: 'text', ...extra,
})

test('overlapping descending history pages merge in stable chronological order', () => {
  const newest = message('c', '2026-09-07T12:01:00Z')
  const result = mergeMessages([newest, message('b')], [message('b'), message('a')])
  assert.deepEqual(result.map(row => row.id), ['a', 'b', 'c'])
  assert.equal(result.length, 3)
})

test('HTTP acknowledgements and realtime echoes replace optimistic messages without duplicates', () => {
  const draft = message('a', undefined, { status: 'sending', reply_to: 'parent' })
  const confirmed = message('a', undefined, { content: 'Saved' })
  const result = mergeMessages(mergeMessages([draft], [confirmed]), [confirmed])
  assert.equal(result.length, 1)
  assert.equal(result[0].status, 'sent')
  assert.equal(result[0].reply_to, 'parent')
  assert.equal(mergeMessages(result, [draft])[0].content, 'Saved')
})

test('ordering normalizes timezones and preserves database microseconds', () => {
  const result = mergeMessages([], [
    message('c', '2026-09-07T12:00:00.123002+00:00'),
    message('b', '2026-09-07T13:00:00.123001+01:00'),
    message('a', '2026-09-07T12:00:00.123Z'),
  ])
  assert.deepEqual(result.map(row => row.id), ['a', 'b', 'c'])
})

test('history cursor includes UUID tie-breaker and rejects filter injection', () => {
  const cursor = { id: '00000000-0000-4000-8000-000000000020', created_at: '2026-09-07T12:00:00.123456+00:00' }
  assert.equal(olderMessagesFilter(cursor), `created_at.lt.${cursor.created_at},and(created_at.eq.${cursor.created_at},id.lt.${cursor.id})`)
  assert.throws(() => olderMessagesFilter({ ...cursor, id: 'x),room_id.neq.fake' }))
  assert.throws(() => olderMessagesFilter({ ...cursor, created_at: '2026-99-99T12:00:00Z' }))
})

test('malformed room responses cannot be mistaken for a successful empty list', () => {
  assert.equal(isRoomList([]), true)
  assert.equal(isRoomList([{ id: 'a', name: 'Studio', code: 'ABC123' }]), true)
  for (const value of [null, {}, [null], [{ id: 'a' }], { rooms: [] }]) assert.equal(isRoomList(value), false)
})

test('notification dedupe is bounded and admits each event only once', () => {
  const seen = new Set<string>()
  assert.equal(rememberEvent(seen, 'a', 2), true)
  assert.equal(rememberEvent(seen, 'a', 2), false)
  rememberEvent(seen, 'b', 2); rememberEvent(seen, 'c', 2)
  assert.equal(seen.size, 2)
  assert.equal(seen.has('a'), false)
})
