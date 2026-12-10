import { ymdInTimeZone } from './calendarDate'
import { supabase } from './supabase'

export type HeadToHeadMatch = {
  id: string
  league_id: string
  week_date: string
  round_number: number
  home_id: string
  away_id: string | null
  home_points: number | null
  away_points: number | null
  median_points: number | null
  outcome: string | null
  winner_id: string | null
  coins_awarded: number | null
}

export type HeadToHeadDuel = {
  match_id: string
  slot: number
  home_player_id: string | null
  away_player_id: string | null
  home_name: string | null
  away_name: string | null
  home_points: number | null
  away_points: number | null
  result: 'home' | 'away' | 'draw'
}

const MATCH_COLUMNS = 'id, league_id, week_date, round_number, home_id, away_id, home_points, away_points, median_points, outcome, winner_id, coins_awarded'
const DUEL_COLUMNS = 'match_id, slot, home_player_id, away_player_id, home_name, away_name, home_points, away_points, result'

const avatarCache = new Map<string, string | null>()

function asNumber(value: number | string | null): number | null {
  if (value == null || value === '') return null
  const n = Number(value)
  return Number.isFinite(n) ? n : null
}

function normalize(row: HeadToHeadMatch): HeadToHeadMatch {
  return {
    ...row,
    week_date: String(row.week_date).slice(0, 10),
    home_points: asNumber(row.home_points),
    away_points: asNumber(row.away_points),
    median_points: asNumber(row.median_points),
    coins_awarded: asNumber(row.coins_awarded),
  }
}

export async function fetchHeadToHeadMatches(leagueId: string): Promise<HeadToHeadMatch[]> {
  const { data, error } = await supabase
    .from('head_to_head_matches')
    .select(MATCH_COLUMNS)
    .eq('league_id', leagueId)
    .order('week_date', { ascending: true })
    .order('round_number', { ascending: true })
  if (error || !data) return []
  return (data as HeadToHeadMatch[]).map(normalize)
}

function normalizeDuel(row: HeadToHeadDuel): HeadToHeadDuel {
  const result = row.result === 'home' || row.result === 'away' || row.result === 'draw' ? row.result : 'draw'
  return {
    ...row,
    slot: Number(row.slot),
    home_points: asNumber(row.home_points),
    away_points: asNumber(row.away_points),
    result,
  }
}

export async function fetchHeadToHeadDuels(leagueId: string): Promise<HeadToHeadDuel[]> {
  const { data, error } = await supabase
    .from('head_to_head_duels')
    .select(DUEL_COLUMNS)
    .eq('league_id', leagueId)
    .order('slot', { ascending: true })
  if (error || !data) return []
  return (data as HeadToHeadDuel[]).map(normalizeDuel)
}

export function duelsFor(duels: HeadToHeadDuel[], matchId: string): HeadToHeadDuel[] {
  return duels.filter((duel) => duel.match_id === matchId).sort((a, b) => a.slot - b.slot)
}

export function battleRecord(duels: HeadToHeadDuel[]): { home: number, away: number } {
  let home = 0
  let away = 0
  for (const duel of duels) {
    if (duel.result === 'home') home += 1
    else if (duel.result === 'away') away += 1
  }
  return { home, away }
}

/** Battle wins from the viewer's side. A bye manager is always home. */
export function yourBattles(match: HeadToHeadMatch, duels: HeadToHeadDuel[], userId: string): { you: number, opponent: number } {
  const { home, away } = battleRecord(duels)
  if (match.away_id == null || match.home_id === userId) return { you: home, opponent: away }
  return { you: away, opponent: home }
}

export function seenBattlesKey(matchId: string): string {
  return `flc:h2h-seen:${matchId}`
}

export function hasSeenBattles(matchId: string): boolean {
  try {
    return localStorage.getItem(seenBattlesKey(matchId)) === '1'
  } catch {
    return true
  }
}

export function markBattlesSeen(matchId: string): void {
  try {
    localStorage.setItem(seenBattlesKey(matchId), '1')
  } catch {
    /* private mode */
  }
}

/** Chess.com profile picture. A miss stays a miss for this page load; a network failure can be tried again. */
export async function chessComAvatar(username: string): Promise<string | null> {
  const key = username.trim().toLowerCase()
  if (!key || key === 'the middle') return null
  if (avatarCache.has(key)) return avatarCache.get(key) ?? null
  try {
    const response = await fetch(`https://api.chess.com/pub/player/${encodeURIComponent(username.trim())}`, {
      headers: { Accept: 'application/json' },
    })
    if (response.status === 404) {
      avatarCache.set(key, null)
      return null
    }
    if (!response.ok) return null
    const body = await response.json() as { avatar?: unknown }
    const avatar = typeof body.avatar === 'string' ? body.avatar : null
    avatarCache.set(key, avatar)
    return avatar
  } catch {
    return null
  }
}

export type HeadToHeadCardData = {
  matches: HeadToHeadMatch[]
  duels: HeadToHeadDuel[]
  names: Map<string, string>
}

/** Matches, battles, and manager names. Finished before the league page leaves the loading screen. */
export async function loadHeadToHeadCard(leagueId: string): Promise<HeadToHeadCardData> {
  const { error } = await supabase.rpc('ensure_head_to_head_card', { p_league_id: leagueId })
  if (error) {
    console.error('Could not publish the head-to-head card:', error)
  }
  const [matches, duels] = await Promise.all([
    fetchHeadToHeadMatches(leagueId),
    fetchHeadToHeadDuels(leagueId),
  ])
  const ids = matches.flatMap((match) => match.away_id ? [match.home_id, match.away_id] : [match.home_id])
  const names = await fetchManagerNames(ids)
  for (const duel of duels) {
    if (duel.home_name) void chessComAvatar(duel.home_name)
    if (duel.away_name && duel.away_player_id) void chessComAvatar(duel.away_name)
  }
  return { matches, duels, names }
}

export async function fetchManagerNames(ids: string[]): Promise<Map<string, string>> {
  const names = new Map<string, string>()
  const unique = [...new Set(ids.filter(Boolean))]
  if (unique.length === 0) return names
  const [users, bots] = await Promise.all([
    supabase.from('users').select('id, username').in('id', unique),
    supabase.from('bots').select('id, name').in('id', unique),
  ])
  for (const user of users.data || []) {
    if (user.username) names.set(user.id, user.username)
  }
  for (const bot of bots.data || []) {
    if (bot.name) names.set(bot.id, bot.name)
  }
  for (const id of unique) {
    if (!names.has(id)) names.set(id, `Manager ${id.slice(0, 6)}`)
  }
  return names
}

/** Latest Tuesday on or before today in New York, or the next one if the card starts later. */
export function focusWeek(matches: HeadToHeadMatch[], today = ymdInTimeZone(new Date(), 'America/New_York')): string | null {
  const weeks = [...new Set(matches.map((match) => match.week_date))].sort()
  const played = weeks.filter((week) => week <= today)
  if (played.length > 0) return played[played.length - 1]
  return weeks[0] ?? null
}

export function yourMatch(matches: HeadToHeadMatch[], week: string | null, userId: string): HeadToHeadMatch | null {
  if (!week) return null
  return matches.find((match) => match.week_date === week && (match.home_id === userId || match.away_id === userId)) ?? null
}

export function pointsFor(match: HeadToHeadMatch, userId: string): { you: number | null, opponent: number | null } {
  if (match.home_points == null) return { you: null, opponent: null }
  if (match.away_id == null) return { you: match.home_points, opponent: null }
  if (match.home_id === userId) return { you: match.home_points, opponent: match.away_points }
  return { you: match.away_points, opponent: match.home_points }
}
