'use client'

import { useCallback, useEffect, useRef, useState, type SetStateAction } from 'react'
import { isRoomList } from './chat-reliability'
import type { Room } from './types'

export function useRoomCatalog(userId?: string, username?: string) {
  const [catalog, setCatalog] = useState<{ owner?: string; rooms: Room[] }>({ rooms: [] })
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [loaded, setLoaded] = useState(false)
  const request = useRef<AbortController | null>(null)
  const generation = useRef(0)
  const cancelPending = useCallback(() => {
    ++generation.current
    request.current?.abort()
  }, [])

  const setRooms = useCallback((update: SetStateAction<Room[]>) => {
    setCatalog(current => ({ owner: userId, rooms: typeof update === 'function'
      ? update(current.owner === userId ? current.rooms : []) : update }))
  }, [userId])

  const refresh = useCallback(async () => {
    if (!userId || !username) return
    request.current?.abort()
    const controller = new AbortController()
    request.current = controller
    const version = ++generation.current
    const timeout = setTimeout(() => controller.abort(), 12_000)
    setLoading(true)
    try {
      const response = await fetch('/api/rooms/list', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, cache: 'no-store',
        body: JSON.stringify({ userId, username }), signal: controller.signal,
      })
      if (!response.ok) throw new Error('Room list unavailable')
      const data = await response.json()
      if (!isRoomList(data?.rooms)) throw new Error('Invalid room list')
      if (generation.current !== version) return
      setRooms(data.rooms); setError(''); setLoaded(true)
    } catch {
      if (generation.current === version) setError('Could not refresh your rooms. Your last loaded list is still shown.')
    } finally {
      clearTimeout(timeout)
      if (generation.current === version) setLoading(false)
    }
  }, [userId, username, setRooms])

  useEffect(() => {
    setError(''); setLoaded(false)
    void refresh()
    const onOnline = () => void refresh()
    const onVisible = () => { if (document.visibilityState === 'visible') void refresh() }
    window.addEventListener('online', onOnline)
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      cancelPending()
      window.removeEventListener('online', onOnline)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [refresh, cancelPending])

  return { rooms: catalog.owner === userId ? catalog.rooms : [], setRooms, refresh, loading, error, loaded }
}
