import type { Message, Room } from './types'

export function mergeMessages(current: Message[], incoming: Message[]): Message[] {
  const messages = new Map(current.map(message => [message.id, message]))
  for (const message of incoming) {
    const previous = messages.get(message.id)
    // A late optimistic retry must not overwrite a confirmed realtime delivery.
    if (message.status === 'sending' && previous && previous.status !== 'sending') continue
    messages.set(message.id, { ...previous, ...message, status: message.status ?? 'sent' })
  }
  return Array.from(messages.values()).sort((a, b) =>
    Date.parse(a.created_at) - Date.parse(b.created_at) ||
    subMillisecond(a.created_at).localeCompare(subMillisecond(b.created_at)) || a.id.localeCompare(b.id))
}

function subMillisecond(timestamp: string) {
  return (timestamp.match(/\.(\d+)/)?.[1] ?? '').padEnd(6, '0').slice(3, 6)
}

export interface MessageCursor { created_at: string; id: string }

export function olderMessagesFilter(cursor: MessageCursor): string {
  // Only server-issued timestamps and UUIDs may enter a PostgREST filter.
  if (!/^\d{4}-\d\d-\d\dT[\d:.]+(?:Z|[+-]\d\d:\d\d)$/.test(cursor.created_at) ||
      !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(cursor.id) ||
      !Number.isFinite(Date.parse(cursor.created_at))) throw new Error('Invalid history cursor')
  return `created_at.lt.${cursor.created_at},and(created_at.eq.${cursor.created_at},id.lt.${cursor.id})`
}

export function isRoomList(value: unknown): value is Room[] {
  return Array.isArray(value) && value.every(room => room && typeof room.id === 'string' &&
    typeof room.name === 'string' && typeof room.code === 'string')
}

export function rememberEvent(seen: Set<string>, id: string, capacity = 512): boolean {
  if (seen.has(id)) return false
  seen.add(id)
  if (seen.size > capacity) seen.delete(seen.values().next().value!)
  return true
}
