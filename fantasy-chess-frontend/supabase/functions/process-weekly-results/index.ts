import { serve } from "https://deno.land/std@0.168.0/http/server.ts"
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'
import { getSecretKey } from '../_shared/supabaseKeys.ts'
import { GENERIC_ERROR, logServerError } from '../_shared/publicError.ts'
import { denied, identifyCaller, presentedServiceKey } from '../_shared/callerAuth.ts'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}

/** Most recent Titled Tuesday (calendar date in US Eastern). */
function getEasternTuesdayDate(reference = new Date()): string {
  const easternToday = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/New_York',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(reference)

  const [year, month, day] = easternToday.split('-').map(Number)
  const cursor = new Date(Date.UTC(year, month - 1, day))
  const daysSinceTuesday = (cursor.getUTCDay() - 2 + 7) % 7
  cursor.setUTCDate(cursor.getUTCDate() - daysSinceTuesday)
  return cursor.toISOString().slice(0, 10)
}

function parseWeekDate(body: unknown): string | null {
  if (!body || typeof body !== 'object') return null
  const weekDate = (body as { week_date?: unknown }).week_date
  if (typeof weekDate !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(weekDate)) {
    return null
  }
  return weekDate
}

function parseTestEmail(body: unknown): string | null {
  if (!body || typeof body !== 'object') return null
  const testEmail = (body as { test_email?: unknown }).test_email
  if (typeof testEmail !== 'string' || !testEmail.trim()) {
    return null
  }
  return testEmail.trim().toLowerCase()
}

const dashboardUrl = 'https://fantasyleaguechess.com/dashboard'

function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;')
}

function formatPoints(value: unknown): string {
  const numberValue = Number(value ?? 0)
  return Number.isFinite(numberValue) ? numberValue.toFixed(2) : '0.00'
}

function formatMonthDay(dateValue: string): string {
  const [year, month, day] = dateValue.split('-').map(Number)
  return new Intl.DateTimeFormat('en-US', {
    month: 'long',
    day: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(Date.UTC(year, month - 1, day)))
}

function addDaysToYmd(dateValue: string, days: number): string {
  const [year, month, day] = dateValue.split('-').map(Number)
  const date = new Date(Date.UTC(year, month - 1, day))
  date.setUTCDate(date.getUTCDate() + days)
  return date.toISOString().slice(0, 10)
}

function isFinalLeagueWeek(league: any, tuesdayDate: string): boolean {
  if (!league?.end_date || tuesdayDate > league.end_date) return false
  return addDaysToYmd(tuesdayDate, 7) > league.end_date
}

function uniqueIds(values: Array<string | null | undefined>): string[] {
  return Array.from(new Set(values.filter((value): value is string => Boolean(value))))
}

function teamHasRoster(playerIds: unknown): boolean {
  return Array.isArray(playerIds) && playerIds.length > 0
}

function createRosterReminderEmail(user: any, emptyLeagues: any[]) {
  const displayName = user.username || user.email?.split('@')[0] || 'there'
  const leagues = emptyLeagues.filter((league) => league?.id)
  const primary = leagues[0]
  const leagueUrl = primary?.id ? `https://fantasyleaguechess.com/league/${primary.id}` : dashboardUrl
  const leagueNames = leagues.map((league) => league.name || 'your league')
  const subject = leagues.length === 1
    ? `Set your roster in ${leagueNames[0]}`
    : 'Set your Fantasy League Chess roster'
  const listText = leagueNames.join(', ')
  const leagueRows = leagues.map((league) => `
        <tr>
          <td style="padding: 12px; border-top: 1px solid #e5e7eb;">${escapeHtml(league.name || 'League')}</td>
          <td style="padding: 12px; border-top: 1px solid #e5e7eb; text-align: right;">
            <a href="https://fantasyleaguechess.com/league/${escapeHtml(league.id)}" style="color: #1d4ed8; font-weight: 700; text-decoration: none;">Set roster</a>
          </td>
        </tr>
      `).join('')

  const textContent = [
    `Hi ${displayName},`,
    leagues.length === 1
      ? `You're in ${listText}, but you don't have a roster yet. Draft or add chess players so you can score in Titled Tuesday.`
      : `You're in ${listText}, but you don't have a roster in those leagues yet. Draft or add chess players so you can score in Titled Tuesday.`,
    `Set your roster: ${leagueUrl}`,
  ].join('\n\n')

  const htmlContent = `
    <!DOCTYPE html>
    <html lang="en">
      <body style="font-family: Arial, sans-serif; margin: 0; padding: 0; background-color: #f4f4f4; color: #333333; line-height: 1.6;">
        <div style="max-width: 600px; margin: 20px auto; background-color: #ffffff; border-radius: 8px; box-shadow: 0 0 10px rgba(0, 0, 0, 0.1); overflow: hidden;">
          <div style="background-color: #d97706; color: #ffffff; padding: 24px 20px; text-align: center;">
            <img src="https://fantasyleaguechess.com/assets/fantasy-league-chess-logo-updated.png" alt="Fantasy League Chess" style="max-width: 200px; height: auto; margin-bottom: 12px;">
            <h1 style="margin: 0; font-size: 24px; color: #ffffff;">Set Your Roster</h1>
          </div>
          <div style="padding: 28px 24px;">
            <p style="margin: 0 0 18px;">Hi ${escapeHtml(displayName)},</p>
            <p style="margin: 0 0 18px;">${leagues.length === 1
              ? `You're in <strong>${escapeHtml(listText)}</strong>, but you don't have a roster yet.`
              : `You're in <strong>${escapeHtml(listText)}</strong>, but you don't have a roster in those leagues yet.`}</p>
            <p style="margin: 0 0 18px;">Draft or add chess players to your team so you can score in Titled Tuesday. Until you do, you won't earn weekly points.</p>
            <table style="width: 100%; border-collapse: collapse; margin: 8px 0 24px;">
              <tbody>${leagueRows}</tbody>
            </table>
            <p style="margin: 30px 0; text-align: center;">
              <a href="${leagueUrl}" style="display: inline-block; background-color: #4CAF50; color: #ffffff; padding: 12px 24px; border-radius: 5px; text-decoration: none; font-weight: bold;">Set your roster</a>
            </p>
          </div>
          <div style="text-align: center; font-size: 12px; color: #777777; padding: 0 24px 24px;">
            <p style="margin: 0;">&copy; ${new Date().getFullYear()} Fantasy League Chess. All rights reserved.</p>
          </div>
        </div>
      </body>
    </html>
  `

  return { subject, htmlContent, textContent, leagueUrl }
}

function createWeeklyResultsEmail(
  user: any,
  lineups: any[],
  leagueById: Map<string, any>,
  tradesByLeagueId: Map<string, any[]>,
  tuesdayDate: string,
  finalLeaderboardsByLeagueId: Map<string, any[]>,
  memberLeagueIds: string[] = [],
) {
  const displayName = user.username || user.email?.split('@')[0] || 'there'
  const resultDate = formatMonthDay(tuesdayDate)
  const scoredLeagueIds = new Set(lineups.map((lineup) => lineup.league_id))
  const paddedLineups = [
    ...lineups,
    ...memberLeagueIds
      .filter((leagueId) => leagueId && !scoredLeagueIds.has(leagueId))
      .map((leagueId) => ({ league_id: leagueId, total_points: 0 })),
  ]
  const finalLineups = paddedLineups.filter((lineup) => finalLeaderboardsByLeagueId.has(lineup.league_id))
  const weeklyLineups = paddedLineups.filter((lineup) => !finalLeaderboardsByLeagueId.has(lineup.league_id))
  const hasFinalLeagues = finalLineups.length > 0
  const totalPoints = weeklyLineups.reduce((sum, lineup) => sum + Number(lineup.total_points || 0), 0)
  const leagueRows = weeklyLineups
    .map((lineup) => {
      const league = leagueById.get(lineup.league_id)
      return `
        <tr>
          <td style="padding: 12px; border-top: 1px solid #e5e7eb;">${escapeHtml(league?.name || 'League')}</td>
          <td style="padding: 12px; border-top: 1px solid #e5e7eb; text-align: right; font-weight: 700;">${formatPoints(lineup.total_points)}</td>
        </tr>
      `
    })
    .join('')

  const finalLeagueSections = finalLineups
    .map((lineup) => {
      const league = leagueById.get(lineup.league_id)
      const leaderboard = finalLeaderboardsByLeagueId.get(lineup.league_id) || []
      const userStanding = leaderboard.find((standing) => standing.user_id === user.id)
      const podiumRows = leaderboard.slice(0, 5).map((standing) => `
        <tr>
          <td style="padding: 10px 8px; border-top: 1px solid #fde68a; font-weight: 700;">#${standing.rank}</td>
          <td style="padding: 10px 8px; border-top: 1px solid #fde68a;">${escapeHtml(standing.name)}</td>
          <td style="padding: 10px 8px; border-top: 1px solid #fde68a; text-align: right; font-weight: 700;">${formatPoints(standing.total_points)}</td>
        </tr>
      `).join('')

      return `
        <div style="background-color: #fffbeb; border: 1px solid #facc15; border-radius: 10px; padding: 18px; margin: 22px 0;">
          <h2 style="font-size: 20px; margin: 0 0 8px; color: #92400e;">${escapeHtml(league?.name || 'League')} Final Standings</h2>
          <p style="margin: 0 0 14px; color: #78350f;">The final Titled Tuesday is in the books. Here is the overall leaderboard for the season.</p>
          ${userStanding ? `<p style="margin: 0 0 14px; color: #78350f; font-weight: 700;">You finished #${userStanding.rank} with ${formatPoints(userStanding.total_points)} total points.</p>` : ''}
          <table style="width: 100%; border-collapse: collapse;">
            <thead>
              <tr>
                <th style="padding: 8px; text-align: left; color: #78350f;">Rank</th>
                <th style="padding: 8px; text-align: left; color: #78350f;">Manager</th>
                <th style="padding: 8px; text-align: right; color: #78350f;">Total</th>
              </tr>
            </thead>
            <tbody>${podiumRows}</tbody>
          </table>
        </div>
      `
    })
    .join('')

  const userTrades = paddedLineups.flatMap((lineup) => tradesByLeagueId.get(lineup.league_id) || [])
  const tradeRows = userTrades.length
    ? userTrades
        .map((trade) => `
          <li style="margin-bottom: 8px;">
            ${escapeHtml(trade.buyerName)} acquired ${escapeHtml(trade.playerName)} from ${escapeHtml(trade.sellerName)}
            for ${escapeHtml(trade.price)} coins in ${escapeHtml(trade.leagueName)}.
          </li>
        `)
        .join('')
    : '<li>No bought, sold, or traded players were recorded for your leagues this week.</li>'

  const textContent = [
    `Hi ${displayName},`,
    hasFinalLeagues
      ? `The final Titled Tuesday for one of your Fantasy League Chess leagues just wrapped up on ${resultDate}. Here are the final standings.`
      : `Here are your Fantasy League Chess results for last week: ${resultDate}.`,
    ...finalLineups.flatMap((lineup) => {
      const league = leagueById.get(lineup.league_id)
      const leaderboard = finalLeaderboardsByLeagueId.get(lineup.league_id) || []
      const userStanding = leaderboard.find((standing) => standing.user_id === user.id)
      return [
        `${league?.name || 'League'} final standings:`,
        ...leaderboard.slice(0, 5).map((standing) => `#${standing.rank} ${standing.name}: ${formatPoints(standing.total_points)} points`),
        userStanding ? `Your finish: #${userStanding.rank} with ${formatPoints(userStanding.total_points)} total points` : '',
      ].filter(Boolean)
    }),
    ...weeklyLineups.map((lineup) => `${leagueById.get(lineup.league_id)?.name || 'League'}: ${formatPoints(lineup.total_points)} points`),
    weeklyLineups.length ? `Total weekly points: ${formatPoints(totalPoints)}` : '',
    'Bought, sold, and traded players:',
    ...(userTrades.length
      ? userTrades.map((trade) => `${trade.buyerName} acquired ${trade.playerName} from ${trade.sellerName} for ${trade.price} coins in ${trade.leagueName}.`)
      : ['No bought, sold, or traded players were recorded for your leagues this week.']),
    `View your dashboard: ${dashboardUrl}`,
  ].filter(Boolean).join('\n\n')

  const htmlContent = `
    <!DOCTYPE html>
    <html lang="en">
      <body style="font-family: Arial, sans-serif; margin: 0; padding: 0; background-color: #f4f4f4; color: #333333; line-height: 1.6;">
        <div style="max-width: 600px; margin: 20px auto; background-color: #ffffff; border-radius: 8px; box-shadow: 0 0 10px rgba(0, 0, 0, 0.1); overflow: hidden;">
          <div style="background-color: ${hasFinalLeagues ? '#d97706' : '#4CAF50'}; color: #ffffff; padding: 24px 20px; text-align: center;">
            <img src="https://fantasyleaguechess.com/assets/fantasy-league-chess-logo-updated.png" alt="Fantasy League Chess" style="max-width: 200px; height: auto; margin-bottom: 12px;">
            <h1 style="margin: 0; font-size: 24px; color: #ffffff;">${hasFinalLeagues ? 'League Finale Results' : 'Your Weekly Fantasy Chess Results'}</h1>
          </div>
          <div style="padding: 28px 24px;">
            <p style="margin: 0 0 18px;">Hi ${escapeHtml(displayName)},</p>
            <p style="margin: 0 0 18px;">${hasFinalLeagues
              ? `The final Titled Tuesday for one of your leagues just wrapped up on ${escapeHtml(resultDate)}. Great season!`
              : `Here are your Fantasy League Chess results for last week: ${escapeHtml(resultDate)}.`}</p>
            ${finalLeagueSections}
            ${weeklyLineups.length ? `
              <div style="background-color: #f0fdf4; border: 1px solid #bbf7d0; border-radius: 8px; padding: 18px; margin: 22px 0; text-align: center;">
                <div style="font-size: 13px; color: #166534; font-weight: 700; text-transform: uppercase;">Total Weekly Fantasy Points</div>
                <div style="font-size: 32px; color: #166534; font-weight: 800;">${formatPoints(totalPoints)}</div>
              </div>
              <h2 style="font-size: 18px; margin: 24px 0 10px; color: #1f2937;">Other League Results</h2>
              <table style="width: 100%; border-collapse: collapse; margin-bottom: 24px;">
                <tbody>${leagueRows}</tbody>
              </table>
            ` : ''}
            <h2 style="font-size: 18px; margin: 24px 0 10px; color: #1f2937;">Bought, Sold, and Traded Players</h2>
            <ul style="padding-left: 20px; margin: 0 0 24px;">${tradeRows}</ul>
            <p style="margin: 30px 0; text-align: center;">
              <a href="${dashboardUrl}" style="display: inline-block; background-color: #4CAF50; color: #ffffff; padding: 12px 24px; border-radius: 5px; text-decoration: none; font-weight: bold;">View Dashboard</a>
            </p>
          </div>
          <div style="text-align: center; font-size: 12px; color: #777777; padding: 0 24px 24px;">
            <p style="margin: 0;">&copy; ${new Date().getFullYear()} Fantasy League Chess. All rights reserved.</p>
          </div>
        </div>
      </body>
    </html>
  `

  return {
    subject: hasFinalLeagues
      ? `Final Fantasy League Chess standings for ${resultDate}`
      : `Your Fantasy League Chess results for last week: ${resultDate}`,
    htmlContent,
    textContent,
  }
}

serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders })
  }

  try {
    const supabaseUrl = Deno.env.get('SUPABASE_URL')!
    const supabaseServiceKey = getSecretKey()

    const admin = createClient(supabaseUrl, supabaseServiceKey)
    if ((await identifyCaller(req, admin)).kind !== 'service') {
      return denied(corsHeaders)
    }
    // Use the same service key GitHub already used for ingest/scoring.
    const supabase = createClient(supabaseUrl, presentedServiceKey(req) || supabaseServiceKey)

    let requestBody: unknown = null
    let tuesdayDate = getEasternTuesdayDate()
    let testEmail: string | null = null
    try {
      requestBody = await req.json()
      const requested = parseWeekDate(requestBody)
      if (requested) {
        tuesdayDate = requested
      }
      testEmail = parseTestEmail(requestBody)
    } catch {
      // No JSON body — use Eastern Tuesday
    }

    const monday = new Date(`${tuesdayDate}T12:00:00Z`)
    monday.setUTCDate(monday.getUTCDate() - 1)
    const lineupWeekStart = monday.toISOString().slice(0, 10)

    console.log(`Scoring lineups for TT ${tuesdayDate} (lineups.week_start_date=${lineupWeekStart})`)

    const { error } = await supabase.rpc('process_weekly_results', {
      week_date: tuesdayDate,
    })

    if (error) {
      logServerError('process-weekly-results', error)
      return new Response(
        JSON.stringify({ error: error.message || GENERIC_ERROR }),
        {
          status: 500,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        },
      )
    }

    let headToHead: unknown = null
    const { error: ensureError } = await supabase.rpc('ensure_head_to_head_cards')
    if (ensureError) {
      logServerError('ensure-head-to-head', ensureError)
    }
    const { data: headToHeadData, error: headToHeadError } = await supabase.rpc('award_head_to_head_coins', {
      p_week_date: tuesdayDate,
    })
    if (headToHeadError) {
      logServerError('award-head-to-head', headToHeadError)
    } else {
      headToHead = headToHeadData
    }

    const { error: refreshError } = await supabase.rpc('ensure_head_to_head_cards')
    if (refreshError) {
      logServerError('ensure-head-to-head-after-award', refreshError)
    }

    let emailsSent = 0
    try {
      const { data: lineupsWithResults, error: lineupsError } = await supabase
        .from('lineups')
        .select('user_id, league_id, total_points')
        .eq('week_start_date', lineupWeekStart)
        .not('total_points', 'is', null)
        .not('user_id', 'is', null)

      if (lineupsError) {
        console.error('Error fetching lineups with results:', lineupsError)
        throw lineupsError
      }

      const { data: inSeasonLeagues, error: inSeasonError } = await supabase
        .from('leagues')
        .select('id, name, start_date, end_date, member_ids')
        .lte('start_date', tuesdayDate)
        .gte('end_date', tuesdayDate)

      if (inSeasonError) {
        console.error('Error fetching in-season leagues:', inSeasonError)
        throw inSeasonError
      }

      const lineupLeagueIds = uniqueIds((lineupsWithResults || []).map((lineup) => lineup.league_id))
      const leagueIds = uniqueIds([
        ...lineupLeagueIds,
        ...(inSeasonLeagues || []).map((league) => league.id),
      ])

      if (leagueIds.length) {
        const { data: extraLeagues, error: extraLeaguesError } = lineupLeagueIds.some(
          (leagueId) => !(inSeasonLeagues || []).some((league) => league.id === leagueId),
        )
          ? await supabase
            .from('leagues')
            .select('id, name, start_date, end_date, member_ids')
            .in('id', lineupLeagueIds)
          : { data: [], error: null }

        if (extraLeaguesError) {
          console.error('Error fetching scored leagues:', extraLeaguesError)
          throw extraLeaguesError
        }

        const leaguesById = new Map<string, any>()
        for (const league of [...(inSeasonLeagues || []), ...(extraLeagues || [])]) {
          leaguesById.set(league.id, league)
        }
        const leagues = leagueIds.map((leagueId) => leaguesById.get(leagueId)).filter(Boolean)
        const memberIds = uniqueIds(leagues.flatMap((league) => league.member_ids || []))

        const [{ data: memberUsers, error: usersError }, { data: teams, error: teamsError }, { data: trades }] = await Promise.all([
          memberIds.length
            ? supabase.from('users').select('id, email, username').in('id', memberIds)
            : Promise.resolve({ data: [] as any[], error: null }),
          supabase
            .from('teams')
            .select('user_id, league_id, player_ids')
            .in('league_id', leagueIds)
            .not('user_id', 'is', null),
          supabase
            .from('trades')
            .select('league_id, seller_id, buyer_id, player_id, price, accepted_at')
            .eq('status', 'accepted')
            .gte('accepted_at', `${lineupWeekStart}T00:00:00Z`)
            .in('league_id', leagueIds),
        ])

        if (usersError) {
          console.error('Error fetching league members:', usersError)
          throw usersError
        }
        if (teamsError) {
          console.error('Error fetching teams:', teamsError)
          throw teamsError
        }

        if (memberUsers?.length) {
          const tradeUserIds = Array.from(new Set((trades || []).flatMap((trade) => [trade.seller_id, trade.buyer_id]).filter(Boolean)))
          const tradePlayerIds = Array.from(new Set((trades || []).map((trade) => trade.player_id).filter(Boolean)))
          const [{ data: tradeUsers }, { data: tradePlayers }] = await Promise.all([
            tradeUserIds.length
              ? supabase.from('users').select('id, username, email').in('id', tradeUserIds)
              : Promise.resolve({ data: [] }),
            tradePlayerIds.length
              ? supabase.from('chess_players').select('id, name').in('id', tradePlayerIds)
              : Promise.resolve({ data: [] }),
          ])
          const leagueById = new Map<string, any>((leagues || []).map((league: any) => [league.id, league]))
          const tradeUserById = new Map<string, any>((tradeUsers || []).map((user: any) => [user.id, user]))
          const playerById = new Map<string, any>((tradePlayers || []).map((player: any) => [player.id, player]))
          const tradesByLeagueId = new Map<string, any[]>()
          const finalLeagueIds = leagueIds.filter((leagueId) => isFinalLeagueWeek(leagueById.get(leagueId), tuesdayDate))
          const finalLeaderboardsByLeagueId = new Map<string, any[]>()

          if (finalLeagueIds.length) {
            const { data: finalLeagueLineups, error: finalLineupsError } = await supabase
              .from('lineups')
              .select('league_id, user_id, bot_id, total_points')
              .in('league_id', finalLeagueIds)
              .not('total_points', 'is', null)

            if (finalLineupsError) {
              console.error('Error fetching final league standings lineups:', finalLineupsError)
            } else {
              const finalUserIds = Array.from(new Set((finalLeagueLineups || []).map((lineup: any) => lineup.user_id).filter(Boolean)))
              const finalBotIds = Array.from(new Set((finalLeagueLineups || []).map((lineup: any) => lineup.bot_id).filter(Boolean)))
              const [{ data: finalUsers }, { data: finalBots }] = await Promise.all([
                finalUserIds.length
                  ? supabase.from('users').select('id, username, email').in('id', finalUserIds)
                  : Promise.resolve({ data: [] }),
                finalBotIds.length
                  ? supabase.from('bots').select('id, name').in('id', finalBotIds)
                  : Promise.resolve({ data: [] }),
              ])
              const finalUserById = new Map<string, any>((finalUsers || []).map((finalUser: any) => [finalUser.id, finalUser]))
              const finalBotById = new Map<string, any>((finalBots || []).map((finalBot: any) => [finalBot.id, finalBot]))
              const totalsByLeagueAndParticipant = new Map<string, any>()

              for (const lineup of finalLeagueLineups || []) {
                const participantId = lineup.user_id || lineup.bot_id
                if (!lineup.league_id || !participantId) continue
                const participantType = lineup.user_id ? 'user' : 'bot'
                const key = `${lineup.league_id}:${participantType}:${participantId}`
                const existing = totalsByLeagueAndParticipant.get(key) || {
                  league_id: lineup.league_id,
                  user_id: lineup.user_id,
                  bot_id: lineup.bot_id,
                  participantType,
                  participantId,
                  total_points: 0,
                }
                existing.total_points += Number(lineup.total_points || 0)
                totalsByLeagueAndParticipant.set(key, existing)
              }

              for (const leagueId of finalLeagueIds) {
                const standings = Array.from(totalsByLeagueAndParticipant.values())
                  .filter((standing) => standing.league_id === leagueId)
                  .map((standing) => {
                    const participant = standing.user_id
                      ? finalUserById.get(standing.user_id)
                      : finalBotById.get(standing.bot_id)
                    return {
                      ...standing,
                      name: participant?.username || participant?.email || participant?.name || 'League member',
                    }
                  })
                  .sort((a, b) => b.total_points - a.total_points)
                  .map((standing, index) => ({ ...standing, rank: index + 1 }))

                finalLeaderboardsByLeagueId.set(leagueId, standings)
              }
            }
          }

          for (const trade of trades || []) {
            const league = leagueById.get(trade.league_id)
            const seller = tradeUserById.get(trade.seller_id)
            const buyer = tradeUserById.get(trade.buyer_id)
            const player = playerById.get(trade.player_id)
            const formattedTrade = {
              leagueName: league?.name || 'League',
              sellerName: seller?.username || seller?.email || 'another manager',
              buyerName: buyer?.username || buyer?.email || 'another manager',
              playerName: player?.name || 'a player',
              price: trade.price,
            }
            const existing = tradesByLeagueId.get(trade.league_id) || []
            existing.push(formattedTrade)
            tradesByLeagueId.set(trade.league_id, existing)
          }

          const scoredLineups = lineupsWithResults || []
          const rosterByUserLeague = new Set(
            (teams || [])
              .filter((team) => team.user_id && team.league_id && teamHasRoster(team.player_ids))
              .map((team) => `${team.user_id}:${team.league_id}`),
          )
          const userById = new Map((memberUsers || []).map((user: any) => [user.id, user]))
          const resultsByUser = new Map<string, { user: any; leagueIds: string[] }>()
          const remindersByUser = new Map<string, { user: any; leagues: any[] }>()

          for (const league of leagues) {
            for (const memberId of league.member_ids || []) {
              const user = userById.get(memberId)
              if (!user?.email) continue
              if (testEmail && user.email.toLowerCase() !== testEmail) continue
              if (rosterByUserLeague.has(`${memberId}:${league.id}`)) {
                const existing = resultsByUser.get(memberId) || { user, leagueIds: [] }
                existing.leagueIds.push(league.id)
                resultsByUser.set(memberId, existing)
              } else {
                const existing = remindersByUser.get(memberId) || { user, leagues: [] }
                existing.leagues.push(league)
                remindersByUser.set(memberId, existing)
              }
            }
          }

          const alreadySentResultsUserIds = new Set<string>()
          const alreadySentResultsAddresses = new Set<string>()
          const alreadySentRosterUserIds = new Set<string>()
          const alreadySentRosterAddresses = new Set<string>()
          if (!testEmail && (resultsByUser.size || remindersByUser.size)) {
            const { data: previousEmails, error: previousEmailsError } = await supabase
              .from('emails')
              .select('user_id, to_email, metadata')
              .in('status', ['sent', 'skipped'])
              .in('metadata->>source', ['process_weekly_results', 'process_weekly_results_roster'])
              .eq('metadata->>weekDate', tuesdayDate)

            if (previousEmailsError) {
              console.error('Error checking previously sent weekly results emails:', previousEmailsError)
            } else {
              for (const email of previousEmails || []) {
                const source = email.metadata?.source
                const address = typeof email.to_email === 'string' ? email.to_email.trim().toLowerCase() : ''
                if (source === 'process_weekly_results_roster') {
                  if (email.user_id) alreadySentRosterUserIds.add(email.user_id)
                  if (address) alreadySentRosterAddresses.add(address)
                } else {
                  if (email.user_id) alreadySentResultsUserIds.add(email.user_id)
                  if (address) alreadySentResultsAddresses.add(address)
                }
              }
            }
          }

          const pendingResults = [...resultsByUser.values()].filter(({ user }) => {
            if (testEmail) return true
            const address = typeof user.email === 'string' ? user.email.trim().toLowerCase() : ''
            return !alreadySentResultsUserIds.has(user.id) && !alreadySentResultsAddresses.has(address)
          })
          const pendingReminders = [...remindersByUser.values()].filter(({ user }) => {
            if (testEmail) return true
            const address = typeof user.email === 'string' ? user.email.trim().toLowerCase() : ''
            return !alreadySentRosterUserIds.has(user.id) && !alreadySentRosterAddresses.has(address)
          })

          console.log(
            `Sending weekly results emails to ${pendingResults.length} rostered users and ${pendingReminders.length} empty-roster reminders${testEmail ? ` (test_email=${testEmail})` : ''}`,
          )

          for (const { user, leagueIds: rosteredLeagueIds } of pendingResults) {
            if (!user.email) continue
            const userLineups = scoredLineups.filter((lineup) => lineup.user_id === user.id)
            const { subject, htmlContent, textContent } = createWeeklyResultsEmail(
              user,
              userLineups,
              leagueById,
              tradesByLeagueId,
              tuesdayDate,
              finalLeaderboardsByLeagueId,
              rosteredLeagueIds,
            )
            try {
              await supabase.functions.invoke('send-resend-email', {
                body: {
                  to: user.email,
                  subject,
                  htmlContent,
                  textContent,
                  emailType: 'custom',
                  delivery: 'activity',
                  userEmail: user.email,
                  userId: user.id,
                  notification: {
                    title: 'Weekly results',
                    message: subject,
                    type: 'weekly_results',
                    link: '/dashboard',
                  },
                  metadata: {
                    source: 'process_weekly_results',
                    weekDate: tuesdayDate,
                    lineupWeekStart,
                  },
                },
              })
              emailsSent += 1
              console.log(`Weekly results email sent to ${user.email}`)
            } catch (emailError) {
              console.error(`Error sending email to ${user.email}:`, emailError)
            }
          }

          for (const { user, leagues: emptyLeagues } of pendingReminders) {
            if (!user.email) continue
            const { subject, htmlContent, textContent, leagueUrl } = createRosterReminderEmail(user, emptyLeagues)
            const primaryLeague = emptyLeagues[0]
            try {
              await supabase.functions.invoke('send-resend-email', {
                body: {
                  to: user.email,
                  subject,
                  htmlContent,
                  textContent,
                  emailType: 'custom',
                  delivery: 'activity',
                  userEmail: user.email,
                  userId: user.id,
                  leagueId: primaryLeague?.id,
                  notification: {
                    title: 'Set your roster',
                    message: subject,
                    type: 'general',
                    link: primaryLeague?.id ? `/league/${primaryLeague.id}` : '/dashboard',
                  },
                  metadata: {
                    source: 'process_weekly_results_roster',
                    weekDate: tuesdayDate,
                    lineupWeekStart,
                    leagueIds: emptyLeagues.map((league) => league.id),
                    leagueUrl,
                  },
                },
              })
              emailsSent += 1
              console.log(`Roster reminder email sent to ${user.email}`)
            } catch (emailError) {
              console.error(`Error sending roster reminder to ${user.email}:`, emailError)
            }
          }
        }
      }
    } catch (emailError) {
      console.error('Error in email sending process:', emailError)
    }

    return new Response(
      JSON.stringify({
        success: true,
        date: tuesdayDate,
        lineup_week_start: lineupWeekStart,
        message: `Processed weekly results for ${tuesdayDate}`,
        emailsSent,
        headToHead,
      }),
      {
        status: 200,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      },
    )
  } catch (error) {
    logServerError('process-weekly-results', error)
    const message = error instanceof Error ? error.message : GENERIC_ERROR
    return new Response(
      JSON.stringify({ error: message || GENERIC_ERROR }),
      {
        status: 500,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      },
    )
  }
})
