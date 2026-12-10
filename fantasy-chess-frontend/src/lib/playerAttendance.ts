import { supabase } from './supabase'

export type SessionAttendance = {
  early: number
  late: number
  earlyOutOf: number
  lateOutOf: number
}

/** How many of the last eight early events, and the last eight late events, each player entered. */
export async function fetchPlayerAttendance(playerIds: string[]): Promise<Record<string, SessionAttendance>> {
  const ids = [...new Set(playerIds.filter(Boolean))]
  const result: Record<string, SessionAttendance> = {}
  if (ids.length === 0) return result

  const { data: events, error } = await supabase
    .from('titled_tuesday_events')
    .select('slug, session, event_date')
    .in('session', ['early', 'late'])
    .order('event_date', { ascending: false })
    .limit(40)
  if (error || !events) return result

  const earlySlugs: string[] = []
  const lateSlugs: string[] = []
  for (const event of events) {
    if (event.session === 'early' && earlySlugs.length < 8) earlySlugs.push(event.slug)
    if (event.session === 'late' && lateSlugs.length < 8) lateSlugs.push(event.slug)
  }
  const slugs = [...earlySlugs, ...lateSlugs]
  if (slugs.length === 0) return result

  const { data: rows, error: resultsError } = await supabase
    .from('titled_tuesday_results')
    .select('player_id, event_slug')
    .in('player_id', ids)
    .in('event_slug', slugs)
  if (resultsError || !rows) return result

  const played = new Set(rows.map((row) => `${row.player_id}:${row.event_slug}`))
  const earlySet = new Set(earlySlugs)
  const lateSet = new Set(lateSlugs)
  for (const id of ids) {
    let early = 0
    let late = 0
    for (const slug of slugs) {
      if (!played.has(`${id}:${slug}`)) continue
      if (earlySet.has(slug)) early += 1
      if (lateSet.has(slug)) late += 1
    }
    result[id] = {
      early,
      late,
      earlyOutOf: earlySlugs.length,
      lateOutOf: lateSlugs.length,
    }
  }
  return result
}

export function attendanceText(row: SessionAttendance | undefined): string | null {
  if (!row || (row.earlyOutOf === 0 && row.lateOutOf === 0)) return null
  const parts: string[] = []
  if (row.earlyOutOf > 0) parts.push(`Early ${row.early} of ${row.earlyOutOf}`)
  if (row.lateOutOf > 0) parts.push(`Late ${row.late} of ${row.lateOutOf}`)
  return parts.join(' · ')
}
