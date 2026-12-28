import { useEffect, useState } from 'react'
import { supabase } from './supabase'

let installed = false
let backgrounded = false
let resumeGeneration = 0
const listeners = new Set<() => void>()

/** True after the PWA is hidden, locked, or frozen, until it is shown again. */
export function isAppBackgrounded(): boolean {
  if (backgrounded) return true
  return typeof document !== 'undefined' && document.visibilityState === 'hidden'
}

export function useAppResumeGeneration(): number {
  const [generation, setGeneration] = useState(resumeGeneration)
  useEffect(() => {
    const sync = () => setGeneration(resumeGeneration)
    listeners.add(sync)
    return () => {
      listeners.delete(sync)
    }
  }, [])
  return generation
}

function notifyLifecycle() {
  resumeGeneration += 1
  listeners.forEach((listener) => listener())
}

function enterBackground() {
  if (backgrounded) return
  backgrounded = true
  // Drop the live socket and token refresh so a locked or backgrounded PWA
  // is not left with an open connection.
  try {
    supabase.realtime.disconnect()
  } catch {
    // The socket may already be closed.
  }
  void supabase.auth.stopAutoRefresh().catch(() => undefined)
  notifyLifecycle()
}

function enterForeground() {
  if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return
  if (!backgrounded) return
  backgrounded = false
  void supabase.auth.startAutoRefresh().catch(() => undefined)
  try {
    supabase.realtime.connect()
  } catch {
    // Channel subscriptions reconnect on the resume generation bump.
  }
  notifyLifecycle()
}

/** Pause live connections while the installed app is not on screen. */
export function installAppLifecycle() {
  if (installed || typeof window === 'undefined') return
  installed = true

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') enterBackground()
    else enterForeground()
  })
  window.addEventListener('pagehide', enterBackground)
  window.addEventListener('pageshow', enterForeground)
  document.addEventListener('freeze', enterBackground)
  document.addEventListener('resume', enterForeground)

  // Safari does not expose visibility-state performance entries, so the
  // current document state is the reliable check when this script starts.
  if (document.visibilityState === 'hidden') enterBackground()
}
