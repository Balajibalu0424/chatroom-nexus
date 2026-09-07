"use client"

import { useState, useEffect, useCallback, useMemo, useRef } from 'react'
import { LoginForm } from '@/components/auth/login-form'
import { CreateJoinRoom } from '@/components/room/create-join-room'
import { ChatView } from '@/components/chat/chat-view'
import { SettingsPanel } from '@/components/chat/settings-panel'
import { StarredMessages } from '@/components/chat/starred-messages'
import { ChatSkeleton } from '@/components/chat/chat-skeleton'
import { AmbientStage } from '@/components/chat/ambient-stage'
import { NotificationCenter, type InAppNotification } from '@/components/chat/notification-center'
import { ErrorBoundary } from '@/components/ui/error-boundary'
import { useAuthStore } from '@/lib/stores'
import { useRoomCatalog } from '@/lib/use-room-catalog'
import { useNotificationSound } from '@/lib/use-notification-sound'
import { rememberEvent } from '@/lib/chat-reliability'
import type { Room } from '@/lib/types'
import type { Message } from '@/lib/types'
import { getMessagePreview, isRoomMuted, withDefaultUserSettings } from '@/lib/rich-messaging'
import { registerServiceWorker, showNotification } from '@/lib/push-notifications'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Plus, MessageCircle, LogOut, Search, Settings, Users, Lock, X, Star, Sun, Moon, Sparkles, RefreshCw } from 'lucide-react'
import { toast } from 'sonner'

export default function Home() {
  const { user, isAuthenticated, logout, settings: rawSettings, updateSettings } = useAuthStore()
  const settings = useMemo(() => withDefaultUserSettings(rawSettings), [rawSettings])
  const userId = user?.id
  const username = user?.username
  const { rooms, setRooms, refresh: loadRooms, loading: roomsLoading, error: roomsError, loaded: roomsLoaded } = useRoomCatalog(userId, username)
  const [isLoading, setIsLoading] = useState(true)
  const [showCreateJoin, setShowCreateJoin] = useState(false)
  const [selectedRoom, setSelectedRoom] = useState<Room | null>(null)
  const [showSettings, setShowSettings] = useState(false)
  const [showStarred, setShowStarred] = useState(false)
  const [searchQuery, setSearchQuery] = useState('')
  const [unreadCounts, setUnreadCounts] = useState<Record<string, number>>({})
  const [onlineUsers, setOnlineUsers] = useState<Record<string, string[]>>({})
  const [notifications, setNotifications] = useState<InAppNotification[]>([])
  const originalTitleRef = useRef('Chatroom - Private Real-Time Messaging')
  const filteredRooms = rooms.filter(room => `${room.name} ${room.code}`.toLowerCase().includes(searchQuery.trim().toLowerCase()))
  const playNotificationSound = useNotificationSound(isAuthenticated && settings.sound_enabled, settings.sound_volume ?? 0.5)

  useEffect(() => {
    // Show skeleton after 100ms to avoid flash for fast loads
    const timer = setTimeout(() => setIsLoading(false), 100)
    return () => clearTimeout(timer)
  }, [])

  useEffect(() => {
    if (typeof document !== 'undefined') {
      originalTitleRef.current = document.title || originalTitleRef.current
    }
  }, [])

  useEffect(() => {
    if (!isAuthenticated) return
    registerServiceWorker()
  }, [isAuthenticated])

  useEffect(() => {
    const root = document.documentElement
    const prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches
    root.classList.toggle('dark', settings.theme === 'dark' || (settings.theme === 'system' && prefersDark))
    root.dataset.reducedMotion = String(settings.reduced_motion)
    root.dataset.effects3d = String(settings.effects_3d && !settings.reduced_motion)
  }, [settings.theme, settings.reduced_motion, settings.effects_3d])

  useEffect(() => {
    const unreadTotal = Object.values(unreadCounts).reduce((total, count) => total + count, 0)
    document.title = unreadTotal > 0 ? `(${unreadTotal}) ${originalTitleRef.current}` : originalTitleRef.current
  }, [unreadCounts])

  // Load online users for each room
  const loadOnlineUsers = useCallback(async () => {
    if (!user) return

    try {
      const { supabase } = await import('@/lib/supabase')
      const { data: presenceData } = await supabase
        .from('presence')
        .select('room_id, user_id')
        .eq('status', 'online')

      if (presenceData) {
        const onlineMap: Record<string, string[]> = {}
        presenceData.forEach(p => {
          if (!onlineMap[p.room_id]) onlineMap[p.room_id] = []
          onlineMap[p.room_id].push(p.user_id)
        })
        setOnlineUsers(onlineMap)
      }
    } catch (e) {
      console.error('Load presence error:', e)
    }
  }, [user])

  const openRoomById = useCallback((roomId: string) => {
    const room = rooms.find((candidate) => candidate.id === roomId)
    if (!room) return
    setSelectedRoom(room)
    setUnreadCounts(prev => ({ ...prev, [roomId]: 0 }))
    setNotifications(prev => prev.map(notification =>
      notification.roomId === roomId ? { ...notification, read: true } : notification
    ))
  }, [rooms])

  useEffect(() => {
    if (!isAuthenticated || !user) return

    let cancelled = false
    let channel: any

    loadOnlineUsers()

    // Subscribe to presence changes
    const setupPresence = async () => {
      const { supabase } = await import('@/lib/supabase')
      await Promise.all(supabase
        .getChannels()
        .filter((existingChannel: any) => existingChannel.topic === 'realtime:global-presence')
        .map((existingChannel: any) => supabase.removeChannel(existingChannel)))

      if (cancelled) return

      channel = supabase.channel('global-presence')
      channel.on('presence', { event: 'sync' }, () => {
        loadOnlineUsers()
      })
      channel.subscribe()
    }

    setupPresence()

    return () => {
      cancelled = true
      if (channel) void channel.unsubscribe()
    }
  }, [isAuthenticated, user, loadOnlineUsers])

  const notificationContext = useRef({ rooms, selectedRoom, settings, openRoomById, playNotificationSound })
  notificationContext.current = { rooms, selectedRoom, settings, openRoomById, playNotificationSound }

  useEffect(() => {
    if (!isAuthenticated || !userId) return

    let channel: any
    let cancelled = false
    const seen = new Set<string>()
    const controller = new AbortController()

    const setupRoomNotifications = async () => {
      const { supabase } = await import('@/lib/supabase')
      if (cancelled) return
      channel = supabase
        .channel(`room-notifications:${userId}`)
        .on(
          'postgres_changes',
          {
            event: 'INSERT',
            schema: 'public',
            table: 'messages',
          },
          async (payload) => {
            const incoming = payload.new as Message
            if (cancelled || incoming.user_id === userId || !notificationContext.current.rooms.some(room => room.id === incoming.room_id)) return
            if (!rememberEvent(seen, incoming.id)) return
            setRooms(prev => prev.map(room => room.id === incoming.room_id
              ? { ...room, last_message: incoming, last_message_at: incoming.created_at } : room))
            const activeVisibleRoom = notificationContext.current.selectedRoom?.id === incoming.room_id && document.visibilityState === 'visible'
            if (activeVisibleRoom) return
            if (isRoomMuted(notificationContext.current.settings, incoming.room_id)) return

            const { data: sender } = await supabase
              .from('users')
              .select('username')
              .eq('id', incoming.user_id)
              .abortSignal(controller.signal)
              .maybeSingle()

            if (cancelled) return
            const { settings, rooms, selectedRoom, playNotificationSound } = notificationContext.current
            const targetRoom = rooms.find(room => room.id === incoming.room_id)
            if (!targetRoom || isRoomMuted(settings, targetRoom.id) ||
                (selectedRoom?.id === incoming.room_id && document.visibilityState === 'visible')) return

            const senderName = sender?.username ?? 'Someone'
            const preview = getMessagePreview(incoming, settings)
            const notification: InAppNotification = {
              id: incoming.id,
              roomId: incoming.room_id,
              roomName: targetRoom.name,
              title: targetRoom.name,
              body: `${senderName}: ${preview}`,
              createdAt: incoming.created_at,
              read: false,
            }

            setUnreadCounts(prev => ({
              ...prev,
              [incoming.room_id]: (prev[incoming.room_id] ?? 0) + 1,
            }))
            setNotifications(prev => [notification, ...prev.filter(item => item.id !== incoming.id)].slice(0, 30))
            if (settings.notifications) {
              toast(notification.body, {
                description: `New message in ${targetRoom.name}`,
                action: {
                  label: 'Open',
                  onClick: () => notificationContext.current.openRoomById(incoming.room_id),
                },
              })
            }

            playNotificationSound()

            if (settings.notifications && document.visibilityState !== 'visible') {
              showNotification(`New message in ${targetRoom.name}`, {
                body: settings.message_preview && settings.privacy_mode !== 'private'
                  ? `${senderName}: ${preview}`
                  : `${senderName} sent a message`,
                tag: `room-${incoming.room_id}`,
                data: {
                  roomId: incoming.room_id,
                  messageId: incoming.id,
                },
              })
            }
          }
        )
        .subscribe()
    }

    setupRoomNotifications()
    return () => {
      cancelled = true; controller.abort()
      if (channel) void import('@/lib/supabase').then(({ supabase }) => supabase.removeChannel(channel))
    }
  }, [isAuthenticated, userId, setRooms])

  useEffect(() => { setUnreadCounts({}); setNotifications([]); setSelectedRoom(null) }, [userId])

  useEffect(() => {
    if (rooms.length === 0 || selectedRoom) return
    const roomId = new URLSearchParams(window.location.search).get('room')
    if (roomId) {
      openRoomById(roomId)
    }
  }, [openRoomById, rooms.length, selectedRoom])

  const handleLogout = () => {
    logout()
    setRooms([])
    setSelectedRoom(null)
  }

  const handleRoomJoined = (room: Room) => {
    setShowCreateJoin(false)
    setSelectedRoom(room)
    setRooms(prev => [room, ...prev.filter(existing => existing.id !== room.id)])
    void loadRooms()
  }

  const handleBack = () => {
    setSelectedRoom(null)
    window.history.replaceState(null, '', window.location.pathname)
    void loadRooms()
  }

  const selectedRoomId = selectedRoom?.id
  const handleSelectedRoomUnreadChange = useCallback((count: number) => {
    if (!selectedRoomId) return
    setUnreadCounts(prev => (prev[selectedRoomId] ?? 0) === count ? prev : { ...prev, [selectedRoomId]: count })
  }, [selectedRoomId])

  const copyRoomCode = (code: string) => {
    navigator.clipboard.writeText(code)
    toast.success('Room code copied!')
  }

  const toggleTheme = () => {
    const newTheme = settings.theme === 'dark' ? 'light' : 'dark'
    updateSettings({ theme: newTheme })
    
    // Apply theme immediately
    document.documentElement.classList.toggle('dark', newTheme === 'dark')
  }

  const markAllNotificationsRead = () => {
    setNotifications(prev => prev.map(notification => ({ ...notification, read: true })))
  }

  const clearNotifications = () => {
    setNotifications([])
  }

  const formatLastMessage = (room: Room) => {
    if (!room?.last_message) return 'No messages yet'
    
    const msg = room.last_message
    if (!msg?.content) return 'No messages yet'
    
    const prefix = msg.type === 'image' ? '📷 Image' :
                   msg.type === 'file' ? '📎 File' :
                   msg.type === 'sticker' ? 'Sticker' :
                   msg.type === 'gif' ? 'GIF' :
                   msg.type === 'voice' ? '🎤 Voice' :
                   String(msg.content || '').slice(0, 30)
    
    return prefix + (msg.content?.length > 30 ? '...' : '')
  }

  const formatTime = (dateStr: string) => {
    const date = new Date(dateStr)
    const now = new Date()
    const diff = now.getTime() - date.getTime()
    const days = Math.floor(diff / (1000 * 60 * 60 * 24))
    
    if (days === 0) {
      return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    } else if (days === 1) {
      return 'Yesterday'
    } else if (days < 7) {
      return date.toLocaleDateString([], { weekday: 'short' })
    } else {
      return date.toLocaleDateString([], { month: 'short', day: 'numeric' })
    }
  }

  if (isLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background">
        <div className="flex flex-col items-center gap-4">
          <div className="w-12 h-12 border-4 border-primary border-t-transparent rounded-full animate-spin" />
          <p className="text-muted-foreground">Loading...</p>
        </div>
      </div>
    )
  }

  if (!isAuthenticated || !user) {
    return (
      <div className="premium-chat-shell min-h-screen overflow-y-auto p-4 md:p-8">
        <div className="mx-auto grid min-h-[calc(100vh-4rem)] max-w-6xl items-center gap-8 lg:grid-cols-[0.9fr_1.1fr]">
          <div className="w-full max-w-md justify-self-center lg:justify-self-start">
            <div className="text-center mb-8 lg:text-left">
              <div className="inline-flex items-center justify-center w-20 h-20 rounded-full bg-primary/10 mb-4">
              <MessageCircle className="h-10 w-10 text-primary" />
              </div>
              <h1 className="text-3xl font-bold mb-2">Chatroom</h1>
              <p className="text-muted-foreground">
                Private rooms with PIN protection.
                <br />No email or password required.
              </p>
            </div>

            <div className="glass-panel rounded-2xl border border-white/10 p-6 shadow-2xl shadow-black/10">
              <LoginForm onSuccess={() => {}} />
            </div>
          </div>

          <div className="space-y-5">
            <AmbientStage compact disabled={!settings.effects_3d || settings.reduced_motion} />
            <div className="grid gap-4 md:grid-cols-3">
              {[
                ['01', 'Glass rooms', 'Depth, blur, and readable contrast for long chat sessions.'],
                ['02', 'Rich media', 'GIFs, stickers, reactions, replies, files, images, and voice.'],
                ['03', 'Private alerts', 'Unread badges, sound controls, and content-safe push payloads.'],
              ].map(([step, title, body]) => (
                <section key={step} className="glass-panel rounded-2xl border border-white/10 p-4">
                  <p className="text-xs uppercase tracking-[0.22em] text-primary">{step}</p>
                  <h2 className="mt-3 font-semibold">{title}</h2>
                  <p className="mt-2 text-sm text-muted-foreground">{body}</p>
                </section>
              ))}
            </div>
          </div>
        </div>
      </div>
    )
  }

  if (selectedRoom) {
    return (
      <ErrorBoundary>
        <ChatView 
          key={`${user.id}:${selectedRoom.id}`}
          room={selectedRoom} 
          onBack={handleBack}
          unreadCount={unreadCounts[selectedRoom.id] || 0}
          onUnreadChange={handleSelectedRoomUnreadChange}
        />
      </ErrorBoundary>
    )
  }

  return (
    <div className="premium-chat-shell flex h-[100dvh] overflow-hidden bg-background">
      {/* Sidebar */}
      <div className="glass-panel z-10 flex w-full shrink-0 flex-col border-r border-white/10 bg-sidebar/80 md:w-[22rem] lg:w-96">
        <div className="border-b border-white/10 p-4">
          <div className="flex flex-wrap items-center justify-between gap-y-2 mb-3">
            <div className="flex items-center gap-2">
              <MessageCircle className="h-6 w-6 text-primary" />
              <h1 className="text-lg font-bold">Chatrooms</h1>
            </div>
            <div className="flex items-center gap-1">
              <Button variant="ghost" size="icon" onClick={toggleTheme} title="Toggle theme">
                {settings.theme === 'dark' ? <Sun className="h-5 w-5" /> : <Moon className="h-5 w-5" />}
              </Button>
              <Button variant="ghost" size="icon" onClick={() => setShowStarred(true)} title="Starred messages">
                <Star className="h-5 w-5" />
              </Button>
              <NotificationCenter
                notifications={notifications}
                onOpenRoom={openRoomById}
                onMarkAllRead={markAllNotificationsRead}
                onClear={clearNotifications}
              />
              <Button variant="ghost" size="icon" onClick={() => setShowSettings(true)} title="Settings">
                <Settings className="h-5 w-5" />
              </Button>
              <Button variant="ghost" size="icon" onClick={handleLogout} title="Logout">
                <LogOut className="h-5 w-5" />
              </Button>
            </div>
          </div>
          
          <p className="text-sm text-muted-foreground mb-3">Logged in as: <span className="font-medium text-foreground">{user.username}</span></p>
          
          {/* Search */}
          <div className="relative">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
            <Input
              placeholder="Search rooms..."
              aria-label="Search rooms"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="pl-9"
            />
            {searchQuery && (
              <button 
                onClick={() => setSearchQuery('')}
                className="absolute right-3 top-1/2 -translate-y-1/2"
              >
                <X className="h-4 w-4 text-muted-foreground" />
              </button>
            )}
          </div>
        </div>

        <div className="flex items-center justify-between border-b border-white/10 px-4 py-2">
          <span className="text-xs text-muted-foreground" role="status">{roomsLoading ? 'Refreshing rooms...' : `${rooms.length} rooms`}</span>
          <Button variant="ghost" size="icon" className="h-8 w-8" aria-label="Refresh rooms" disabled={roomsLoading} onClick={() => void loadRooms()}><RefreshCw className={`h-4 w-4 ${roomsLoading ? 'animate-spin' : ''}`} /></Button>
        </div>
        {roomsError && <div className="border-b border-amber-500/30 bg-amber-500/10 p-3 text-sm" role="alert">
          <p>{rooms.length ? roomsError : 'Your rooms could not be loaded. Check your connection and retry.'}</p>
          <Button variant="outline" size="sm" className="mt-2" disabled={roomsLoading} onClick={() => void loadRooms()}>Retry loading rooms</Button>
        </div>}
        <div className="min-h-0 flex-1 overflow-y-auto">
          {!roomsLoaded && rooms.length === 0 ? <div className="p-6 text-center text-sm text-muted-foreground">{roomsLoading ? 'Loading your rooms...' : 'Waiting for your room list.'}</div> : filteredRooms.length === 0 ? (
            <div className="flex flex-col items-center justify-center h-full p-4 text-center">
              {rooms.length === 0 ? (
                <>
                  <Users className="h-12 w-12 text-muted-foreground/50 mb-3" />
                  <p className="text-muted-foreground mb-4">No rooms yet</p>
                  <Button onClick={() => setShowCreateJoin(true)} size="sm">
                    <Plus className="h-4 w-4 mr-2" />
                    Create Room
                  </Button>
                </>
              ) : (
                <>
                  <Search className="h-12 w-12 text-muted-foreground/50 mb-3" />
                  <p className="text-muted-foreground">No rooms found</p>
                </>
              )}
            </div>
          ) : (
            filteredRooms.map(room => (
              <div 
                key={room.id} 
                role="button"
                tabIndex={0}
                aria-label={`Open room ${room.name}`}
                className="relative cursor-pointer border-b border-white/10 p-3 transition-all hover:bg-white/10"
                onClick={() => openRoomById(room.id)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault()
                    openRoomById(room.id)
                  }
                }}
              >
                {/* Unread badge */}
                {unreadCounts[room.id] ? (
                  <span className="absolute top-2 right-2 bg-primary text-primary-foreground text-xs font-bold rounded-full w-5 h-5 flex items-center justify-center">
                    {unreadCounts[room.id] > 9 ? '9+' : unreadCounts[room.id]}
                  </span>
                ) : null}
                
                <div className="flex items-center gap-2 mb-1">
                  <div className="relative">
                    <div className="w-10 h-10 rounded-full bg-primary/10 flex items-center justify-center">
                      <span className="text-sm font-semibold text-primary">{room.name[0]?.toUpperCase()}</span>
                    </div>
                    {/* Online indicator */}
                    {onlineUsers[room.id]?.length > 0 && (
                      <span className="absolute -bottom-0.5 -right-0.5 w-3 h-3 bg-green-500 rounded-full border-2 border-background" />
                    )}
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="font-medium truncate">{room.name}</p>
                    <p className="text-xs text-muted-foreground font-mono flex items-center gap-1">
                      {room.is_locked && <Lock className="h-3 w-3" />}
                      {room.code}
                    </p>
                  </div>
                </div>
                
                <div className="flex items-center justify-between ml-12">
                  <p className="text-xs text-muted-foreground truncate flex-1 mr-2">
                    {formatLastMessage(room)}
                  </p>
                  <span className="text-xs text-muted-foreground flex-shrink-0">
                    {room.last_message_at ? formatTime(room.last_message_at) : ''}
                  </span>
                </div>
                
                <div className="flex items-center justify-between ml-12 mt-1">
                  <span className="text-[10px] text-muted-foreground">
                    {onlineUsers[room.id]?.length || 0} online
                  </span>
                  <Button 
                    variant="ghost" 
                    size="sm" 
                    className="h-6 px-2 text-xs"
                    onClick={(e) => {
                      e.stopPropagation()
                      copyRoomCode(room.code)
                    }}
                  >
                    Share
                  </Button>
                </div>
              </div>
            ))
          )}
        </div>

        <div className="border-t border-white/10 p-4">
          <Button onClick={() => setShowCreateJoin(true)} className="w-full">
            <Plus className="h-4 w-4 mr-2" />
            Create Room
          </Button>
        </div>
      </div>

      {/* Main area */}
      <div className="hidden min-w-0 flex-1 items-center justify-center overflow-y-auto bg-muted/20 p-6 md:flex lg:p-8">
        <div className="grid w-full max-w-5xl items-center gap-8 xl:grid-cols-[1fr_1.1fr]">
          <div className="min-w-0 max-w-md">
            <div className="mb-5 inline-flex items-center gap-2 rounded-full border border-white/15 bg-white/10 px-3 py-1 text-xs uppercase tracking-[0.22em] text-muted-foreground">
              <Sparkles className="h-3.5 w-3.5 text-primary" />
              Premium Chat
            </div>
            <div className="mb-6 inline-flex h-20 w-20 items-center justify-center rounded-full bg-primary/10">
              <MessageCircle className="h-10 w-10 text-primary" />
            </div>
            <h2 className="mb-3 text-3xl font-semibold tracking-tight">Welcome back, {user.username}!</h2>
            <p className="mb-6 text-muted-foreground">
              Select a room from the sidebar to start chatting, or create a new glassy room with GIFs, stickers,
              reactions, and private notifications.
            </p>
            <div className="flex flex-col gap-3 sm:flex-row">
              <Button onClick={() => setShowCreateJoin(true)} size="lg">
                <Plus className="h-4 w-4 mr-2" />
                Create New Room
              </Button>
            </div>
          </div>
          <div className="hidden xl:block"><AmbientStage disabled={!settings.effects_3d || settings.reduced_motion} /></div>
        </div>
      </div>

      <CreateJoinRoom
        open={showCreateJoin}
        onOpenChange={setShowCreateJoin}
        onRoomJoined={handleRoomJoined}
      />

      {showSettings && (
        <SettingsPanel 
          open={showSettings} 
          onOpenChange={setShowSettings} 
          onLogout={handleLogout}
        />
      )}

      {showStarred && (
        <StarredMessages
          open={showStarred}
          onOpenChange={setShowStarred}
        />
      )}
    </div>
  )
}
