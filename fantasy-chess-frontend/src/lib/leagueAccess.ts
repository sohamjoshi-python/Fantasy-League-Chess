import { supabase } from './supabase'

export const LEAGUE_NOT_FOUND = 'League not found'
export const NOT_A_MEMBER = 'You are not a member of this league.'

/** No such row, or an id that is not a valid league id. Anything else is a loading problem. */
export function isMissingRow(error: { code?: string } | null) {
  return error?.code === 'PGRST116' || error?.code === '22P02'
}

/** Why this league page would refuse to open, or null if it should open. */
export async function leagueBlockedReason(leagueId: string, userId: string): Promise<string | null> {
  const { data, error } = await supabase
    .from('leagues')
    .select('member_ids, creator_id')
    .eq('id', leagueId)
    .single()
  if (error) return isMissingRow(error) ? LEAGUE_NOT_FOUND : null
  return data.creator_id === userId || (data.member_ids || []).includes(userId) ? null : NOT_A_MEMBER
}
