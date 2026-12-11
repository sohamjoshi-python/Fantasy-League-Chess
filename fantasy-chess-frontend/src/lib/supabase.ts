import { createClient, SupabaseClient } from '@supabase/supabase-js'
import { authStorage, hydrateAuthStorage, sessionTokensFromStorage } from './authStorage'
import { consumeAuthRedirect } from './consumeAuthRedirect'
import { Bot, League } from '../types'
import {
  compareCalendarDates,
  getLeagueLineupWeekBounds,
  getLocalDateString,
  mondayYmdToTuesdayDot,
} from './calendarDate'
import { isPlayerAlreadyOwnedError } from './leagueStatus'

/** Latest saved lineup still on the current roster, for a week that has no row yet. */
export function carriedLineupPlayerIds(
  lineups: Array<{ week_start_date?: string | null; player_ids?: string[] | null }>,
  beforeWeek: string,
  teamPlayerIds: Set<string> | null,
): string[] {
  const earlier = lineups
    .filter((row) => row.week_start_date && compareCalendarDates(String(row.week_start_date), beforeWeek) < 0)
    .sort((a, b) => compareCalendarDates(String(b.week_start_date), String(a.week_start_date)))
  for (const row of earlier) {
    const ids = (row.player_ids || []).filter((id) => teamPlayerIds == null || teamPlayerIds.has(id))
    if (ids.length > 0) return ids
  }
  return []
}

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL as string | undefined
// VITE_SUPABASE_ANON_KEY is the legacy JWT key, kept only until the legacy keys
// are disabled in the Supabase dashboard.
const supabasePublishableKey = (import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY ||
  import.meta.env.VITE_SUPABASE_ANON_KEY) as string | undefined

export const isSupabaseConfigured = Boolean(supabaseUrl && supabasePublishableKey)

if (!isSupabaseConfigured) {
  console.error(
    'Missing VITE_SUPABASE_URL or VITE_SUPABASE_PUBLISHABLE_KEY. Copy fantasy-chess-frontend/.env.example to .env and fill in the values from Supabase Settings → API Keys, then restart npm run dev.'
  )
}

// Ensure a single Supabase client instance in the browser to avoid multiple auth subscriptions
declare global {
  interface Window {
    __supabaseClient?: SupabaseClient
    __supabaseAuthReady?: Promise<void>
  }
}

export const CHESS_PLAYER_COLUMNS =
  'id, name, elo, fide_id, country, accuracy, games, created_at, tt_career_events, tt_career_games, tt_career_wins, tt_career_draws, tt_career_losses, tt_best_finish, tt_event_wins'

export const LEAGUE_LIST_COLUMNS =
  'id, name, buy_in, start_date, end_date, member_ids, creator_id, is_public'

export const TEAM_COLUMNS = 'id, user_id, bot_id, league_id, player_ids, created_at'
export const LINEUP_COLUMNS = 'id, user_id, bot_id, league_id, week_start_date, player_ids, total_points, created_at'
export const GAME_RESULT_COLUMNS = 'date, white, black, result, early_late, white_points, black_points'

type TuesdayGame = {
  date?: string
  white: string
  black: string
  result?: string | null
  early_late?: string | null
  white_points?: number | null
  black_points?: number | null
}

/** True if that Titled Tuesday already has at least one imported game. Avoids COUNT(*) on games. */
export async function tuesdayGamesImported(weekStartMonday: string): Promise<boolean> {
  const { count, error } = await supabase
    .from('games')
    .select('id', { count: 'exact', head: true })
    .eq('date', mondayYmdToTuesdayDot(weekStartMonday))

  if (error) {
    console.error('Error checking imported games:', error)
    return false
  }
  return (count ?? 0) > 0
}

export async function fetchTuesdayGamesForPlayers(tuesdayDot: string, playerNames: string[]): Promise<TuesdayGame[]> {
  const names = [...new Set(playerNames.filter(Boolean))]
  if (names.length === 0) return []

  const [{ data: whiteGames, error: whiteError }, { data: blackGames, error: blackError }] = await Promise.all([
    supabase.from('games').select(GAME_RESULT_COLUMNS).eq('date', tuesdayDot).in('white', names),
    supabase.from('games').select(GAME_RESULT_COLUMNS).eq('date', tuesdayDot).in('black', names),
  ])

  if (whiteError || blackError) {
    console.error('Error fetching Tuesday games:', whiteError || blackError)
    return []
  }
  return [...(whiteGames || []), ...(blackGames || [])] as TuesdayGame[]
}

export const supabase: SupabaseClient = ((): SupabaseClient => {
  const url = supabaseUrl || 'https://unavailable.supabase.co'
  const publishableKey = supabasePublishableKey || 'missing-publishable-key'
  if (typeof window === 'undefined') {
    return createClient(url, publishableKey)
  }
  if (!window.__supabaseClient) {
    window.__supabaseClient = createClient(url, publishableKey, {
      auth: {
        detectSessionInUrl: true,
        flowType: 'pkce',
        persistSession: true,
        autoRefreshToken: true,
        storage: authStorage,
      },
    })
    window.__supabaseAuthReady = hydrateAuthStorage()
      .then(() => consumeAuthRedirect(window.__supabaseClient!))
      .then(async () => {
        const client = window.__supabaseClient!
        let { data: { session } } = await client.auth.getSession()
        if (!session) {
          const tokens = sessionTokensFromStorage()
          if (tokens) {
            await client.auth.setSession(tokens)
            ;({ data: { session } } = await client.auth.getSession())
          }
        }
        return session
      })
      .finally(() => {
        // Recovery and confirmation links put tokens in the URL hash. GoTrue only
        // reads that URL after it acquires a lock, so stripping the hash here
        // makes a brand-new reset link look expired. Clear the tokens after the
        // session has been read. Leave error fragments for the page to display.
        const hash = window.location.hash
        if (hash.includes('access_token') || hash.includes('refresh_token')) {
          const current = new URL(window.location.href)
          current.hash = ''
          window.history.replaceState(window.history.state, '', current.pathname + current.search)
        }
      })
      .then(() => undefined)
  }
  return window.__supabaseClient
})()

export const supabaseAuthReady: Promise<void> =
  typeof window === 'undefined'
    ? Promise.resolve()
    : window.__supabaseAuthReady ?? Promise.resolve()

/**
 * Call the process_weekly_results_enhanced RPC to calculate and update all lineup points for a given week.
 * @param weekDate string (YYYY-MM-DD)
 * @returns {Promise<{ success: boolean, error?: any }>}
 */
export async function processWeeklyResultsEnhanced(weekDate: string) {
  const { data, error } = await supabase.rpc('process_weekly_results_enhanced', {
    week_date: weekDate
  });
  if (error) {
    return { success: false, error };
  }
  return { success: true, data };
}

/**
 * Titled Tuesday dates (YYYY.MM.DD) for weeks the user has scored lineups in,
 * scoped to the league's start/end season window.
 */
export async function fetchUserLeagueDisplayWeeks(
  userId: string,
  league: Pick<League, 'id' | 'start_date' | 'end_date'>
): Promise<string[]> {
  return fetchLineupParticipantDisplayWeeks({ userId }, league)
}

export async function fetchLineupParticipantDisplayWeeks(
  participant: { userId?: string; botId?: string },
  league: Pick<League, 'id' | 'start_date' | 'end_date'>
): Promise<string[]> {
  const { minMonday, maxMonday } = getLeagueLineupWeekBounds(
    league.start_date,
    league.end_date
  )
  if (compareCalendarDates(minMonday, maxMonday) > 0) {
    return []
  }

  let query = supabase
    .from('lineups')
    .select('week_start_date, total_points, player_ids')
    .eq('league_id', league.id)
    .gte('week_start_date', minMonday)
    .lte('week_start_date', maxMonday)
    .order('week_start_date', { ascending: true })

  if (participant.botId) {
    query = query.eq('bot_id', participant.botId)
  } else if (participant.userId) {
    query = query.eq('user_id', participant.userId)
  } else {
    return []
  }

  const { data, error } = await query

  if (error || !data) {
    return []
  }

  const today = getLocalDateString()
  const scoredRows = data.filter((row) => {
    if (Number(row.total_points) !== 0) return true
    const hasPlayers = (row.player_ids || []).length > 0
    const tuesday = mondayYmdToTuesdayDot(String(row.week_start_date)).replace(/\./g, '-')
    return hasPlayers && compareCalendarDates(tuesday, today) <= 0
  })

  const uniqueMondays = Array.from(
    new Set(scoredRows.map((row) => String(row.week_start_date)))
  )
  return uniqueMondays.map(mondayYmdToTuesdayDot)
}

/**
 * Fetch the official per-player breakdown for a lineup using the get_lineup_player_breakdown RPC.
 * @param userId string
 * @param leagueId string
 * @param weekDate string (YYYY-MM-DD)
 * @returns {Promise<Array<{ player_id: string, player_name: string, player_points: number }>>}
 */
export async function fetchLineupPlayerBreakdown(userId: string, leagueId: string, weekDate: string): Promise<Array<{ player_id: string, player_name: string, player_points: number, wins?: number, total_games?: number }>> {
  const { data, error } = await supabase.rpc('get_lineup_player_breakdown', {
    user_id_input: userId,
    league_id_input: leagueId,
    week_date_input: weekDate
  });
  if (error) {
    console.error('Error fetching player breakdown:', error);
    return [];
  }

  const formattedDate = weekDate.replace(/-/g, '.')
  const games = await fetchTuesdayGamesForPlayers(
    formattedDate,
    (data || []).map((player: { player_name: string }) => player.player_name),
  )

  return (data || []).map((player: { player_id: string, player_name: string, player_points: number }) => {
    const playerGames = games.filter((game) => game.white === player.player_name || game.black === player.player_name)
    let wins = 0
    playerGames.forEach((game) => {
      wins += tournamentPointsForGame(game, player.player_name)
    })
    return {
      ...player,
      wins: roundTournamentScore(wins),
      total_games: playerGames.length,
    }
  })
}

/**
 * Fetch the official per-player breakdown for a lineup split by rounds (early/late).
 * @param userId string
 * @param leagueId string
 * @param weekDate string (YYYY-MM-DD)
 * @returns {Promise<{ early: Array<PlayerBreakdown>, late: Array<PlayerBreakdown> }>}
 */
export async function fetchLineupPlayerBreakdownByRounds(userId: string, leagueId: string, weekDate: string): Promise<{ 
  early: Array<{ player_id: string, player_name: string, player_points: number, wins?: number, total_games?: number }>, 
  late: Array<{ player_id: string, player_name: string, player_points: number, wins?: number, total_games?: number }> 
}> {
  return fetchLineupParticipantBreakdownByRounds({ userId }, leagueId, weekDate)
}

export async function fetchLineupParticipantBreakdownByRounds(
  participant: { userId?: string; botId?: string },
  leagueId: string,
  weekDate: string
): Promise<{
  early: Array<{ player_id: string, player_name: string, player_points: number, wins?: number, total_games?: number }>,
  late: Array<{ player_id: string, player_name: string, player_points: number, wins?: number, total_games?: number }>
}> {
  try {
    // Convert date format from YYYY-MM-DD to YYYY.MM.DD for games table (games are stored by Tuesday date)
    const formattedDate = weekDate.replace(/-/g, '.');

    // Compute the Monday week_start_date used by lineups from the passed weekDate (which may be Tuesday)
    const [yStr, mStr, dStr] = weekDate.split('-');
    const baseDate = new Date(Date.UTC(Number(yStr), Number(mStr) - 1, Number(dStr)));
    const dow = baseDate.getUTCDay(); // 0 Sunday .. 6 Saturday
    
    // If it's Tuesday (2), go back 1 day to Monday. If it's any other day, find the previous Monday
    let daysToMonday: number;
    if (dow === 2) { // Tuesday
      daysToMonday = 1;
    } else {
      daysToMonday = dow === 0 ? 6 : dow - 1; // distance back to Monday for other days
    }
    
    const mondayUtc = new Date(baseDate);
    mondayUtc.setUTCDate(baseDate.getUTCDate() - daysToMonday);
    const mondayY = mondayUtc.getUTCFullYear();
    const mondayM = String(mondayUtc.getUTCMonth() + 1).padStart(2, '0');
    const mondayD = String(mondayUtc.getUTCDate()).padStart(2, '0');
    const lineupWeekStart = `${mondayY}-${mondayM}-${mondayD}`;
    
    // Removed debug log
    
    // Get participant's lineup for this week (using Monday week_start_date)
    let lineupQuery = supabase
      .from('lineups')
      .select('player_ids')
      .eq('league_id', leagueId)
      .eq('week_start_date', lineupWeekStart)

    if (participant.botId) {
      lineupQuery = lineupQuery.eq('bot_id', participant.botId)
    } else if (participant.userId) {
      lineupQuery = lineupQuery.eq('user_id', participant.userId)
    } else {
      return { early: [], late: [] };
    }

    const { data: lineup, error: lineupError } = await lineupQuery
      .maybeSingle();
    
    if (lineupError || !lineup || !lineup.player_ids || lineup.player_ids.length === 0) {
      return { early: [], late: [] };
    }
    
    // Get player details
    const { data: players, error: playersError } = await supabase
      .from('chess_players')
      .select('id, name')
      .in('id', lineup.player_ids);
    
    if (playersError || !players) {
      console.error('Error fetching players:', playersError);
      return { early: [], late: [] };
    }
    
    // Process each player
    const early: Array<{ player_id: string, player_name: string, player_points: number, wins?: number, total_games?: number }> = [];
    const late: Array<{ player_id: string, player_name: string, player_points: number, wins?: number, total_games?: number }> = [];
    const played: Array<{
      player: { id: string, name: string },
      earlyStats: { wins: number, total_games: number, points: number },
      lateStats: { wins: number, total_games: number, points: number },
    }> = [];
    
    const tuesdayGames = await fetchTuesdayGamesForPlayers(formattedDate, players.map((player) => player.name))

    for (const player of players) {
      const playerGames = tuesdayGames.filter((game) => game.white === player.name || game.black === player.name)
      const earlyGames = playerGames.filter(game => game.early_late === 'early');
      const lateGames = playerGames.filter(game => game.early_late === 'late');
      
      // Calculate stats for each round
      const earlyStats = calculateRoundStats(earlyGames, player.name);
      const lateStats = calculateRoundStats(lateGames, player.name);
      played.push({ player, earlyStats, lateStats });
    }

    const anyEarly = played.some((row) => row.earlyStats.total_games > 0);
    const anyLate = played.some((row) => row.lateStats.total_games > 0);

    for (const { player, earlyStats, lateStats } of played) {
      // A negative fantasy total still counts. Only skip a round the player missed
      // when nobody on the lineup played that round.
      if (earlyStats.total_games > 0 || earlyStats.points !== 0) {
        early.push(playedRow(player, earlyStats));
      } else if (anyEarly) {
        early.push(didNotPlayRow(player));
      }

      if (lateStats.total_games > 0 || lateStats.points !== 0) {
        late.push(playedRow(player, lateStats));
      } else if (anyLate) {
        late.push(didNotPlayRow(player));
      }
    }
    
    return { early, late };
  } catch (error) {
    console.error('Error in fetchLineupPlayerBreakdownByRounds:', error);
    return { early: [], late: [] };
  }
}

type RoundStats = { wins: number, total_games: number, points: number }
type BreakdownPlayer = { id: string, name: string }

/** Chess.com tournament points for one game: 1 for a win, 0.5 for a draw. */
function tournamentPointsForGame(game: { result?: string | null, white?: string | null, black?: string | null }, playerName: string): number {
  const result = game.result || ''
  const isWhite = game.white === playerName
  const isBlack = game.black === playerName
  if (result === '1/2-1/2' && (isWhite || isBlack)) return 0.5
  if (result === '1-0' && isWhite) return 1
  if (result === '0-1' && isBlack) return 1
  return 0
}

function roundTournamentScore(score: number): number {
  return Math.round(score * 10) / 10
}

function playedRow(player: BreakdownPlayer, stats: RoundStats) {
  return {
    player_id: player.id,
    player_name: player.name,
    player_points: stats.points,
    wins: stats.wins,
    total_games: stats.total_games,
  }
}

function didNotPlayRow(player: BreakdownPlayer) {
  return {
    player_id: player.id,
    player_name: player.name,
    player_points: 0,
  }
}

/**
 * Chess.com record plus fantasy points for one Titled Tuesday session.
 * Draws count as half a point, matching the published tournament score.
 */
function calculateRoundStats(games: any[], playerName: string): RoundStats {
  let wins = 0;
  let totalGames = 0;
  let points = 0;
  
  games.forEach(game => {
    if (game.white === playerName || game.black === playerName) {
      totalGames++;
      wins += tournamentPointsForGame(game, playerName);
      const fantasyPoints = game.white === playerName ? game.white_points : game.black_points;
      points += Number(fantasyPoints) || 0;
    }
  });

  return { wins: roundTournamentScore(wins), total_games: totalGames, points };
}

/** Record column: "8.5/11". Missing scores stay blank instead of the word null. */
export function formatTournamentRecord(score: number | null | undefined, games: number | null | undefined): string {
  if (score == null || games == null || Number.isNaN(Number(score)) || Number.isNaN(Number(games))) {
    return '-'
  }
  const rounded = roundTournamentScore(Number(score))
  const text = Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1)
  return `${text}/${games}`
}

/**
 * Create a bot for a league
 * @param leagueId string
 * @param botName string
 * @returns {Promise<{ success: boolean, bot?: Bot, error?: any }>}
 */
export async function createBot(leagueId: string, botName: string): Promise<{ success: boolean, bot?: Bot, error?: any }> {
  const { data, error } = await supabase
    .from('bots')
    .insert({
      league_id: leagueId,
      name: botName
    })
    .select()
    .single();
  
  if (error) {
    return { success: false, error };
  }
  
  // Create coin balance record for the bot
  const { error: coinError } = await supabase
    .from('league_coin_balances')
    .insert({
      bot_id: data.id, // Use bot's ID as bot_id
      league_id: leagueId,
      coin_balance: 100, // Start with 100 coins
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString()
    });
  
  if (coinError) {
    console.error('Failed to create bot coin balance:', coinError);
    // Continue anyway - the bot was created successfully
  }
  
  // Note: bot_id column doesn't exist in leagues table, so we skip updating it
  // The bot will be found by league_id in the frontend
  
  return { success: true, bot: data };
}

/**
 * Remove a bot from a league
 * @param botId string
 * @returns {Promise<{ success: boolean, error?: any }>}
 */
export async function removeBot(botId: string): Promise<{ success: boolean, error?: any }> {
  try {
    // First get the bot to find its league_id
    const { data: bot, error: botError } = await supabase
      .from('bots')
      .select('league_id')
      .eq('id', botId)
      .single();
    
    if (botError) {
      return { success: false, error: botError };
    }

    // Remove bot from bots table
    const { error } = await supabase
      .from('bots')
      .delete()
      .eq('id', botId);
    
    if (error) {
      return { success: false, error };
    }
    
    // Remove bot's coin balance record
    const { error: coinError } = await supabase
      .from('league_coin_balances')
      .delete()
      .eq('bot_id', botId)
      .eq('league_id', bot.league_id);
    
    if (coinError) {
      console.error('Failed to remove bot coin balance:', coinError);
      // Continue anyway - the bot was removed successfully
    }
    
    // Note: bot_id column doesn't exist in leagues table, so we skip clearing it
    // The bot will be found by league_id in the frontend
    
    return { success: true };
  } catch (error) {
    console.error('Error removing bot:', error);
    return { success: false, error };
  }
}

/**
 * Get the highest ELO player available for drafting
 * @param leagueId string
 * @returns {Promise<{ success: boolean, player?: any, error?: any }>}
 */
export async function getHighestEloAvailablePlayer(leagueId: string): Promise<{ success: boolean, player?: any, error?: any }> {
  try {
    // Get all drafted players in this league
    const { data: draftedPlayers, error: draftedError } = await supabase
      .from('teams')
      .select('player_ids')
      .eq('league_id', leagueId);
    
    if (draftedError) {
      return { success: false, error: draftedError };
    }
    
    // Flatten all drafted player IDs
    const draftedPlayerIds = draftedPlayers?.flatMap(team => team.player_ids || []) || [];
    
    // Get the highest ELO player not yet drafted
    let availablePlayer = null;
    let playerError = null;
    
    if (draftedPlayerIds.length === 0) {
      // If no players are drafted yet, get the highest ELO player
      const { data, error } = await supabase
        .from('chess_players')
        .select('id, name, elo')
        .order('elo', { ascending: false })
        .limit(1)
        .maybeSingle();
      availablePlayer = data;
      playerError = error;
    } else {
      const { data, error } = await supabase
        .from('chess_players')
        .select('id, name, elo')
        .not('id', 'in', `(${draftedPlayerIds.join(',')})`)
        .order('elo', { ascending: false })
        .limit(1)
        .maybeSingle();
      availablePlayer = data;
      playerError = error || (!data ? 'No available players' : null);
    }
    
    if (playerError) {
      return { success: false, error: playerError };
    }
    
    return { success: true, player: availablePlayer };
  } catch (error: any) {
    console.error('Error in getHighestEloAvailablePlayer:', error);
    return { success: false, error };
  }
}

/**
 * Auto-draft for a bot (selects highest ELO available player)
 * @param botId string
 * @param leagueId string
 * @returns {Promise<{ success: boolean, error?: any }>}
 */
// Track ongoing bot drafts to prevent multiple simultaneous calls
const ongoingBotDrafts = new Set<string>();

export async function autoDraftForBot(botId: string, leagueId: string): Promise<{ success: boolean, error?: any }> {
  const draftKey = `${botId}-${leagueId}`;
  
  // Prevent multiple simultaneous drafts for the same bot
  if (ongoingBotDrafts.has(draftKey)) {
    return { success: false, error: 'Draft already in progress' };
  }
  
  ongoingBotDrafts.add(draftKey);
  
  try {
    
    // --- Get league info for draft order and turn logic ---
    const { data: league, error: leagueError } = await supabase
      .from('leagues')
      .select('id, draft_order, current_draft_turn, draft_completed, member_ids, bot_id')
      .eq('id', leagueId)
      .single();
    if (leagueError || !league) {
      console.error('Failed to fetch league:', leagueError);
      return { success: false, error: leagueError || 'No league found' };
    }

    // Check if it's the bot's turn
    const currentDraftUserId = league.draft_order[league.current_draft_turn];
    if (currentDraftUserId !== botId) {
      return { success: false, error: 'Not bot\'s turn' };
    }

    // --- Get or create bot team ---
    let { data: team } = await supabase
      .from('teams')
      .select('id, player_ids')
      .eq('bot_id', botId)
      .eq('league_id', leagueId)
      .single();

    if (!team) {
      const { data: newTeam, error: createError } = await supabase
        .from('teams')
        .insert({ bot_id: botId, league_id: leagueId, player_ids: [] })
        .select('id, player_ids')
        .single();
      if (createError) {
        if (createError.code === '23505') {
          const { data: existingTeam, error: fetchError } = await supabase
            .from('teams')
            .select('id, player_ids')
            .eq('bot_id', botId)
            .eq('league_id', leagueId)
            .single();
          if (fetchError || !existingTeam) {
            return { success: false, error: fetchError || 'Failed to fetch existing team' };
          }
          team = existingTeam;
        } else {
          return { success: false, error: createError };
        }
      } else {
        team = newTeam;
      }
    }

    // --- Enforce max team size ---
    if ((team.player_ids?.length || 0) >= 10) {
      // Advance draft turn and check for completion
      const participantCount = Math.max(
        league.draft_order?.length ?? 0,
        league.member_ids?.length ?? 0
      );
      const newDraftTurn = league.current_draft_turn + 1;
      const isDraftComplete = participantCount > 0 && newDraftTurn >= participantCount * 10;
      const { error: leagueUpdateError } = await supabase
        .from('leagues')
        .update({
          current_draft_turn: newDraftTurn,
          draft_completed: isDraftComplete
        })
        .eq('id', leagueId);
      if (leagueUpdateError) {
        return { success: false, error: leagueUpdateError };
      }
      return { success: true };
    }

    // --- Add the highest-ELO available player; retry if another manager just claimed them ---
    let addedPlayer = false
    for (let attempt = 0; attempt < 8; attempt++) {
      const { success, player, error: playerError } = await getHighestEloAvailablePlayer(leagueId);
      if (!success || !player) {
        return { success: false, error: playerError };
      }

      const newPlayerIds = [...(team.player_ids || []), player.id];
      const { error: teamUpdateError } = await supabase
        .from('teams')
        .update({ player_ids: newPlayerIds })
        .eq('id', team.id);

      if (!teamUpdateError) {
        addedPlayer = true
        break
      }

      if (!isPlayerAlreadyOwnedError(teamUpdateError)) {
        return { success: false, error: teamUpdateError };
      }
    }

    if (!addedPlayer) {
      return { success: false, error: 'No available players could be claimed' };
    }

    // --- Advance draft turn and check for completion ---
    const participantCount = Math.max(
      league.draft_order?.length ?? 0,
      league.member_ids?.length ?? 0
    );
    const newDraftTurn = league.current_draft_turn + 1;
    const isDraftComplete = participantCount > 0 && newDraftTurn >= participantCount * 10;
    const { error: leagueUpdateError } = await supabase
      .from('leagues')
      .update({
        current_draft_turn: newDraftTurn,
        draft_completed: isDraftComplete
      })
      .eq('id', leagueId);
    if (leagueUpdateError) {
      return { success: false, error: leagueUpdateError };
    }

    return { success: true };
  } catch (error: any) {
    return { success: false, error };
  } finally {
    ongoingBotDrafts.delete(draftKey);
  }
}

/**
 * Auto-set lineup for a bot (selects 5 highest ELO players from their team)
 * @param botId string
 * @param leagueId string
 * @param weekStartDate string
 * @returns {Promise<{ success: boolean, error?: any }>}
 */
export async function autoSetLineupForBot(botId: string, leagueId: string, weekStartDate: string): Promise<{ success: boolean, error?: any }> {
  try {
    
    const { data: team, error: teamError } = await supabase
      .from('teams')
      .select('player_ids')
      .eq('bot_id', botId)
      .eq('league_id', leagueId)
      .single();
    
    if (teamError || !team.player_ids || team.player_ids.length < 5) {
      console.error('Team error:', teamError, 'player_ids:', team?.player_ids);
      return { success: false, error: teamError };
    }
    
    // Get all players in bot's team, sorted by ELO
    const { data: players, error: playersError } = await supabase
      .from('chess_players')
      .select('id, elo')
      .in('id', team.player_ids)
      .order('elo', { ascending: false });
    
    if (playersError) {
      console.error('Players error:', playersError);
      return { success: false, error: playersError };
    }
    
    // Select top 5 players by ELO
    const top5PlayerIds = players.slice(0, 5).map(p => p.id);
    
    // First try to get existing lineup
    let { data: existingLineup } = await supabase
      .from('lineups')
      .select('id')
      .eq('bot_id', botId)
      .eq('league_id', leagueId)
      .eq('week_start_date', weekStartDate)
      .single();
    
    if (existingLineup) {
      // Update existing lineup
      const { error: updateError } = await supabase
        .from('lineups')
        .update({
          player_ids: top5PlayerIds,
          total_points: 0
        })
        .eq('id', existingLineup.id);
      
      if (updateError) {
        console.error('Lineup update error:', updateError);
        return { success: false, error: updateError };
      }
    } else {
      // Create new lineup
      const { error: insertError } = await supabase
        .from('lineups')
        .insert({
          bot_id: botId,
          league_id: leagueId,
          week_start_date: weekStartDate,
          player_ids: top5PlayerIds,
          total_points: 0
        });
      
      if (insertError) {
        console.error('Lineup insert error:', insertError);
        return { success: false, error: insertError };
      }
    }
    
    return { success: true };
  } catch (error: any) {
    console.error('? Auto-set lineup error:', error);
    return { success: false, error };
  }
}

/**
 * Auto-marketplace for a bot using Edge Function (buys highest ELO available player)
 * @param botId string
 * @param leagueId string
 * @returns {Promise<{ success: boolean, error?: any }>}
 */
export async function autoMarketplaceForBot(botId: string, leagueId: string): Promise<{ success: boolean, error?: any, data?: any, debug?: any }> {
  try {
    console.log(`🤖 Calling Edge Function for bot ${botId} in league ${leagueId}`);
    
    // Call the Edge Function instead of local processing
    const response = await supabase.functions.invoke('process-bot-marketplace-turn', {
      body: { botId, leagueId }
    });
    
    if (response.error) {
      const is400Error = response.response && response.response.status === 400;
      
      if (is400Error) {
        console.log(`Bot ${botId} turn not ready yet`);
        return { success: false, error: 'Bot turn not ready yet' };
      }
      
      console.error('Edge Function error');
      return { success: false, error: 'Could not complete the bot turn' };
    }
    
    const { data } = response;
    
    if (data && data.success) {
      return { success: true, data };
    } else {
      console.error('Edge Function returned a non-success response');
      return { success: false, error: 'Could not complete the bot turn' };
    }
  } catch {
    console.error('Error calling Edge Function');
    return { success: false, error: 'Could not complete the bot turn' };
  }
}

async function currentUserId(): Promise<string | null> {
  const { data: { session } } = await supabase.auth.getSession();
  return session?.user?.id ?? null;
}

const tradeNotificationId = (id: string) => `trade:${id}`
const isTradeNotificationId = (id: string) => id.startsWith('trade:')
const INBOX_PAGE_SIZE = 50
const UNREAD_BADGE_CAP = 99
const INBOX_COLUMNS = 'id, user_id, league_id, title, message, type, is_read, created_at, data'

function oneRelated<T>(value: T | T[] | null | undefined): T | null {
  if (!value) return null
  return Array.isArray(value) ? value[0] ?? null : value
}

async function fetchTradeInbox(userId: string) {
  const nested = await supabase
    .from('trade_notifications')
    .select(`
      id, trade_id, created_at, seen,
      trades (
        id, league_id, price, seller_id, player_id, status,
        chess_players ( id, name )
      )
    `)
    .eq('user_id', userId)
    .order('created_at', { ascending: false })
    .limit(INBOX_PAGE_SIZE);

  const notes = nested.error
    ? (await supabase
        .from('trade_notifications')
        .select('id, trade_id, created_at, seen')
        .eq('user_id', userId)
        .order('created_at', { ascending: false })
        .limit(INBOX_PAGE_SIZE)).data
    : nested.data;

  if (!notes?.length) return [];

  type TradeEmbed = {
    id: string
    league_id: string
    price: number
    seller_id: string
    player_id: string
    status: string
    chess_players?: { id: string, name: string } | { id: string, name: string }[] | null
  }
  const tradeById = new Map<string, TradeEmbed>()
  for (const note of notes) {
    const embedded = oneRelated((note as { trades?: TradeEmbed | TradeEmbed[] | null }).trades)
    if (embedded) tradeById.set(embedded.id || note.trade_id, embedded)
  }
  if (tradeById.size === 0) {
    const tradeIds = notes.map((note) => note.trade_id).filter(Boolean)
    const { data: trades } = tradeIds.length
      ? await supabase.from('trades').select('id, league_id, price, seller_id, player_id, status').in('id', tradeIds)
      : { data: [] as TradeEmbed[] }
    const playerIds = [...new Set((trades || []).map((trade) => trade.player_id).filter(Boolean))]
    const { data: players } = playerIds.length
      ? await supabase.from('chess_players').select('id, name').in('id', playerIds)
      : { data: [] as { id: string, name: string }[] }
    const playerName = new Map((players || []).map((player) => [player.id, player.name]))
    for (const trade of trades || []) {
      tradeById.set(trade.id, {
        ...trade,
        chess_players: { id: trade.player_id, name: playerName.get(trade.player_id) || 'A player' },
      })
    }
  }
  const sellerIds = [...new Set([...tradeById.values()].map((trade) => trade.seller_id).filter(Boolean))]
  const { data: sellers } = sellerIds.length
    ? await supabase.from('users').select('id, username').in('id', sellerIds)
    : { data: [] as { id: string, username: string }[] }
  const sellerName = new Map((sellers || []).map((seller) => [seller.id, seller.username]));

  return notes.flatMap((note) => {
    const trade = tradeById.get(note.trade_id) || oneRelated((note as { trades?: TradeEmbed | TradeEmbed[] | null }).trades);
    const player = oneRelated(trade?.chess_players);
    const name = player?.name || 'A player';
    const seller = (trade && sellerName.get(trade.seller_id)) || 'A league member';
    const price = trade?.price ?? '';
    const sold = trade?.status === 'accepted';
    return [{
      id: tradeNotificationId(note.id),
      user_id: userId,
      league_id: trade?.league_id,
      title: sold ? `${name} was sold` : `${name} is up for trade`,
      message: sold
        ? `${name} is no longer available.`
        : `${seller} listed ${name}${price === '' ? '' : ` for ${price} coins`}.`,
      type: sold ? 'trade_completed' : 'trade_listed',
      is_read: Boolean(note.seen),
      created_at: note.created_at,
      data: { link: trade?.league_id ? `/league/${trade.league_id}` : null, tradeId: note.trade_id },
    }];
  });
}

// Notification functions
export async function fetchNotifications(userId?: string | null): Promise<{ success: boolean, notifications?: any[], error?: any }> {
  const id = userId || await currentUserId();
  if (!id) return { success: false, error: 'Not signed in' };

  const [{ data, error }, tradeNotes] = await Promise.all([
    supabase
      .from('notifications')
      .select(INBOX_COLUMNS)
      .eq('user_id', id)
      .order('created_at', { ascending: false })
      .limit(INBOX_PAGE_SIZE),
    fetchTradeInbox(id),
  ]);

  const siteNotes = error ? [] : (data || []);
  const listedTradeIds = new Set(
    siteNotes
      .filter((note) => note.type === 'trade_listed' && note.data?.tradeId)
      .map((note) => note.data.tradeId)
  );
  const notifications = [
    ...tradeNotes.filter((note) => !listedTradeIds.has(note.data?.tradeId)),
    ...siteNotes,
  ].sort(
    (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
  ).slice(0, INBOX_PAGE_SIZE);

  return { success: true, notifications };
}

export async function markNotificationAsRead(notificationId: string): Promise<{ success: boolean, error?: any }> {
  const userId = await currentUserId();
  if (!userId) return { success: false, error: 'Not signed in' };

  if (isTradeNotificationId(notificationId)) {
    const { error } = await supabase
      .from('trade_notifications')
      .update({ seen: true })
      .eq('id', notificationId.slice('trade:'.length))
      .eq('user_id', userId);
    if (error) return { success: false, error };
    return { success: true };
  }

  const { error } = await supabase
    .from('notifications')
    .update({ is_read: true })
    .eq('id', notificationId)
    .eq('user_id', userId);
  
  if (error) {
    return { success: false, error };
  }
  
  return { success: true };
}

export async function markAllNotificationsAsRead(): Promise<{ success: boolean, error?: any }> {
  const userId = await currentUserId();
  if (!userId) return { success: false, error: 'Not signed in' };

  const [{ error }, { error: tradeError }] = await Promise.all([
    supabase
      .from('notifications')
      .update({ is_read: true })
      .eq('is_read', false)
      .eq('user_id', userId),
    supabase
      .from('trade_notifications')
      .update({ seen: true })
      .eq('seen', false)
      .eq('user_id', userId),
  ]);
  
  if (error && tradeError) {
    return { success: false, error };
  }
  
  return { success: true };
}

export async function deleteNotification(notificationId: string): Promise<{ success: boolean, error?: any }> {
  const userId = await currentUserId();
  if (!userId) return { success: false, error: 'Not signed in' };

  if (isTradeNotificationId(notificationId)) {
    return markNotificationAsRead(notificationId);
  }

  const { error } = await supabase
    .from('notifications')
    .delete()
    .eq('id', notificationId)
    .eq('user_id', userId);
  
  if (error) {
    return { success: false, error };
  }
  
  return { success: true };
}

export async function getUnreadNotificationCount(userId?: string | null): Promise<{ success: boolean, count?: number, error?: any }> {
  const id = userId || await currentUserId();
  if (!id) return { success: true, count: 0 };

  const [{ data: site, error }, { data: trade, error: tradeError }] = await Promise.all([
    supabase
      .from('notifications')
      .select('id')
      .eq('is_read', false)
      .eq('user_id', id)
      .limit(UNREAD_BADGE_CAP),
    supabase
      .from('trade_notifications')
      .select('id')
      .eq('seen', false)
      .eq('user_id', id)
      .limit(UNREAD_BADGE_CAP),
  ]);

  if (error && tradeError) {
    return { success: false, error };
  }

  return { success: true, count: (site?.length || 0) + (trade?.length || 0) };
} 

// Trading System Functions

export async function createTrade(
  leagueId: string,
  sellerId: string,
  playerId: string,
  price: number
): Promise<{ success: boolean, tradeId?: string, error?: any }> {
  try {
    const { data, error } = await supabase.rpc('create_trade', {
      p_league_id: leagueId,
      p_seller_id: sellerId,
      p_player_id: playerId,
      p_price: price
    });

    if (error) throw error;

    await notifyLeagueMembersOfTrade({
      tradeId: data
    });

    return { success: true, tradeId: data };
  } catch (error) {
    console.error('Error creating trade:', error);
    return { success: false, error };
  }
}

async function notifyLeagueMembersOfTrade({ tradeId }: { tradeId: string }) {
  try {
    const { error } = await supabase.functions.invoke('notify-trade-created', {
      body: { tradeId }
    });

    if (error) {
      console.error('Trade notification email function failed:', error);
    }
  } catch (error) {
    console.error('Error sending trade notification emails:', error);
  }
}

export async function acceptTrade(
  tradeId: string,
  buyerId: string
): Promise<{ success: boolean, error?: any }> {
  try {
    const { data, error } = await supabase.rpc('accept_trade', {
      p_trade_id: tradeId,
      p_buyer_id: buyerId
    });

    if (error) throw error;

    if (data) {
      await notifyLeagueMembersOfAcceptedTrade({ tradeId });
    }

    return { success: data };
  } catch (error) {
    console.error('Error accepting trade:', error);
    return { success: false, error };
  }
}

async function notifyLeagueMembersOfAcceptedTrade({ tradeId }: { tradeId: string }) {
  try {
    const { error } = await supabase.functions.invoke('notify-trade-accepted', {
      body: { tradeId }
    });

    if (error) {
      console.error('Accepted trade notification email function failed:', error);
    }
  } catch (error) {
    console.error('Error sending accepted trade notification emails:', error);
  }
}

export async function cancelTrade(
  tradeId: string,
  userId: string
): Promise<{ success: boolean, error?: any }> {
  try {
    const { data, error } = await supabase.rpc('cancel_trade', {
      p_trade_id: tradeId,
      p_user_id: userId
    });

    if (error) throw error;

    return { success: data };
  } catch (error) {
    console.error('Error cancelling trade:', error);
    return { success: false, error };
  }
}

export async function getUserTrades(
  userId: string,
  leagueId: string
): Promise<{ success: boolean, trades?: any[], error?: any }> {
  try {
    const { data, error } = await supabase.rpc('get_user_trades', {
      p_user_id: userId,
      p_league_id: leagueId
    });

    if (error) throw error;

    return { success: true, trades: data };
  } catch (error) {
    console.error('Error getting user trades:', error);
    return { success: false, error };
  }
}

export async function getTradeNotifications(
  userId: string,
  leagueId: string
): Promise<{ success: boolean, notifications?: any[], error?: any }> {
  try {
    const { data, error } = await supabase.rpc('get_trade_notifications', {
      p_user_id: userId,
      p_league_id: leagueId
    });

    if (error) throw error;

    return { success: true, notifications: data };
  } catch (error) {
    console.error('Error getting trade notifications:', error);
    return { success: false, error };
  }
}

export async function markNotificationSeen(
  notificationId: string
): Promise<{ success: boolean, error?: any }> {
  try {
    const { data, error } = await supabase.rpc('mark_notification_seen', {
      p_notification_id: notificationId
    });

    if (error) throw error;

    return { success: data };
  } catch (error) {
    console.error('Error marking notification as seen:', error);
    return { success: false, error };
  }
}

export async function getAllTrades(
  leagueId: string
): Promise<{ success: boolean, trades?: any[], error?: any }> {
  try {
    const { data, error } = await supabase
      .from('trades')
      .select(`
        *,
        chess_players!inner(name, elo)
      `)
      .eq('league_id', leagueId)
      .order('created_at', { ascending: false });

    if (error) throw error;

    // Manually fetch seller and buyer usernames
    const tradesWithUsers = await Promise.all(
      data.map(async (trade) => {
        const [sellerResult, buyerResult] = await Promise.all([
          trade.seller_id ? supabase.from('users').select('username').eq('id', trade.seller_id).single() : Promise.resolve({ data: null }),
          trade.buyer_id ? supabase.from('users').select('username').eq('id', trade.buyer_id).single() : Promise.resolve({ data: null })
        ]);

        return {
          ...trade,
          seller: sellerResult.data ? { username: sellerResult.data.username } : null,
          buyer: buyerResult.data ? { username: buyerResult.data.username } : null
        };
      })
    );

    return { success: true, trades: tradesWithUsers };
  } catch (error) {
    console.error('Error getting all trades:', error);
    return { success: false, error };
  }
} 

// Temporary debug: expose a function to get all leagues from the schema
if (typeof window !== 'undefined') {
  // @ts-ignore
  window.debugGetLeagues = async () => {
    const { data, error } = await supabase.from('leagues').select('*');
    if (error) {
      console.error('Error fetching leagues:', error);
    }
    return { data, error };
  };
} 

// Temporary debug: expose a function to get all teams from the schema
if (typeof window !== 'undefined') {
  // @ts-ignore
  window.debugGetTeams = async () => {
    const { data, error } = await supabase.from('teams').select('*');
    if (error) {
      console.error('Error fetching teams:', error);
    }
    return { data, error };
  };
} 
