import { useEffect, useMemo, useState } from 'react'
import HeadToHeadBattles from './HeadToHeadBattles'
import TableRegion from './ui/TableRegion'
import { formatCalendarDate } from '../lib/leagueStatus'
import {
  battleRecord,
  duelsFor,
  focusWeek,
  hasSeenBattles,
  markBattlesSeen,
  pointsFor,
  yourBattles,
  yourMatch,
  type HeadToHeadCardData,
  type HeadToHeadDuel,
  type HeadToHeadMatch,
} from '../lib/headToHead'

function scoreText(match: HeadToHeadMatch, rows: HeadToHeadDuel[]): string {
  if (!match.outcome) return 'Not scored'
  if (rows.length === 0) {
    if (match.home_points == null) return 'Not scored'
    if (match.away_id == null) return match.home_points.toFixed(2)
    return `${match.home_points.toFixed(2)} vs ${Number(match.away_points ?? 0).toFixed(2)}`
  }
  const { home, away } = battleRecord(rows)
  return `${home}–${away}`
}

function bonusText(match: HeadToHeadMatch, names: Map<string, string>): string {
  if (match.coins_awarded === 20 && match.winner_id) {
    return `${names.get(match.winner_id) || 'Winner'} +20`
  }
  if (match.outcome) return 'None'
  return 'Not scored'
}

function yourSummary(match: HeadToHeadMatch, userId: string, names: Map<string, string>, rows: HeadToHeadDuel[]): string {
  const opponentId = match.home_id === userId ? match.away_id : match.home_id
  const opponent = opponentId ? names.get(opponentId) || 'your opponent' : null
  const battles = yourBattles(match, rows, userId)
  const youWon = match.winner_id === userId
  const paid = youWon && match.coins_awarded === 20
  const { you, opponent: opp } = pointsFor(match, userId)

  if (!opponent) {
    if (!match.outcome) return 'You have a bye. Each starter plays the middle score at that rating. Win more of those battles to earn 20 coins.'
    if (rows.length === 0 && you != null) {
      return `You scored ${you.toFixed(2)}. The middle of the league was ${Number(match.median_points ?? 0).toFixed(2)}.`
    }
    if (youWon) {
      return paid
        ? `You won more battles than the middle of the league, ${battles.you}–${battles.opponent}. You earn 20 coins.`
        : `You won more battles than the middle of the league, ${battles.you}–${battles.opponent}.`
    }
    if (match.outcome === 'bye_loss') return `The middle of the league won more battles, ${battles.opponent}–${battles.you}.`
    return `You and the middle split the battles ${battles.you}–${battles.opponent}. A split pays nothing.`
  }

  if (!match.outcome) {
    return `You play ${opponent}. Your highest-rated starter faces theirs, then the next. Win more battles to earn 20 coins.`
  }
  if (rows.length === 0 && you != null && opp != null) {
    if (paid) return `You scored ${you.toFixed(2)} and ${opponent} scored ${opp.toFixed(2)}. You earn 20 coins.`
    return `You scored ${you.toFixed(2)} and ${opponent} scored ${opp.toFixed(2)}.`
  }
  if (youWon) {
    return paid
      ? `You won the battles ${battles.you}–${battles.opponent} against ${opponent}. You earn 20 coins.`
      : `You won the battles ${battles.you}–${battles.opponent} against ${opponent}.`
  }
  if (match.outcome === 'draw') return `You and ${opponent} split the battles ${battles.you}–${battles.opponent}. A split pays nothing.`
  return `${opponent} won the battles ${battles.opponent}–${battles.you}.`
}

export default function HeadToHeadCard({ userId, data }: { userId: string, data: HeadToHeadCardData }) {
  const { matches, duels, names } = data
  const [watching, setWatching] = useState(false)

  const week = matches ? focusWeek(matches) : null
  const mine = matches ? yourMatch(matches, week, userId) : null
  const mineDuels = useMemo(
    () => (mine ? duelsFor(duels, mine.id) : []),
    [mine, duels],
  )

  useEffect(() => {
    if (!mine?.outcome || mineDuels.length === 0) return
    if (!hasSeenBattles(mine.id)) setWatching(true)
  }, [mine?.id, mine?.outcome, mineDuels.length])

  if (!matches || matches.length === 0) return null

  const next = matches.find((match) => week != null && match.week_date > week && (match.home_id === userId || match.away_id === userId))
  const nameOf = (id: string) => names.get(id) || 'Manager'
  const opponentId = mine ? (mine.home_id === userId ? mine.away_id : mine.home_id) : null
  const opponentName = opponentId ? nameOf(opponentId) : 'the middle'

  return (
    <section className="bg-white rounded-lg shadow-lg p-4 lg:p-6 border-2 border-gold">
      <h2 id="head-to-head-heading" className="text-lg lg:text-xl font-bold text-neutral-900">Head to head</h2>
      <p className="mt-1 text-sm text-neutral-600">
        The month is still ranked by lineup points. Each Tuesday your starters face theirs by rating, best against best. Win more of those battles and you earn 20 coins after that Tuesday is scored. A split pays nothing.
      </p>
      {mine && (
        <p className="mt-3 text-sm font-medium text-neutral-900">{yourSummary(mine, userId, names, mineDuels)}</p>
      )}
      {mine && mineDuels.length > 0 && (
        <button type="button" className="h2h-watch" onClick={() => setWatching(true)}>
          Watch the battles
        </button>
      )}
      {next && (
        <p className="mt-1 text-sm text-neutral-700">{yourSummary(next, userId, names, duelsFor(duels, next.id))}</p>
      )}
      {mine && mineDuels.length > 0 && (
        <HeadToHeadBattles
          open={watching}
          onClose={() => {
            markBattlesSeen(mine.id)
            setWatching(false)
          }}
          match={mine}
          duels={mineDuels}
          userId={userId}
          opponent={opponentName}
        />
      )}
      <TableRegion labelledBy="head-to-head-caption" className="h2h-scroll mt-4">
        <table className="h2h-table text-sm">
          <caption id="head-to-head-caption" className="sr-only">Head to head card</caption>
          <thead>
            <tr>
              <th scope="col">Tuesday</th>
              <th scope="col">Match</th>
              <th scope="col">Battles</th>
              <th scope="col">Bonus</th>
            </tr>
          </thead>
          <tbody>
            {matches.map((match) => {
              const yours = match.home_id === userId || match.away_id === userId
              const matchup = match.away_id
                ? `${nameOf(match.home_id)} vs ${nameOf(match.away_id)}`
                : `${nameOf(match.home_id)} has a bye`
              return (
                <tr key={match.id} className={yours ? 'is-you' : undefined}>
                  <th scope="row">{formatCalendarDate(match.week_date)}</th>
                  <td>{matchup}</td>
                  <td>{scoreText(match, duelsFor(duels, match.id))}</td>
                  <td>{bonusText(match, names)}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </TableRegion>
    </section>
  )
}
