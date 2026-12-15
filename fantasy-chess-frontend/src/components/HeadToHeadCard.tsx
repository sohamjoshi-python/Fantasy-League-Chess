import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import HeadToHeadBattles from './HeadToHeadBattles'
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
  if (rows.length === 0) return '0–0'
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

function ManagerButton({
  id,
  userId,
  label,
  onManager,
}: {
  id: string
  userId: string
  label: string
  onManager?: (id: string) => void
}) {
  const text = id === userId ? 'You' : label
  if (!onManager) return <span>{text}</span>
  return (
    <button type="button" className="h2h-name" onClick={() => onManager(id)}>
      {text}
    </button>
  )
}

function PairingNames({
  match,
  userId,
  nameOf,
  onManager,
}: {
  match: HeadToHeadMatch
  userId: string
  nameOf: (id: string) => string
  onManager?: (id: string) => void
}) {
  const name = (id: string) => (
    <ManagerButton key={id} id={id} userId={userId} label={nameOf(id)} onManager={onManager} />
  )
  if (!match.away_id) {
    return (
      <span>
        {name(match.home_id)} {match.home_id === userId ? 'have' : 'has'} a bye
      </span>
    )
  }
  const youPlay = match.home_id === userId || match.away_id === userId
  const opponentId = match.home_id === userId ? match.away_id : match.home_id
  if (youPlay) {
    return <span>{name(userId)} vs {name(opponentId)}</span>
  }
  return <span>{name(match.home_id)} vs {name(match.away_id)}</span>
}

function resultLine(match: HeadToHeadMatch, rows: HeadToHeadDuel[], names: Map<string, string>): string {
  if (!match.outcome) return 'Not scored yet'
  const score = scoreText(match, rows)
  const bonus = bonusText(match, names)
  if (bonus === 'None') return `${score} · No coins`
  if (bonus === 'Not scored') return score
  return `${score} · ${bonus}`
}

function WeekBoard({
  rows,
  userId,
  names,
  duels,
  onManager,
  onWatch,
}: {
  rows: HeadToHeadMatch[]
  userId: string
  names: Map<string, string>
  duels: HeadToHeadDuel[]
  onManager?: (id: string) => void
  onWatch?: (matchId: string) => void
}) {
  const nameOf = (id: string) => names.get(id) || 'Manager'
  const yours = rows.find((match) => match.home_id === userId || match.away_id === userId)
  const rest = rows.filter((match) => match !== yours)
  const yoursDuels = yours ? duelsFor(duels, yours.id) : []

  return (
    <div className="h2h-board">
      {yours && (
        <div className="h2h-you">
          <p className="h2h-kicker">Your match</p>
          <p className="h2h-you-title">
            <PairingNames match={yours} userId={userId} nameOf={nameOf} onManager={onManager} />
          </p>
          <p className="h2h-you-meta">{resultLine(yours, yoursDuels, names)}</p>
          {onWatch && yours.outcome && yoursDuels.length > 0 && (
            <button type="button" className="h2h-watch" onClick={() => onWatch(yours.id)}>
              {hasSeenBattles(yours.id) ? 'Watch again' : 'Watch the battles'}
            </button>
          )}
        </div>
      )}
      {rest.length > 0 && (
        <div className="h2h-rest">
          <h3>The other pairings</h3>
          <ul className="h2h-pairings">
            {rest.map((match) => {
              const rowsForMatch = duelsFor(duels, match.id)
              return (
                <li key={match.id}>
                  <PairingNames match={match} userId={userId} nameOf={nameOf} onManager={onManager} />
                  {match.outcome && <span className="h2h-score">{scoreText(match, rowsForMatch)}</span>}
                </li>
              )
            })}
          </ul>
        </div>
      )}
    </div>
  )
}

export default function HeadToHeadCard({
  userId,
  data,
  recordPairing = false,
  onManager,
}: {
  userId: string
  data: HeadToHeadCardData
  recordPairing?: boolean
  onManager?: (id: string) => void
}) {
  const { matches, duels, names } = data
  const [watchId, setWatchId] = useState<string | null>(null)
  const [watchToken, setWatchToken] = useState(0)
  const [chosen, setChosen] = useState<string | null>(null)
  const panelsRef = useRef<HTMLDivElement>(null)
  const weeksRef = useRef<HTMLDivElement>(null)

  const weeks = useMemo(() => {
    const dates: string[] = []
    for (const match of matches) {
      if (!dates.includes(match.week_date)) dates.push(match.week_date)
    }
    return dates
  }, [matches])

  const focus = matches.length ? focusWeek(matches) : null
  const next = matches.find((match) => focus != null && match.week_date > focus && (match.home_id === userId || match.away_id === userId))
  const preferred = next?.week_date ?? focus ?? weeks[0]
  const selected = chosen && weeks.includes(chosen) ? chosen : preferred
  const several = weeks.length > 1

  const mine = matches.length && focus ? yourMatch(matches, focus, userId) : null
  const mineDuels = useMemo(
    () => (mine ? duelsFor(duels, mine.id) : []),
    [mine, duels],
  )

  useEffect(() => {
    if (Object.prototype.hasOwnProperty.call(HTMLElement.prototype, 'focusGroup')) return
    let cancel = false
    import('@microsoft/focusgroup-polyfill').then(({ polyfillBodyAndObserve }) => {
      if (!cancel) polyfillBodyAndObserve()
    }).catch(() => {})
    return () => {
      cancel = true
    }
  }, [])

  useLayoutEffect(() => {
    weeksRef.current?.setAttribute('focusgroup', 'tablist nomemory')
    const root = panelsRef.current
    if (!root) return
    root.querySelectorAll<HTMLElement>('[data-week]').forEach((panel) => {
      const on = !several || panel.dataset.week === selected
      if (on) {
        panel.removeAttribute('hidden')
        panel.removeAttribute('inert')
        if (several) panel.tabIndex = 0
        else panel.removeAttribute('tabindex')
      } else {
        panel.setAttribute('hidden', 'until-found')
        panel.setAttribute('inert', '')
        panel.removeAttribute('tabindex')
      }
    })
    document.getElementById(`h2h-week-${selected}`)?.scrollIntoView({
      block: 'nearest',
      inline: 'nearest',
      container: 'nearest',
    } as ScrollIntoViewOptions)
  }, [selected, several, weeks])

  useEffect(() => {
    const root = panelsRef.current
    if (!root) return
    const onMatch = (event: Event) => {
      const panel = event.target
      if (!(panel instanceof HTMLElement)) return
      const date = panel.dataset.week
      if (!date) return
      root.querySelectorAll<HTMLElement>('[data-week]').forEach((other) => {
        if (other !== panel) {
          other.setAttribute('hidden', 'until-found')
          other.setAttribute('inert', '')
        }
      })
      panel.removeAttribute('hidden')
      panel.removeAttribute('inert')
      setChosen(date)
    }
    root.addEventListener('beforematch', onMatch)
    return () => root.removeEventListener('beforematch', onMatch)
  }, [weeks])

  const openWatch = (id: string) => {
    setWatchId(id)
    setWatchToken((token) => token + 1)
  }

  useEffect(() => {
    if (!mine?.outcome || mineDuels.length === 0) return
    if (!hasSeenBattles(mine.id)) openWatch(mine.id)
  }, [mine?.id, mine?.outcome, mineDuels.length])

  if (!matches || matches.length === 0) return null

  const nameOf = (id: string) => names.get(id) || 'Manager'
  const watched = watchId ? matches.find((match) => match.id === watchId) ?? null : null
  const watchedDuels = watched ? duelsFor(duels, watched.id) : []
  const watchedOpponentId = watched ? (watched.home_id === userId ? watched.away_id : watched.home_id) : null
  const watchedOpponent = watchedOpponentId ? nameOf(watchedOpponentId) : 'the middle'
  const selectedMatch = matches.find((match) => (
    match.week_date === selected && (match.home_id === userId || match.away_id === userId)
  )) ?? null
  const selectedDuels = selectedMatch ? duelsFor(duels, selectedMatch.id) : []
  const aheadDate = next ? weeks.find((date) => date > next.week_date) ?? null : null
  const aheadMatch = aheadDate
    ? matches.find((match) => match.week_date === aheadDate && (match.home_id === userId || match.away_id === userId)) ?? null
    : null
  const aheadOpponentId = aheadMatch
    ? (aheadMatch.home_id === userId ? aheadMatch.away_id : aheadMatch.home_id)
    : null
  const byWeek = new Map<string, HeadToHeadMatch[]>()
  for (const match of matches) {
    const list = byWeek.get(match.week_date) ?? []
    list.push(match)
    byWeek.set(match.week_date, list)
  }

  return (
    <section className="bg-white rounded-lg shadow-lg p-4 lg:p-6 border-2 border-gold">
      <h2 id="head-to-head-heading" className="text-lg lg:text-xl font-bold text-neutral-900">Head to head</h2>
      <p className="mt-1 text-sm text-neutral-600">
        The month is still ranked by lineup points. {recordPairing
          ? 'Each Tuesday you play the closest record you have not played yet. Your starters still face theirs by rating, best against best. '
          : 'Each Tuesday your starters face theirs by rating, best against best. '}
        Win more of those battles and you earn 20 coins after that Tuesday is scored. A split pays nothing.
      </p>
      {mine && (
        <p className="mt-3 text-sm font-medium text-neutral-900">{yourSummary(mine, userId, names, mineDuels)}</p>
      )}
      {next && (
        <p className="mt-1 text-sm text-neutral-700">{yourSummary(next, userId, names, duelsFor(duels, next.id))}</p>
      )}
      {selectedMatch?.outcome && selectedDuels.length > 0 && (
        <button type="button" className="h2h-watch" onClick={() => openWatch(selectedMatch.id)}>
          {hasSeenBattles(selectedMatch.id) ? 'Watch again' : 'Watch the battles'}
        </button>
      )}
      {watched && watchedDuels.length > 0 && (
        <HeadToHeadBattles
          key={`${watched.id}:${watchToken}`}
          open
          onClose={() => {
            markBattlesSeen(watched.id)
            setWatchId(null)
          }}
          match={watched}
          duels={watchedDuels}
          userId={userId}
          opponent={watchedOpponent}
        />
      )}
      {several && (
        <div ref={weeksRef} aria-label="Tuesdays" className="h2h-weeks">
          {weeks.map((date) => (
            <button
              key={date}
              type="button"
              id={`h2h-week-${date}`}
              aria-selected={date === selected}
              {...(date === selected ? { focusgroupstart: '' } : {})}
              onClick={() => setChosen(date)}
            >
              {formatCalendarDate(date)}
            </button>
          ))}
        </div>
      )}
      <div ref={panelsRef} className="h2h-panels">
        {weeks.map((date) => (
          <div
            key={date}
            data-week={date}
            className="h2h-panel"
            role={several ? 'tabpanel' : undefined}
            aria-labelledby={several ? `h2h-week-${date}` : undefined}
          >
            <WeekBoard
              rows={byWeek.get(date) ?? []}
              userId={userId}
              names={names}
              duels={duels}
              onManager={onManager}
              onWatch={openWatch}
            />
          </div>
        ))}
      </div>
      {aheadMatch && aheadDate && selected !== aheadDate && (
        <p className="h2h-ahead">
          The week after,{' '}
          <button type="button" className="h2h-name" onClick={() => setChosen(aheadDate)}>
            {formatCalendarDate(aheadDate)}
          </button>
          , {aheadOpponentId ? (
            <>
              you play{' '}
              <ManagerButton
                id={aheadOpponentId}
                userId={userId}
                label={nameOf(aheadOpponentId)}
                onManager={onManager}
              />
            </>
          ) : 'you have a bye'}.
        </p>
      )}
    </section>
  )
}
