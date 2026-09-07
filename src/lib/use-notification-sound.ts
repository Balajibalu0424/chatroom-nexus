'use client'

import { useCallback, useEffect, useRef } from 'react'

export function useNotificationSound(enabled: boolean, volume: number) {
  const context = useRef<AudioContext | null>(null)
  const lastPlayed = useRef(0)
  useEffect(() => {
    if (!enabled) return
    const unlock = () => {
      const Audio = window.AudioContext || (window as typeof window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
      if (!Audio) return
      try {
        context.current ??= new Audio()
        if (context.current.state === 'suspended') void context.current.resume().catch(() => {})
      } catch { /* Audio is optional when a browser blocks it. */ }
    }
    window.addEventListener('pointerdown', unlock)
    window.addEventListener('keydown', unlock)
    return () => {
      window.removeEventListener('pointerdown', unlock); window.removeEventListener('keydown', unlock)
      if (context.current) void context.current.close().catch(() => {})
      context.current = null
    }
  }, [enabled])

  return useCallback(() => {
    const audio = context.current
    if (!enabled || volume <= 0 || !audio || audio.state !== 'running' || Date.now() - lastPlayed.current < 1000) return
    lastPlayed.current = Date.now()
    try {
      const oscillator = audio.createOscillator()
      const gain = audio.createGain()
      oscillator.frequency.setValueAtTime(740, audio.currentTime)
      oscillator.frequency.exponentialRampToValueAtTime(520, audio.currentTime + 0.16)
      gain.gain.setValueAtTime(0.0001, audio.currentTime)
      gain.gain.exponentialRampToValueAtTime(Math.min(1, volume) * 0.12, audio.currentTime + 0.02)
      gain.gain.exponentialRampToValueAtTime(0.0001, audio.currentTime + 0.18)
      oscillator.connect(gain); gain.connect(audio.destination)
      oscillator.onended = () => { oscillator.disconnect(); gain.disconnect() }
      oscillator.start(); oscillator.stop(audio.currentTime + 0.2)
    } catch { /* Notifications still work without sound. */ }
  }, [enabled, volume])
}
