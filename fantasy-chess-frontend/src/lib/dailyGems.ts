import { supabase } from './supabase'
import { readView, writeProfile } from './viewCache'
import type { User } from '../types'

export type DailyGemStatus = {
  available: boolean
  amount: number
  /** The server's Pacific calendar day, YYYY-MM-DD. */
  date: string
  resets_at: string
}

export type DailyGemClaim = {
  claimed: boolean
  amount: number
  balance: number | null
}

/** Null when the status cannot be read, so the bonus stays hidden rather than guessing. */
export async function fetchDailyGemStatus(): Promise<DailyGemStatus | null> {
  const { data, error } = await supabase.rpc('get_daily_gem_status')
  if (error || !data) return null
  return data as DailyGemStatus
}

export async function claimDailyGems(userId: string): Promise<DailyGemClaim> {
  const { data, error } = await supabase.rpc('claim_daily_gems')
  if (error) throw error
  const claim = data as DailyGemClaim
  const cached = readView<User>(`${userId}:profile`)
  if (cached && typeof claim.balance === 'number') {
    writeProfile(userId, { ...cached, coins: claim.balance })
  }
  return claim
}

/** Adds the gems to the balance on screen before the server answers. Returns the new balance. */
export function addGemsOnScreen(userId: string, amount: number): number | null {
  const cached = readView<User>(`${userId}:profile`)
  if (!cached || typeof cached.coins !== 'number') return null
  const coins = cached.coins + amount
  writeProfile(userId, { ...cached, coins })
  return coins
}

/** Takes back gems that never arrived, unless a fresh balance has replaced them since. */
export function removeGemsOnScreen(userId: string, amount: number, shown: number | null) {
  const cached = readView<User>(`${userId}:profile`)
  if (cached && shown !== null && cached.coins === shown) {
    writeProfile(userId, { ...cached, coins: shown - amount })
  }
}

const dismissedKey = (userId: string) => `flc-daily-gems-dismissed:${userId}`

export function readDismissedDate(userId: string): string | null {
  try {
    return localStorage.getItem(dismissedKey(userId))
  } catch {
    return null
  }
}

export function writeDismissedDate(userId: string, date: string) {
  try {
    localStorage.setItem(dismissedKey(userId), date)
  } catch {
    // Storage can be blocked. The popup then returns on the next visit.
  }
}
