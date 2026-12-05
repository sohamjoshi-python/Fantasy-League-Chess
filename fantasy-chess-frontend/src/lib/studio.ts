import { chessTitleForHandle } from './chessTitle'
import { CHESS_PLAYER_COLUMNS, supabase } from './supabase'
import type { ChessPlayer } from '../types'
import hikaruFace from '../assets/studio/hikaru.png'
import firouzjaFace from '../assets/studio/firouzja2003.jpg'
import magnusFace from '../assets/studio/magnuscarlsen.jpg'
import hansFace from '../assets/studio/hansontwitch.jpg' // Wikimedia: Hans Niemann in 2024 (cropped).jpg, CC BY-SA
import jefferyFace from '../assets/studio/jefferyx.jpeg'
import gothamFace from '../assets/studio/gothamchess.png'
import rosenFace from '../assets/studio/imrosen.jpg'
import nicholasFace from '../assets/studio/nicholas_ilic.jpeg'
import annaFace from '../assets/studio/annacramling.jpg'
import leylaFace from '../assets/studio/chessgirl_leyla.jpg'

export const STUDIO_HOST_USERNAME = 'sacrificethequeen3'
export const STUDIO_STARTING_BUDGET = 10
export const STUDIO_BID_SECONDS = 30
export const STUDIO_AWARD_SECONDS = 4
export const STUDIO_LINEUP_SIZE = 5
export const STUDIO_CODE_PATTERN = /^[A-Z0-9]{8}$/

const DISPLAY_NAMES: Record<string, string> = {
  hikaru: 'Hikaru Nakamura',
  firouzja2003: 'Alireza Firouzja',
  magnuscarlsen: 'Magnus Carlsen',
  hansontwitch: 'Hans Niemann',
  jefferyx: 'Jeffery Xiong',
  gothamchess: 'Levy Rozman',
  imrosen: 'Eric Rosen',
  nicholas_ilic: 'Nicholas Ilic',
  annacramling: 'Anna Cramling',
  chessgirl_leyla: 'Leyla Mirzaliyeva',
}

const AVATAR_URLS: Record<string, string> = {
  hikaru: hikaruFace,
  firouzja2003: firouzjaFace,
  magnuscarlsen: magnusFace,
  hansontwitch: hansFace,
  jefferyx: jefferyFace,
  gothamchess: gothamFace,
  imrosen: rosenFace,
  nicholas_ilic: nicholasFace,
  annacramling: annaFace,
  chessgirl_leyla: leylaFace,
}

export type StudioPhase = 'lobby' | 'bidding' | 'revealed' | 'awarding' | 'done'

export type StudioPlayerScore = {
  id: string
  name: string
  points: number
}

export type StudioWeekScore = {
  date: string
  host: number
  guest: number
  host_players: StudioPlayerScore[]
  guest_players: StudioPlayerScore[]
}

export type StudioScores = {
  weeks: StudioWeekScore[]
  host_total: number
  guest_total: number
}

export type StudioGame = {
  id: string
  code: string
  phase: StudioPhase
  phase_ends_at: string | null
  round_index: number
  round_total: number
  host_id: string
  guest_id: string | null
  is_host: boolean
  host_username: string | null
  guest_username: string | null
  host_budget: number
  guest_budget: number
  host_player_ids: string[]
  guest_player_ids: string[]
  player_order: string[]
  current_player_id: string | null
  host_has_bid: boolean
  guest_has_bid: boolean
  my_bid: number | null
  reveal_host_bid: number | null
  reveal_guest_bid: number | null
  reveal_winner_id: string | null
  scores: StudioScores | null
  created_at: string
}

export function isStudioHostUsername(username: string | null | undefined) {
  return (username || '').trim().toLowerCase() === STUDIO_HOST_USERNAME
}

export function isStudioCode(value: string) {
  return STUDIO_CODE_PATTERN.test(value.trim().toUpperCase())
}

export function studioMatchPath(code: string) {
  return `/studio/${code.trim().toUpperCase()}`
}

export function studioMatchUrl(code: string) {
  if (typeof window === 'undefined') return studioMatchPath(code)
  return `${window.location.origin}${studioMatchPath(code)}`
}

export function studioDisplayName(handle: string | null | undefined) {
  if (!handle) return 'Unknown'
  return DISPLAY_NAMES[handle.toLowerCase()] || handle
}

export function studioPlayerTitle(handle: string | null | undefined, fallback?: string | null) {
  return chessTitleForHandle(handle, fallback)
}

function applyStudioPlayerFacts(player: ChessPlayer): ChessPlayer {
  return {
    ...player,
    title: studioPlayerTitle(player.name, player.title) || undefined,
    username: player.username || player.name,
  }
}

function guestStorageKey(code: string) {
  return `flc:studio-guest:${code.trim().toUpperCase()}`
}

let lastGuestToken: string | null = null

export function readStudioGuestToken(code: string) {
  try {
    return sessionStorage.getItem(guestStorageKey(code)) || lastGuestToken
  } catch {
    return lastGuestToken
  }
}

export function writeStudioGuestToken(code: string, token: string) {
  lastGuestToken = token
  try {
    sessionStorage.setItem(guestStorageKey(code), token)
  } catch {
    // Private mode can block sessionStorage; the in-memory token still works
    // for this tab until refresh.
  }
}

function guestRpcArgs(code?: string | null) {
  const token = code ? readStudioGuestToken(code) : lastGuestToken
  return { p_guest_token: token || null }
}

export function studioAvatarUrl(handle: string | null | undefined) {
  if (!handle) return null
  return AVATAR_URLS[handle.toLowerCase()] || null
}

export function studioInitials(handle: string | null | undefined) {
  const display = studioDisplayName(handle)
  const parts = display.split(/\s+/).filter(Boolean)
  if (parts.length >= 2) {
    return `${parts[0]![0] || ''}${parts[parts.length - 1]![0] || ''}`.toUpperCase()
  }
  return display.slice(0, 2).toUpperCase()
}

export function formatStudioMoney(amount: number) {
  const abs = Math.abs(amount)
  return amount < 0 ? `−$${abs}` : `$${abs}`
}

function asIdList(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return value.map((id) => String(id)).filter(Boolean)
}

function asGame(data: unknown): StudioGame {
  const row = (data || {}) as Record<string, unknown>
  return {
    id: String(row.id || ''),
    code: String(row.code || ''),
    phase: (row.phase as StudioPhase) || 'lobby',
    phase_ends_at: (row.phase_ends_at as string | null) ?? null,
    round_index: Number(row.round_index) || 0,
    round_total: Number(row.round_total) || 10,
    host_id: String(row.host_id || ''),
    guest_id: row.guest_id ? String(row.guest_id) : null,
    is_host: Boolean(row.is_host),
    host_username: (row.host_username as string | null) ?? null,
    guest_username: (row.guest_username as string | null) ?? null,
    host_budget: Number(row.host_budget),
    guest_budget: Number(row.guest_budget),
    host_player_ids: asIdList(row.host_player_ids).slice(0, STUDIO_LINEUP_SIZE),
    guest_player_ids: asIdList(row.guest_player_ids).slice(0, STUDIO_LINEUP_SIZE),
    player_order: asIdList(row.player_order),
    current_player_id: row.current_player_id ? String(row.current_player_id) : null,
    host_has_bid: Boolean(row.host_has_bid),
    guest_has_bid: Boolean(row.guest_has_bid),
    my_bid: row.my_bid == null ? null : Number(row.my_bid),
    reveal_host_bid: row.reveal_host_bid == null ? null : Number(row.reveal_host_bid),
    reveal_guest_bid: row.reveal_guest_bid == null ? null : Number(row.reveal_guest_bid),
    reveal_winner_id: row.reveal_winner_id ? String(row.reveal_winner_id) : null,
    scores: (row.scores as StudioScores | null) ?? null,
    created_at: String(row.created_at || ''),
  }
}

async function rpcGame(fn: string, args: Record<string, unknown> = {}) {
  const { data, error } = await supabase.rpc(fn, args)
  if (error) throw error
  return asGame(data)
}

export async function studioListGames() {
  const { data, error } = await supabase.rpc('studio_list_games')
  if (error) throw error
  return (Array.isArray(data) ? data : []).map(asGame)
}

export function studioCreateGame() {
  return rpcGame('studio_create_game')
}

export async function studioJoinGame(code: string) {
  const normalized = code.trim().toUpperCase()
  const { data, error } = await supabase.rpc('studio_join_game', {
    p_code: normalized,
    ...guestRpcArgs(normalized),
  })
  if (error) throw error
  const row = (data || {}) as Record<string, unknown>
  if (typeof row.guest_token === 'string' && row.guest_token) {
    writeStudioGuestToken(normalized, row.guest_token)
  }
  return asGame(data)
}

export function studioStartGame(gameId: string) {
  return rpcGame('studio_start_game', { p_game_id: gameId })
}

export function studioStartNextRound(gameId: string) {
  return rpcGame('studio_start_next_round', { p_game_id: gameId })
}

export function studioPlaceBid(gameId: string, amount: number, code?: string) {
  return rpcGame('studio_place_bid', {
    p_game_id: gameId,
    p_amount: amount,
    ...guestRpcArgs(code),
  })
}

export function studioTick(gameId: string, code?: string) {
  return rpcGame('studio_tick', { p_game_id: gameId, ...guestRpcArgs(code) })
}

export async function studioCancelLobby(gameId: string) {
  const { error } = await supabase.rpc('studio_cancel_lobby', { p_game_id: gameId })
  if (error) throw error
}

export async function fetchStudioPlayers(ids: string[]) {
  const unique = [...new Set(ids.filter(Boolean))]
  if (unique.length === 0) return [] as ChessPlayer[]
  const { data, error } = await supabase
    .from('chess_players')
    .select(CHESS_PLAYER_COLUMNS)
    .in('id', unique)
  if (error) throw error
  return ((data || []) as ChessPlayer[]).map(applyStudioPlayerFacts)
}

export function remainingMs(endsAt: string | null, now = Date.now()) {
  if (!endsAt) return 0
  const ends = Date.parse(endsAt)
  if (Number.isNaN(ends)) return 0
  return Math.max(0, ends - now)
}

export function installStudioNoIndex() {
  if (typeof document === 'undefined') return () => {}
  document.title = 'Blind Auction'
  const existing = document.querySelector('meta[name="robots"]')
  const robots = existing || document.createElement('meta')
  robots.setAttribute('name', 'robots')
  robots.setAttribute('content', 'noindex,nofollow')
  if (!existing) document.head.append(robots)
  return () => {
    robots.remove()
  }
}

export async function copyStudioText(text: string) {
  try {
    await navigator.clipboard.writeText(text)
  } catch {
    const previous = document.activeElement as HTMLElement | null
    const field = Object.assign(document.createElement('textarea'), { value: text })
    field.setAttribute('readonly', '')
    field.style.cssText = 'position:fixed;inset-block-start:0;opacity:0'
    document.body.append(field)
    field.select()
    const ok = document.execCommand('copy')
    field.remove()
    previous?.focus({ preventScroll: true })
    if (!ok) throw new Error('Copy failed')
  }
}
