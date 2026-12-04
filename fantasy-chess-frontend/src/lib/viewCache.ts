import { fetchNotifications, getUnreadNotificationCount, LEAGUE_LIST_COLUMNS, supabase } from './supabase'
import type { Notification, User } from '../types'

const memory = new Map<string, unknown>()

export function readView<T>(key: string): T | null {
  if (memory.has(key)) return memory.get(key) as T
  try {
    const raw = localStorage.getItem(`flc:${key}`)
    if (!raw) return null
    const value = JSON.parse(raw) as T
    memory.set(key, value)
    return value
  } catch {
    return null
  }
}

export function writeView<T>(key: string, value: T, options?: { persist?: boolean }) {
  memory.set(key, value)
  if (options?.persist === false) return
  try {
    localStorage.setItem(`flc:${key}`, JSON.stringify(value))
  } catch {
    // Storage can be full or blocked. The in-memory copy still helps this visit.
  }
}

export function forgetView(key: string) {
  memory.delete(key)
  try {
    localStorage.removeItem(`flc:${key}`)
  } catch {
    // Ignore storage access errors.
  }
}

export function forgetViewsWithPrefix(prefix: string) {
  for (const key of [...memory.keys()]) {
    if (key.startsWith(prefix)) memory.delete(key)
  }
  try {
    const storagePrefix = `flc:${prefix}`
    const keys: string[] = []
    for (let i = 0; i < localStorage.length; i++) {
      const storageKey = localStorage.key(i)
      if (storageKey?.startsWith(storagePrefix)) keys.push(storageKey)
    }
    keys.forEach((storageKey) => localStorage.removeItem(storageKey))
  } catch {
    // Ignore storage access errors.
  }
}

export function clearUserViews(userId: string) {
  const prefix = `${userId}:`
  for (const key of memory.keys()) {
    if (key.startsWith(prefix)) memory.delete(key)
  }
  try {
    const storagePrefix = `flc:${prefix}`
    const keys: string[] = []
    for (let i = 0; i < localStorage.length; i++) {
      const storageKey = localStorage.key(i)
      if (storageKey?.startsWith(storagePrefix)) keys.push(storageKey)
    }
    keys.forEach((storageKey) => localStorage.removeItem(storageKey))
  } catch {
    // Ignore storage access errors.
  }
}

export function writeProfile(userId: string, profile: User) {
  writeView(`${userId}:profile`, profile)
  window.dispatchEvent(new Event('flc-profile'))
}

const profileFlights = new Map<string, Promise<User | null>>()

export function prefetchUser(userId: string, force = false): Promise<User | null> {
  if (!force) {
    const existing = profileFlights.get(userId)
    if (existing) return existing
  }
  const flight = Promise.resolve(
    supabase
      .from('users')
      .select('id, username, coins, star_points, selected_avatar_url, created_at, sent_welcome_email')
      .eq('id', userId)
      .maybeSingle()
  ).then(({ data }) => {
    const profile = (data as User | null) ?? null
    if (profile) writeProfile(userId, profile)
    return profile
  })
  profileFlights.set(userId, flight)
  const forget = () => {
    window.setTimeout(() => {
      if (profileFlights.get(userId) === flight) profileFlights.delete(userId)
    }, 3000)
  }
  flight.then(forget, forget)
  return flight
}

const leagueFlights = new Map<string, Promise<any[]>>()

export function startLeaguesQuery(userId: string): Promise<any[]> {
  const existing = leagueFlights.get(userId)
  if (existing) return existing
  const flight = Promise.resolve(
    supabase
      .from('leagues')
      .select(LEAGUE_LIST_COLUMNS)
      .contains('member_ids', [userId])
      .order('start_date', { ascending: true })
  ).then(({ data, error }) => {
    if (error) throw error
    return data || []
  })
  leagueFlights.set(userId, flight)
  flight.then(
    () => window.setTimeout(() => {
      if (leagueFlights.get(userId) === flight) leagueFlights.delete(userId)
    }, 4000),
    () => {
      if (leagueFlights.get(userId) === flight) leagueFlights.delete(userId)
    },
  )
  return flight
}

export function inboxCacheKey(userId: string) {
  return `${userId}:inbox`
}

export type InboxCache = {
  notifications: Notification[]
  unreadCount: number
}

export function writeInbox(userId: string, cache: InboxCache) {
  writeView(inboxCacheKey(userId), cache)
  window.dispatchEvent(new Event('flc-inbox'))
}

const inboxFlights = new Map<string, Promise<InboxCache | null>>()

export function prefetchInbox(userId: string, force = false): Promise<InboxCache | null> {
  if (!force) {
    const existing = inboxFlights.get(userId)
    if (existing) return existing
  }
  const flight = Promise.all([
    fetchNotifications(userId),
    getUnreadNotificationCount(userId),
  ]).then(([list, badge]) => {
    if (!list.success || !list.notifications) {
      return readView<InboxCache>(inboxCacheKey(userId))
    }
    const cache: InboxCache = {
      notifications: list.notifications as Notification[],
      unreadCount: badge.success && badge.count !== undefined
        ? badge.count
        : list.notifications.filter((note: { is_read?: boolean }) => !note.is_read).length,
    }
    writeInbox(userId, cache)
    return cache
  }).catch(() => readView<InboxCache>(inboxCacheKey(userId)))
  inboxFlights.set(userId, flight)
  const forget = () => {
    window.setTimeout(() => {
      if (inboxFlights.get(userId) === flight) inboxFlights.delete(userId)
    }, 3000)
  }
  flight.then(forget, forget)
  return flight
}

function scheduleBackground(task: () => void) {
  const schedulerApi = (window as Window & {
    scheduler?: { postTask?: (fn: () => void, opts?: { priority?: string }) => unknown }
  }).scheduler
  if (typeof schedulerApi?.postTask === 'function') {
    schedulerApi.postTask(task, { priority: 'background' })
    return
  }
  window.setTimeout(task, 0)
}

export function warmAccount(userId: string) {
  void prefetchUser(userId)
  void startLeaguesQuery(userId).catch(() => undefined)
  scheduleBackground(() => {
    void prefetchInbox(userId).catch(() => undefined)
  })
}
