"use client"

import { useEffect, useLayoutEffect, useRef, useState, useCallback, useMemo } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Avatar, AvatarFallback } from '@/components/ui/avatar'
import { ScrollArea } from '@/components/ui/scroll-area'
import { Tooltip, TooltipContent, TooltipTrigger, TooltipProvider } from '@/components/ui/tooltip'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, DropdownMenuSeparator } from '@/components/ui/dropdown-menu'
import { EmojiPicker } from '@/components/chat/emoji-picker'
import { StickerPicker } from '@/components/chat/sticker-picker'
import { GifPicker } from '@/components/chat/gif-picker'
import { MessageBubble } from '@/components/chat/message-bubble'
import { TypingIndicator } from '@/components/chat/typing-indicator'
import { ImageUpload } from '@/components/chat/image-upload'
import { FileUpload } from '@/components/chat/file-upload'
import { VoiceRecorder } from '@/components/chat/voice-recorder'
import { SearchMessages } from '@/components/chat/search-messages'
import { supabase } from '@/lib/supabase'
import { useAuthStore } from '@/lib/stores'
import { formatMessageDate, shouldShowDateDivider, getInitials } from '@/lib/utils'
import { sendToUltron, isMessageToUltron, extractUltronPrompt } from '@/lib/ultron'
import { isRoomMuted, withDefaultUserSettings } from '@/lib/rich-messaging'
import { mergeMessages, olderMessagesFilter, rememberEvent, type MessageCursor } from '@/lib/chat-reliability'
import { format, isToday, isYesterday, isSameDay } from 'date-fns'
import type { Message, Room, TypingStatus, PresenceState } from '@/lib/types'
import { toast } from 'sonner'
import { 
  Send, 
  Image as ImageIcon,
  Smile, 
  MoreVertical, 
  ArrowLeft,
  Lock,
  Users,
  Copy,
  Trash2,
  Edit2,
  Sticker,
  FileText,
  X,
  Check,
  CheckCheck,
  Search,
  Mic,
  MoreHorizontal,
  Phone,
  Video,
  Info,
  ChevronDown,
  Quote,
  Star,
  Forward,
  Crown,
  Shield,
  Ban,
  Film,
  BellOff,
  BellRing
} from 'lucide-react'

interface ChatViewProps {
  room: Room
  onBack: () => void
  unreadCount?: number
  onUnreadChange?: (count: number) => void
}

export function ChatView({ room, onBack, unreadCount = 0, onUnreadChange }: ChatViewProps) {
  const [message, setMessage] = useState('')
  const [messages, setMessages] = useState<Message[]>([])
  const [isLoading, setIsLoading] = useState(true)
  const [showEmojiPicker, setShowEmojiPicker] = useState(false)
  const [showStickerPicker, setShowStickerPicker] = useState(false)
  const [showGifPicker, setShowGifPicker] = useState(false)
  const [showImageUpload, setShowImageUpload] = useState(false)
  const [showFileUpload, setShowFileUpload] = useState(false)
  const [showVoiceRecorder, setShowVoiceRecorder] = useState(false)
  const [showSearch, setShowSearch] = useState(false)
  const [editingMessage, setEditingMessage] = useState<Message | null>(null)
  const [typingUsers, setTypingUsers] = useState<TypingStatus[]>([])
  const [replyTo, setReplyTo] = useState<Message | null>(null)
  const [isAtBottom, setIsAtBottom] = useState(true)
  const [copiedCode, setCopiedCode] = useState(false)
  const [onlineUsers, setOnlineUsers] = useState<string[]>([])
  const [showMembers, setShowMembers] = useState(false)
  const [members, setMembers] = useState<any[]>([])
  const [searchQuery, setSearchQuery] = useState('')
  const [searchResults, setSearchResults] = useState<Message[]>([])
  const [searchHighlighted, setSearchHighlighted] = useState<number>(-1)
  const [showForwardModal, setShowForwardModal] = useState(false)
  const [forwardMessage, setForwardMessage] = useState<string | null>(null)
  const [availableRooms, setAvailableRooms] = useState<Room[]>([])
  const [isAdmin, setIsAdmin] = useState(false)
  const [bannedUsers, setBannedUsers] = useState<string[]>([])
  const [isCurrentRoomMuted, setIsCurrentRoomMuted] = useState(false)
  
  // Pagination state
  const [hasMore, setHasMore] = useState(true)
  const [isLoadingMore, setIsLoadingMore] = useState(false)
  const [historyError, setHistoryError] = useState('')
  const [sendError, setSendError] = useState('')
  const [isSending, setIsSending] = useState(false)
  const historyCursor = useRef<MessageCursor | null>(null)
  const historyRequest = useRef<AbortController | null>(null)
  const historyBusy = useRef(false)
  const mounted = useRef(true)
  const sending = useRef(false)
  const sendRequest = useRef<AbortController | null>(null)
  const pendingSend = useRef<{ id: string; content: string; replyTo: string | null } | null>(null)
  const scrollAnchor = useRef<{ top: number; height: number } | null>(null)
  const typingChannelRef = useRef<ReturnType<typeof supabase.channel> | null>(null)
  const lastTyping = useRef(0)
  const messagesRef = useRef(messages)
  messagesRef.current = messages
  const MESSAGES_PER_PAGE = 50
  
  const messagesEndRef = useRef<HTMLDivElement>(null)
  const messagesContainerRef = useRef<HTMLDivElement>(null)
  const typingTimeoutRef = useRef<NodeJS.Timeout | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const isAtBottomRef = useRef(isAtBottom)
  const unreadCountRef = useRef(unreadCount)
  
  const user = useAuthStore((state) => state.user)
  const rawSettings = useAuthStore((state) => state.settings)
  const settings = useMemo(() => withDefaultUserSettings(rawSettings), [rawSettings])
  const updateSettings = useAuthStore((state) => state.updateSettings)

  const scrollToBottom = useCallback(() => {
    const viewport = messagesContainerRef.current
    if (viewport) viewport.scrollTo({ top: viewport.scrollHeight, behavior: settings.reduced_motion || window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })
  }, [settings.reduced_motion])

  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false; historyRequest.current?.abort(); sendRequest.current?.abort()
      historyRequest.current = null; historyBusy.current = false
      if (typingTimeoutRef.current) clearTimeout(typingTimeoutRef.current)
    }
  }, [])

  useEffect(() => {
    isAtBottomRef.current = isAtBottom
  }, [isAtBottom])

  useEffect(() => {
    unreadCountRef.current = unreadCount
  }, [unreadCount])

  const requestRoomPush = useCallback((messageId: string) => {
    if (!user || isCurrentRoomMuted) return

    fetch('/api/push/room-message', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        roomId: room.id,
        messageId,
        senderId: user.id,
      }),
    }).catch((error) => {
      console.error('Room push request failed:', error)
    })
  }, [isCurrentRoomMuted, room.id, user])

  // Load messages with reactions (with pagination)
  // Fetch newest first; merge pages chronologically with a stable UUID tie-breaker.
  const loadMessages = useCallback(async (loadMore = false) => {
    if (historyBusy.current) return
    historyBusy.current = true
    const controller = new AbortController()
    historyRequest.current = controller
    const timeout = setTimeout(() => controller.abort(), 12_000)
    if (loadMore) {
      setIsLoadingMore(true)
    } else {
      setIsLoading(true)
    }
    
    try {
      const { supabase } = await import('@/lib/supabase')

      let query = supabase
        .from('messages')
        .select(`
          *,
          sender:users(id, username, avatar_color),
          reactions:message_reactions(*, user:users(id, username))
        `)
        .eq('room_id', room.id)
        .order('created_at', { ascending: false }) // NEWEST first
        .order('id', { ascending: false })
        .limit(MESSAGES_PER_PAGE)

      // If loading more, get messages older than the oldest (scroll up)
      if (loadMore && historyCursor.current) {
        query = query.or(olderMessagesFilter(historyCursor.current))
      }

      const { data, error } = await query.abortSignal(controller.signal)
      if (!mounted.current || historyRequest.current !== controller) return
      if (error || !data) throw error || new Error('History unavailable')
      if (loadMore && messagesContainerRef.current) {
        scrollAnchor.current = { top: messagesContainerRef.current.scrollTop, height: messagesContainerRef.current.scrollHeight }
      }
      setMessages(prev => mergeMessages(prev, data as Message[]))
      if (loadMore || !historyCursor.current) {
        const oldest = data[data.length - 1]
        if (oldest) historyCursor.current = { id: oldest.id, created_at: oldest.created_at }
        setHasMore(data.length === MESSAGES_PER_PAGE)
      }
      setHistoryError('')
    } catch {
      if (mounted.current && historyRequest.current === controller) setHistoryError('Could not load message history. Your loaded messages are still available.')
    } finally {
      clearTimeout(timeout)
      if (historyRequest.current === controller) {
        historyBusy.current = false
        if (mounted.current) { setIsLoading(false); setIsLoadingMore(false) }
      }
    }
  }, [room.id])

  useLayoutEffect(() => {
    const anchor = scrollAnchor.current
    const viewport = messagesContainerRef.current
    if (anchor && viewport) {
      viewport.scrollTop = anchor.top + viewport.scrollHeight - anchor.height
      scrollAnchor.current = null
    }
  }, [messages])

  // Load more when scrolling up
  const loadMoreMessages = useCallback(() => {
    if (!isLoadingMore && hasMore && !isAtBottomRef.current) {
      loadMessages(true)
    }
  }, [isLoadingMore, hasMore, loadMessages])

  // Load room members and check admin status
  const loadMembers = useCallback(async () => {
    if (!user) return

    try {
      const response = await fetch(`/api/rooms/${room.id}/members`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        cache: 'no-store',
        body: JSON.stringify({
          userId: user.id,
          username: user.username,
        }),
      })

      if (!response.ok) {
        throw new Error('Room members request failed')
      }

      const data = await response.json()
      setMembers(data.members ?? [])
      const currentMember = (data.members ?? []).find((member: any) => member.user_id === user.id)
      setIsCurrentRoomMuted(Boolean(currentMember?.is_muted || isRoomMuted(settings, room.id)))
      setIsAdmin(Boolean(data.isAdmin))
      setBannedUsers(data.bannedUsers ?? [])
    } catch (e) {
      console.error('Load members error:', e)
    }
  }, [room.id, settings, user])

  useEffect(() => { void loadMessages() }, [loadMessages])
  useEffect(() => { void loadMembers() }, [loadMembers])

  useEffect(() => {
    setIsCurrentRoomMuted(isRoomMuted(settings, room.id))
  }, [room.id, settings])

  // Subscribe to realtime changes
  useEffect(() => {
    let channel: any
    let presenceChannel: any
    let typingChannel: any
    let cancelled = false
    const seen = new Set<string>()

    const setupRealtime = async () => {
      const { supabase } = await import('@/lib/supabase')
      if (cancelled) return
      const roomChannelName = `room:${room.id}:${user?.id ?? 'guest'}:${Date.now()}:${Math.random().toString(36).slice(2)}`
      await Promise.all(supabase
        .getChannels()
        .filter((existingChannel: any) =>
          existingChannel.topic === `realtime:presence:${room.id}` ||
          existingChannel.topic === `realtime:typing:${room.id}`
        )
        .map((existingChannel: any) => supabase.removeChannel(existingChannel)))
      if (cancelled) return

      channel = supabase
        .channel(roomChannelName)
        .on(
          'postgres_changes',
          {
            event: 'INSERT',
            schema: 'public',
            table: 'messages',
            filter: `room_id=eq.${room.id}`,
          },
          async (payload) => {
            // Replayed events must not repeat the fetch or unread increment.
            if (cancelled || !rememberEvent(seen, payload.new.id)) return
            
            // Fetch full message with sender and reactions
            const { data: fullMessage } = await supabase
              .from('messages')
              .select(`*, sender:users(id, username, avatar_color), reactions:message_reactions(*, user:users(id, username))`)
              .eq('id', payload.new.id)
              .single()
            
            if (fullMessage && !cancelled) {
              // Check if message already exists (avoid duplicates)
              setMessages(prev => {
                return mergeMessages(prev, [{ ...fullMessage, status: 'sent' } as Message])
              })
              
              // Update unread if not at bottom
              if (!isAtBottomRef.current && fullMessage.user_id !== user?.id) {
                unreadCountRef.current += 1
                onUnreadChange?.(unreadCountRef.current)
              }
              
              // Scroll to bottom if at bottom
              if (isAtBottomRef.current) {
                scrollToBottom()
              }
            }
          }
        )
        .on(
          'postgres_changes',
          {
            event: 'UPDATE',
            schema: 'public',
            table: 'messages',
            filter: `room_id=eq.${room.id}`,
          },
          (payload) => {
            const updatedMessage = payload.new as Message
            setMessages(prev => 
              prev.map(m => m.id === updatedMessage.id ? { ...m, ...updatedMessage } : m)
            )
          }
        )
        .on(
          'postgres_changes',
          {
            event: 'DELETE',
            schema: 'public',
            table: 'messages',
            filter: `room_id=eq.${room.id}`,
          },
          (payload) => {
            setMessages(prev => prev.filter(m => m.id !== payload.old.id))
          }
        )
        .on(
          'postgres_changes',
          {
            event: '*',
            schema: 'public',
            table: 'message_reactions',
          },
          async payload => {
            const changed = (payload.eventType === 'DELETE' ? payload.old : payload.new) as { id?: string; message_id?: string }
            const changedId = changed.message_id ?? messagesRef.current.find(message => message.reactions?.some(reaction => reaction.id === changed.id))?.id
            if (!changedId || !messagesRef.current.some(message => message.id === changedId)) return
            const { data } = await supabase.from('messages')
              .select('*, sender:users(id, username, avatar_color), reactions:message_reactions(*, user:users(id, username))')
              .eq('id', changedId).single()
            if (data && !cancelled) setMessages(prev => mergeMessages(prev, [data as Message]))
          }
        )
        .subscribe()

      // Presence channel
      presenceChannel = supabase.channel(`presence:${room.id}`)
      presenceChannel
        .on('presence', { event: 'sync' }, () => {
          const state = presenceChannel.presenceState()
          const users = Object.values(state).flat() as any[]
          setOnlineUsers(users.map(u => u.user_id))
        })
        .subscribe(async (status: string) => {
          if (status === 'SUBSCRIBED' && user) {
            await presenceChannel.track({
              user_id: user.id,
              username: user.username,
              avatar_color: user.avatar_color,
              online_at: new Date().toISOString(),
            })
          }
        })

      // Typing indicator channel
      typingChannel = supabase.channel(`typing:${room.id}`)
      typingChannelRef.current = typingChannel
      typingChannel
        .on('broadcast', { event: 'typing' }, ({ payload }: { payload: any }) => {
          if (payload.user_id !== user?.id) {
            setTypingUsers(prev => {
              const filtered = prev.filter(t => t.user_id !== payload.user_id)
              if (payload.is_typing) {
                return [...filtered, payload]
              }
              return filtered
            })
          }
        })
        .subscribe()
    }

    setupRealtime()

    return () => {
      cancelled = true
      typingChannelRef.current = null
      // Clean up all channels
      for (const active of [channel, presenceChannel, typingChannel]) if (active) void supabase.removeChannel(active)
    }
  }, [room.id, user, onUnreadChange, scrollToBottom])

  useEffect(() => {
    if (isAtBottom) {
      scrollToBottom()
    }
  }, [messages, isAtBottom, scrollToBottom])

  const handleScroll = () => {
    if (!messagesContainerRef.current) return
    const { scrollTop, scrollHeight, clientHeight } = messagesContainerRef.current
    const atBottom = scrollHeight - scrollTop - clientHeight < 100
    isAtBottomRef.current = atBottom
    setIsAtBottom(atBottom)
    if (atBottom) {
      onUnreadChange?.(0)
    }
    
    // Load more when scrolling near top
    if (scrollTop < 200 && hasMore && !isLoadingMore && !historyError && !atBottom) {
      loadMoreMessages()
    }
  }

  const handleSendMessage = async () => {
    if (sending.current) return
    if (!message.trim() && !editingMessage) return
    if (!user) return

    const trimmedMessage = message.trim()
    if (!trimmedMessage && !editingMessage) return

    // Check if message is directed at @ultron
    const isUltronMessage = isMessageToUltron(trimmedMessage)
    const submittedDraft = message
    const submittedReply = replyTo
    const editingId = editingMessage?.id
    if (!editingId && (!pendingSend.current || pendingSend.current.content !== trimmedMessage || pendingSend.current.replyTo !== (submittedReply?.id ?? null))) {
      pendingSend.current = { id: crypto.randomUUID(), content: trimmedMessage, replyTo: submittedReply?.id ?? null }
    }
    const messageId = pendingSend.current?.id
    sending.current = true; setIsSending(true); setSendError('')
    const controller = new AbortController()
    sendRequest.current = controller
    const timeout = setTimeout(() => controller.abort(), 15_000)
    let confirmed = false
    let thinkingId: string | undefined

    try {
      const { supabase } = await import('@/lib/supabase')

      if (editingMessage) {
        // Update existing message
        const { error } = await supabase
          .from('messages')
          .update({ 
            content: trimmedMessage, 
            updated_at: new Date().toISOString() 
          })
          .eq('id', editingMessage.id)
          .eq('user_id', user.id)
          .abortSignal(controller.signal)

        if (error) throw error
        if (!mounted.current) return
        if (!error) {
          setMessages(prev => prev.map(m => 
            m.id === editingMessage.id 
              ? { ...m, content: trimmedMessage, updated_at: new Date().toISOString() }
              : m
          ))
        }
        setEditingMessage(null)
        setMessage(current => current === submittedDraft ? '' : current)
      } else {
        // Optimistic UI
        const tempId = messageId!
        const optimisticMessage: Message = {
          id: tempId,
          room_id: room.id,
          user_id: user.id,
          content: trimmedMessage,
          type: 'text',
          created_at: new Date().toISOString(),
          sender: { username: user.username, avatar_color: user.avatar_color },
          status: 'sending' as const,
          reply_to: replyTo?.id || undefined,
          reply_to_message: replyTo || undefined,
        }
        
        setMessages(prev => mergeMessages(prev, [optimisticMessage]))
        scrollToBottom()

        // Send to server
        let { data, error } = await supabase
          .from('messages')
          .insert({
            id: tempId,
            room_id: room.id,
            user_id: user.id,
            content: trimmedMessage,
            type: 'text',
            reply_to: replyTo?.id || null,
          })
          .select(`*, sender:users(id, username, avatar_color), reactions:message_reactions(*, user:users(id, username))`)
          .abortSignal(controller.signal)
          .single()

        // A previous attempt may have committed even when its response was lost.
        if (error?.code === '23505') {
          const existing = await supabase.from('messages')
            .select('*, sender:users(id, username, avatar_color), reactions:message_reactions(*, user:users(id, username))')
            .eq('id', tempId).eq('room_id', room.id).eq('user_id', user.id)
            .abortSignal(controller.signal)
            .single()
          data = existing.data; error = existing.error
        }
        if (!mounted.current) return

        if (!error && data) {
          // Replace optimistic message with real one
          setMessages(prev => mergeMessages(prev, [{ ...data, status: 'sent' } as Message]))
          setMessage(current => current === submittedDraft ? '' : current)
          setReplyTo(current => current?.id === submittedReply?.id ? null : current)
          pendingSend.current = null
          confirmed = true
          clearTimeout(timeout)
          sending.current = false; setIsSending(false); sendRequest.current = null
          requestRoomPush(data.id)
          
          // If this is a message to @ultron, get response
          if (isUltronMessage) {
            const prompt = extractUltronPrompt(trimmedMessage)
            if (prompt) {
              // Add "thinking" indicator
              thinkingId = `temp-thinking-${data.id}`
              const thinkingMessage: Message = {
                id: thinkingId,
                room_id: room.id,
                user_id: 'ultron',
                content: '🤖 Thinking...',
                type: 'text',
                created_at: new Date().toISOString(),
                sender: { username: 'ultron', avatar_color: '#9333ea' },
                status: 'sending' as const,
              }
              setMessages(prev => [...prev, thinkingMessage])
              scrollToBottom()

              // Call Ultron API
              const response = await sendToUltron(room.id, user.id, user.username, prompt, data.id)
              
              // Remove thinking indicator
              setMessages(prev => prev.filter(m => m.id !== thinkingId))
              
              if (response.success && response.response) {
                // Post Ultron's response
                const { data: ultronData } = await supabase
                  .from('messages')
                  .insert({
                    room_id: room.id,
                    user_id: 'ultron', // Special bot user
                    content: response.response,
                    type: 'text',
                  })
                  .select(`*, sender:users(id, username, avatar_color), reactions:message_reactions(*, user:users(id, username))`)
                  .single()
                
                if (ultronData) {
                  setMessages(prev => mergeMessages(prev, [ultronData as Message]))
                }
              } else {
                // Post error response
                const { data: errorData } = await supabase
                  .from('messages')
                  .insert({
                    room_id: room.id,
                    user_id: 'ultron',
                    content: `⚠️ ${response.error || 'Failed to get response from AI assistant'}`,
                    type: 'text',
                  })
                  .select(`*, sender:users(id, username, avatar_color), reactions:message_reactions(*, user:users(id, username))`)
                  .single()
                
                if (errorData) {
                  setMessages(prev => mergeMessages(prev, [errorData as Message]))
                }
              }
              scrollToBottom()
            }
          }
        } else {
          throw error || new Error('Message was not confirmed')
        }
      }

    } catch {
      if (mounted.current) {
        if (confirmed) {
          setMessages(prev => prev.filter(item => item.id !== thinkingId))
          toast.error('Your message was sent, but the assistant response failed.')
        } else {
          setMessages(prev => prev.filter(item => item.id !== messageId || item.status !== 'sending'))
          setSendError('Message not confirmed. Your draft is kept; retry when connected.')
        }
      }
    } finally {
      clearTimeout(timeout)
      if (sendRequest.current === controller) {
        sending.current = false; sendRequest.current = null
        if (mounted.current) setIsSending(false)
      }
    }
  }

  const handleSendImage = async (url: string, fileName: string) => {
    if (!user) return

    try {
      const { supabase } = await import('@/lib/supabase')
      
      const { data, error } = await supabase
        .from('messages')
        .insert({
          room_id: room.id,
          user_id: user.id,
          content: fileName,
          type: 'image',
          file_url: url,
          file_name: fileName,
          reply_to: replyTo?.id || null,
        })
        .select(`*, sender:users(id, username, avatar_color), reactions:message_reactions(*, user:users(id, username))`)
        .single()

      if (!error && data) {
        setMessages(prev => mergeMessages(prev, [data as Message]))
        requestRoomPush(data.id)
        scrollToBottom()
      }

      setShowImageUpload(false)
      setReplyTo(null)
    } catch (e) {
      console.error('Send image error:', e)
      toast.error('Failed to send image')
    }
  }

  const handleSendFile = async (url: string, fileName: string, fileType: string, fileSize: number) => {
    if (!user) return

    try {
      const { supabase } = await import('@/lib/supabase')
      
      const { data, error } = await supabase
        .from('messages')
        .insert({
          room_id: room.id,
          user_id: user.id,
          content: fileName,
          type: 'file',
          file_url: url,
          file_name: fileName,
          reply_to: replyTo?.id || null,
        })
        .select(`*, sender:users(id, username, avatar_color), reactions:message_reactions(*, user:users(id, username))`)
        .single()

      if (!error && data) {
        setMessages(prev => mergeMessages(prev, [data as Message]))
        requestRoomPush(data.id)
        scrollToBottom()
      }
      
      setShowFileUpload(false)
      setReplyTo(null)
    } catch (e) {
      console.error('Send file error:', e)
      toast.error('Failed to send file')
    }
  }

  const handleSendVoice = async (url: string, duration: number) => {
    if (!user) return

    try {
      const { supabase } = await import('@/lib/supabase')
      
      const { data, error } = await supabase
        .from('messages')
        .insert({
          room_id: room.id,
          user_id: user.id,
          content: `Voice message (${Math.round(duration)}s)`,
          type: 'voice',
          file_url: url,
          reply_to: replyTo?.id || null,
        })
        .select(`*, sender:users(id, username, avatar_color), reactions:message_reactions(*, user:users(id, username))`)
        .single()

      if (!error && data) {
        setMessages(prev => mergeMessages(prev, [data as Message]))
        requestRoomPush(data.id)
        scrollToBottom()
      }
      
      setShowVoiceRecorder(false)
      setReplyTo(null)
    } catch (e) {
      console.error('Send voice error:', e)
      toast.error('Failed to send voice message')
    }
  }

  const handleSendSticker = async (url: string, stickerName: string) => {
    if (!user) return

    try {
      const { supabase } = await import('@/lib/supabase')
      
      const { data, error } = await supabase
        .from('messages')
        .insert({
          room_id: room.id,
          user_id: user.id,
          content: stickerName,
          type: 'sticker',
          file_url: url,
          reply_to: replyTo?.id || null,
        })
        .select(`*, sender:users(id, username, avatar_color), reactions:message_reactions(*, user:users(id, username))`)
        .single()

      if (!error && data) {
        setMessages(prev => mergeMessages(prev, [data as Message]))
        requestRoomPush(data.id)
        scrollToBottom()
      }
      
      setShowStickerPicker(false)
      setReplyTo(null)
    } catch (e) {
      console.error('Send sticker error:', e)
      toast.error('Failed to send sticker')
    }
  }

  const handleSendGif = async (gif: { url: string; previewUrl: string; title: string }) => {
    if (!user) return

    try {
      const { supabase } = await import('@/lib/supabase')

      const { data, error } = await supabase
        .from('messages')
        .insert({
          room_id: room.id,
          user_id: user.id,
          content: gif.title || 'GIF',
          type: 'gif',
          file_url: gif.url,
          file_name: gif.previewUrl,
          reply_to: replyTo?.id || null,
        })
        .select(`*, sender:users(id, username, avatar_color), reactions:message_reactions(*, user:users(id, username))`)
        .single()

      if (!error && data) {
        setMessages(prev => mergeMessages(prev, [data as Message]))
        requestRoomPush(data.id)
        scrollToBottom()
      }

      setShowGifPicker(false)
      setReplyTo(null)
    } catch (e) {
      console.error('Send GIF error:', e)
      toast.error('Failed to send GIF')
    }
  }

  const handleDeleteMessage = async (messageId: string) => {
    try {
      const { supabase } = await import('@/lib/supabase')
      await supabase
        .from('messages')
        .update({ is_deleted: true, content: 'This message was deleted' })
        .eq('id', messageId)
        .eq('user_id', user!.id)

      setMessages(prev => prev.map(m => 
        m.id === messageId 
          ? { ...m, is_deleted: true, content: 'This message was deleted' }
          : m
      ))
      toast.success('Message deleted')
    } catch (e) {
      console.error('Delete message error:', e)
      toast.error('Failed to delete message')
    }
  }

  const handleReaction = async (messageId: string, emoji: string) => {
    if (!user) return

    try {
      const { supabase } = await import('@/lib/supabase')
      
      const { data: existing } = await supabase
        .from('message_reactions')
        .select('id')
        .eq('message_id', messageId)
        .eq('user_id', user.id)
        .eq('emoji', emoji)
        .single()

      if (existing) {
        await supabase.from('message_reactions').delete().eq('id', existing.id)
      } else {
        await supabase.from('message_reactions').insert({
          message_id: messageId,
          user_id: user.id,
          emoji,
        })
      }
      
      const { data } = await supabase.from('messages')
        .select('*, sender:users(id, username, avatar_color), reactions:message_reactions(*, user:users(id, username))')
        .eq('id', messageId).single()
      if (data && mounted.current) setMessages(prev => mergeMessages(prev, [data as Message]))
    } catch (e) {
      console.error('Reaction error:', e)
    }
  }

  const handleStarMessage = async (messageId: string, isStarred: boolean) => {
    if (!user) return

    try {
      const { supabase } = await import('@/lib/supabase')
      
      await supabase
        .from('messages')
        .update({ is_starred: !isStarred })
        .eq('id', messageId)

      setMessages(prev => prev.map(m => 
        m.id === messageId ? { ...m, is_starred: !isStarred } : m
      ))
      
      toast.success(isStarred ? 'Removed from starred' : 'Added to starred')
    } catch (e) {
      console.error('Star error:', e)
      toast.error('Failed to star message')
    }
  }

  const handleForwardMessage = async (messageId: string) => {
    setForwardMessage(messageId)
    setShowForwardModal(true)
  }

  const handleCopyLink = async (messageId: string) => {
    const link = `${window.location.origin}/chat/${room.id}?msg=${messageId}`
    await navigator.clipboard.writeText(link)
    toast.success('Message link copied!')
  }

  const handleKickUser = async (memberId: string, memberName: string) => {
    if (!user || !isAdmin) return

    try {
      const { supabase } = await import('@/lib/supabase')
      
      // Remove from room
      await supabase
        .from('room_members')
        .delete()
        .eq('room_id', room.id)
        .eq('user_id', memberId)

      toast.success(`${memberName} has been removed from the room`)
      loadMembers()
    } catch (e) {
      console.error('Kick error:', e)
      toast.error('Failed to remove user')
    }
  }

  const handleBanUser = async (memberId: string, memberName: string) => {
    if (!user || !isAdmin) return

    try {
      const { supabase } = await import('@/lib/supabase')
      
      // Remove from room
      await supabase
        .from('room_members')
        .delete()
        .eq('room_id', room.id)
        .eq('user_id', memberId)

      // Add to banned list
      await supabase
        .from('room_bans')
        .upsert({
          room_id: room.id,
          user_id: memberId,
          banned_by: user.id,
          reason: 'Kicked by admin',
        })

      toast.success(`${memberName} has been banned from the room`)
      loadMembers()
    } catch (e) {
      console.error('Ban error:', e)
      toast.error('Failed to ban user')
    }
  }

  const handleMakeAdmin = async (memberId: string, memberName: string) => {
    if (!user || !isAdmin) return

    try {
      const { supabase } = await import('@/lib/supabase')
      
      await supabase
        .from('room_admins')
        .upsert({
          room_id: room.id,
          user_id: memberId,
          role: 'admin',
        })

      toast.success(`${memberName} is now an admin`)
      loadMembers()
    } catch (e) {
      console.error('Make admin error:', e)
      toast.error('Failed to make admin')
    }
  }

  const handleTyping = async (isTyping: boolean) => {
    if (!user) return
    if (isTyping && Date.now() - lastTyping.current < 1500) return
    lastTyping.current = isTyping ? Date.now() : 0

    try {
      const channel = typingChannelRef.current
      if (!channel) return
      
      channel.send({
        type: 'broadcast',
        event: 'typing',
        payload: {
          room_id: room.id,
          user_id: user.id,
          username: user.username,
          is_typing: isTyping,
          updated_at: new Date().toISOString(),
        },
      })
    } catch (e) {
      console.error('Typing error:', e)
    }
  }

  const handleInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const value = e.target.value
    if (value.length > 2000) return // Max 2000 chars
    setMessage(value)
    
    // Send typing indicator
    handleTyping(true)
    
    // Clear previous timeout
    if (typingTimeoutRef.current) {
      clearTimeout(typingTimeoutRef.current)
    }
    
    // Set timeout to stop typing
    typingTimeoutRef.current = setTimeout(() => {
      handleTyping(false)
    }, 2000)
  }

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      if (e.nativeEvent.isComposing) return
      e.preventDefault()
      handleSendMessage()
    }
  }

  const copyRoomCode = () => {
    navigator.clipboard.writeText(room.code)
    setCopiedCode(true)
    toast.success('Room code copied!')
    setTimeout(() => setCopiedCode(false), 2000)
  }

  const toggleRoomMute = async () => {
    if (!user) return
    const nextMuted = !isCurrentRoomMuted

    try {
      const { supabase } = await import('@/lib/supabase')
      const { error } = await supabase
        .from('room_members')
        .update({ is_muted: nextMuted })
        .eq('room_id', room.id)
        .eq('user_id', user.id)

      if (error) throw error

      setIsCurrentRoomMuted(nextMuted)
      const mutedRooms = new Set(settings.muted_rooms ?? [])
      if (nextMuted) {
        mutedRooms.add(room.id)
      } else {
        mutedRooms.delete(room.id)
      }
      updateSettings({ muted_rooms: Array.from(mutedRooms) })
      toast.success(nextMuted ? 'Room muted' : 'Room unmuted')
    } catch (error) {
      console.error('Mute room error:', error)
      toast.error('Failed to update room notifications')
    }
  }

  const handleSearch = (query: string) => {
    setSearchQuery(query)
    if (query.trim()) {
      const results = messages.filter(m => 
        m.content.toLowerCase().includes(query.toLowerCase())
      )
      setSearchResults(results)
      setSearchHighlighted(-1)
    } else {
      setSearchResults([])
    }
  }

  const scrollToSearchResult = (index: number) => {
    setSearchHighlighted(index)
    // Find message in DOM and scroll to it
    const messageElements = messagesContainerRef.current?.querySelectorAll('[data-message-id]')
    if (messageElements && messageElements[index]) {
      messageElements[index].scrollIntoView({ behavior: 'smooth', block: 'center' })
    }
  }

  const messagesById = new Map(messages.map((msg) => [msg.id, msg]))
  const displayMessages = messages.map((msg) => ({
    ...msg,
    reply_to_message: msg.reply_to ? messagesById.get(msg.reply_to) ?? msg.reply_to_message : msg.reply_to_message,
  }))

  // Group messages by date
  const groupedMessages: { date: string; messages: Message[] }[] = []
  let currentDate = ''

  displayMessages.forEach((msg) => {
    const msgDate = format(new Date(msg.created_at), 'yyyy-MM-dd')
    if (msgDate !== currentDate) {
      currentDate = msgDate
      groupedMessages.push({ date: msgDate, messages: [msg] })
    } else {
      groupedMessages[groupedMessages.length - 1].messages.push(msg)
    }
  })

  return (
    <div className="premium-chat-shell flex h-[100dvh] flex-col overflow-hidden bg-background">
      {/* Header */}
      <div className="glass-panel z-10 mx-3 mt-3 flex h-16 items-center gap-3 rounded-2xl border border-white/10 px-4 shadow-2xl shadow-black/10">
        <Button variant="ghost" size="icon" onClick={onBack} aria-label="Back to rooms">
          <ArrowLeft className="h-5 w-5" />
        </Button>
        
        <div className="min-w-0 flex-1 flex items-center gap-3 cursor-pointer" onClick={() => setShowMembers(true)}>
          <div className="hidden sm:flex shrink-0 w-10 h-10 rounded-full bg-primary/10 items-center justify-center">
            <span className="text-lg font-semibold text-primary">{room.name[0]?.toUpperCase()}</span>
          </div>
          <div className="min-w-0">
            <p className="truncate font-semibold">{room.name}</p>
            <p className="truncate text-xs text-muted-foreground">
              {onlineUsers.length} online • {room.code} {isCurrentRoomMuted ? '• muted' : ''}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1">
          <Button variant="ghost" size="icon" onClick={() => setShowSearch(!showSearch)} aria-label="Search messages">
            <Search className="h-5 w-5" />
          </Button>
          <Button variant="ghost" size="icon" onClick={() => setShowMembers(true)} aria-label="View room members">
            <Users className="h-5 w-5" />
          </Button>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon" aria-label="Room actions">
                <MoreVertical className="h-5 w-5" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onClick={copyRoomCode}>
                <Copy className="h-4 w-4 mr-2" />
                {copiedCode ? 'Copied!' : 'Copy Room Code'}
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem onClick={() => setShowMembers(true)}>
                <Users className="h-4 w-4 mr-2" />
                View Members
              </DropdownMenuItem>
              <DropdownMenuItem onClick={toggleRoomMute}>
                {isCurrentRoomMuted ? <BellRing className="h-4 w-4 mr-2" /> : <BellOff className="h-4 w-4 mr-2" />}
                {isCurrentRoomMuted ? 'Unmute Room' : 'Mute Room'}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>

      {/* Search Bar */}
      {showSearch && (
        <div className="border-b p-3 bg-muted/30">
          <SearchMessages 
            onSearch={handleSearch}
            results={searchResults}
            onResultClick={(idx) => scrollToSearchResult(idx)}
            highlighted={searchHighlighted}
          />
        </div>
      )}

      {/* Messages Area */}
      <ScrollArea 
        className="min-h-0 flex-1"
        viewportRef={messagesContainerRef}
        onViewportScroll={handleScroll}
      >
        <div className="space-y-4 p-4 md:p-6">
          {historyError && <div role="alert" className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-sm">
            <p>{historyError}</p><Button variant="outline" size="sm" className="mt-2" onClick={() => void loadMessages(Boolean(historyCursor.current))}>Retry message history</Button>
          </div>}
          {hasMore && !isLoading && messages.length > 0 && <div className="text-center"><Button variant="outline" size="sm" disabled={isLoadingMore} onClick={() => void loadMessages(true)}>{isLoadingMore ? 'Loading older messages...' : 'Load older messages'}</Button></div>}
          {/* Load more indicator */}
          {isLoadingMore && (
            <div className="flex items-center justify-center py-2">
              <div className="w-6 h-6 border-2 border-primary border-t-transparent rounded-full animate-spin" />
            </div>
          )}
          
          {/* No more messages indicator */}
          {!hasMore && messages.length > 0 && (
            <div className="flex items-center justify-center py-2">
              <span className="text-xs text-muted-foreground">Beginning of conversation</span>
            </div>
          )}
          
          {isLoading ? (
            <div className="flex items-center justify-center h-full">
              <div className="w-8 h-8 border-4 border-primary border-t-transparent rounded-full animate-spin" />
            </div>
          ) : messages.length === 0 && !historyError ? (
            <div className="flex flex-col items-center justify-center h-full text-center">
              <div className="w-16 h-16 rounded-full bg-muted flex items-center justify-center mb-4">
                <MessageCircle className="h-8 w-8 text-muted-foreground" />
              </div>
              <p className="text-lg font-medium mb-1">No messages yet</p>
              <p className="text-sm text-muted-foreground">
                Start the conversation by sending a message!
              </p>
            </div>
          ) : (
            groupedMessages.map((group, groupIdx) => (
              <div key={group.date}>
                <div className="flex items-center justify-center my-4">
                  <span className="bg-muted text-muted-foreground text-xs px-3 py-1 rounded-full">
                    {formatMessageDate(group.date)}
                  </span>
                </div>
                
                {group.messages.map((msg, msgIdx) => {
                  const prevMsg = groupIdx === 0 && msgIdx === 0 
                    ? null 
                    : msgIdx === 0
                      ? groupedMessages[groupIdx - 1].messages[groupedMessages[groupIdx - 1].messages.length - 1]
                      : group.messages[msgIdx - 1]
                  
                  const isGrouped = prevMsg && 
                    prevMsg.user_id === msg.user_id &&
                    new Date(msg.created_at).getTime() - new Date(prevMsg.created_at).getTime() < 60000

                  return (
                    <div key={msg.id} data-message-id={msg.id}>
                      <MessageBubble
                        message={msg}
                        isOwn={msg.user_id === user?.id}
                        isGrouped={!!isGrouped}
                        onReply={() => setReplyTo(msg)}
                        onEdit={() => {
                          setEditingMessage(msg)
                          setMessage(msg.content)
                        }}
                        onDelete={() => handleDeleteMessage(msg.id)}
                        onReaction={(emoji) => handleReaction(msg.id, emoji)}
                        onStar={() => handleStarMessage(msg.id, !!msg.is_starred)}
                        onForward={() => handleForwardMessage(msg.id)}
                        onCopyLink={() => handleCopyLink(msg.id)}
                        searchQuery={searchQuery}
                        isHighlighted={searchResults[searchHighlighted]?.id === msg.id}
                        settings={settings}
                      />
                    </div>
                  )
                })}
              </div>
            ))
          )}
          
          {typingUsers.length > 0 && (
            <div className="flex items-center gap-2 text-muted-foreground text-sm">
              <TypingIndicator users={typingUsers.map(t => t.username)} />
            </div>
          )}
          
          <div ref={messagesEndRef} />
        </div>
      </ScrollArea>

      {/* Jump to bottom button */}
      {!isAtBottom && (
        <Button 
          className="absolute bottom-24 right-8 rounded-full shadow-lg"
          size="icon"
          aria-label="Jump to latest message"
          onClick={() => {
            scrollToBottom()
            onUnreadChange?.(0)
          }}
        >
          {unreadCount > 0 ? (
            <span className="absolute -top-1 -right-1 bg-red-500 text-white text-xs rounded-full w-5 h-5 flex items-center justify-center">
              {unreadCount > 9 ? '9+' : unreadCount}
            </span>
          ) : (
            <ChevronDown className="h-5 w-5" />
          )}
        </Button>
      )}

      {/* Reply Preview */}
      {replyTo && (
        <div className="border-t bg-muted/30 px-4 py-2 flex items-center gap-2">
          <Quote className="h-4 w-4 text-muted-foreground" />
          <span className="text-sm text-muted-foreground truncate flex-1">
            Reply to {replyTo.sender?.username}: {replyTo.content.slice(0, 50)}...
          </span>
          <Button variant="ghost" size="icon" onClick={() => setReplyTo(null)}>
            <X className="h-4 w-4" />
          </Button>
        </div>
      )}

      {/* Composer */}
      <div className="glass-panel mx-3 mb-3 rounded-2xl border border-white/10 p-3 shadow-2xl shadow-black/10">
        {sendError && <div role="alert" className="mb-3 flex flex-wrap items-center justify-between gap-2 text-sm text-amber-600 dark:text-amber-300"><p>{sendError}</p><Button variant="outline" size="sm" disabled={isSending || !message.trim()} onClick={() => void handleSendMessage()}>Retry message</Button></div>}
        <div className="flex flex-wrap items-end gap-2">
          <div className="flex w-full flex-wrap items-center gap-1 sm:w-auto">
            <TooltipProvider>
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button variant="ghost" size="icon" onClick={() => setShowImageUpload(true)} aria-label="Send image">
                    <ImageIcon className="h-5 w-5" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent>Send Image</TooltipContent>
              </Tooltip>
            </TooltipProvider>

            <TooltipProvider>
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button variant="ghost" size="icon" onClick={() => setShowFileUpload(true)} aria-label="Send file">
                    <FileText className="h-5 w-5" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent>Send File</TooltipContent>
              </Tooltip>
            </TooltipProvider>

            <TooltipProvider>
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button variant="ghost" size="icon" onClick={() => setShowVoiceRecorder(true)} aria-label="Record voice message">
                    <Mic className="h-5 w-5" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent>Voice Message</TooltipContent>
              </Tooltip>
            </TooltipProvider>

            <DropdownMenu open={showEmojiPicker} onOpenChange={setShowEmojiPicker}>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" size="icon" aria-label="Open emoji picker">
                  <Smile className="h-5 w-5" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" className="mb-2">
                <EmojiPicker onSelect={(emoji) => {
                  setMessage(prev => prev + emoji)
                  inputRef.current?.focus()
                }} />
              </DropdownMenuContent>
            </DropdownMenu>

            <DropdownMenu open={showStickerPicker} onOpenChange={setShowStickerPicker}>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" size="icon" aria-label="Open sticker picker">
                  <Sticker className="h-5 w-5" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" className="mb-2">
                <StickerPicker onSelect={handleSendSticker} onClose={() => setShowStickerPicker(false)} />
              </DropdownMenuContent>
            </DropdownMenu>

            <DropdownMenu open={showGifPicker} onOpenChange={setShowGifPicker}>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" size="icon" aria-label="Open GIF picker">
                  <Film className="h-5 w-5" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" className="mb-2 border-0 bg-transparent p-0 shadow-none">
                <GifPicker rating={settings.gif_rating} onSelect={handleSendGif} onClose={() => setShowGifPicker(false)} />
              </DropdownMenuContent>
            </DropdownMenu>
          </div>

          <div className="min-w-0 flex-1 relative">
            {editingMessage && (
              <div className="absolute -top-8 left-0 right-0 bg-muted rounded-t-lg px-3 py-1 flex items-center justify-between">
                <span className="text-xs">Editing message</span>
                <Button variant="ghost" size="icon" className="h-6 w-6" onClick={() => {
                  setEditingMessage(null)
                  setMessage('')
                }}>
                  <X className="h-4 w-4" />
                </Button>
              </div>
            )}
            <Input
              ref={inputRef}
              aria-label="Message"
              value={message}
              onChange={handleInputChange}
              onKeyDown={handleKeyDown}
              placeholder={editingMessage ? "Edit message..." : "Type a message..."}
              className="pr-20"
            />
          </div>

          {message.trim() || editingMessage ? (
            <Button size="icon" disabled={isSending} onClick={handleSendMessage} aria-label={isSending ? 'Sending message' : 'Send message'}>
              <Send className="h-5 w-5" />
            </Button>
          ) : (
            <Button size="icon" variant="secondary" aria-label="Record voice message" onClick={() => setShowVoiceRecorder(true)}>
              <Mic className="h-5 w-5" />
            </Button>
          )}
        </div>
      </div>

      {/* Modals */}
      {showImageUpload && (
        <ImageUpload 
          open={showImageUpload} 
          onOpenChange={setShowImageUpload}
          onUpload={handleSendImage}
        />
      )}

      {showFileUpload && (
        <FileUpload
          open={showFileUpload}
          onOpenChange={setShowFileUpload}
          onUpload={handleSendFile}
        />
      )}

      {showVoiceRecorder && (
        <VoiceRecorder
          open={showVoiceRecorder}
          onOpenChange={setShowVoiceRecorder}
          onSend={handleSendVoice}
        />
      )}

      {/* Members Panel */}
      {showMembers && (
        <div className="fixed inset-0 z-50 flex justify-end">
          <div className="absolute inset-0 bg-black/50" onClick={() => setShowMembers(false)} />
          <div className="relative w-80 bg-background h-full shadow-xl overflow-y-auto">
            <div className="p-4 border-b flex items-center justify-between">
              <h2 className="font-semibold">Members ({members.length})</h2>
              <Button variant="ghost" size="icon" onClick={() => setShowMembers(false)}>
                <X className="h-5 w-5" />
              </Button>
            </div>
            <div className="p-4 space-y-3">
              {members.map(member => {
                const isOnline = onlineUsers.includes(member.user?.id)
                const isSelf = member.user_id === user?.id
                const isMemberAdmin = member.role === 'admin' || isAdmin && member.user_id === user?.id
                
                return (
                  <div key={member.id} className="flex items-center gap-3 p-2 rounded-lg hover:bg-muted/50">
                    <div className="relative">
                      <Avatar className="h-10 w-10">
                        <AvatarFallback style={{ backgroundColor: member.user?.avatar_color }}>
                          {getInitials(member.user?.username || '?')}
                        </AvatarFallback>
                      </Avatar>
                      {isOnline && (
                        <span className="absolute -bottom-0.5 -right-0.5 w-3 h-3 bg-green-500 rounded-full border-2 border-background" />
                      )}
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2">
                        <p className="font-medium truncate">{member.user?.username}</p>
                        {isSelf && <span className="text-xs text-muted-foreground">(you)</span>}
                      </div>
                      <p className="text-xs text-muted-foreground">
                        {isOnline ? 'Online' : 'Offline'}
                      </p>
                    </div>
                    
                    {/* Admin controls */}
                    {isAdmin && !isSelf && (
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button variant="ghost" size="icon" className="h-8 w-8">
                            <MoreHorizontal className="h-4 w-4" />
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end">
                          {!member.role && (
                            <DropdownMenuItem onClick={() => handleMakeAdmin(member.user_id, member.user?.username)}>
                              <Crown className="h-4 w-4 mr-2" />
                              Make Admin
                            </DropdownMenuItem>
                          )}
                          <DropdownMenuItem 
                            onClick={() => handleKickUser(member.user_id, member.user?.username)}
                            className="text-destructive"
                          >
                            <Shield className="h-4 w-4 mr-2" />
                            Remove
                          </DropdownMenuItem>
                          <DropdownMenuItem 
                            onClick={() => handleBanUser(member.user_id, member.user?.username)}
                            className="text-destructive"
                          >
                            <Ban className="h-4 w-4 mr-2" />
                            Ban
                          </DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    )}
                  </div>
                )
              })}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

function MessageCircle(props: React.SVGProps<SVGSVGElement> & { className?: string }) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width="24"
      height="24"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      {...props}
    >
      <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
    </svg>
  )
}
