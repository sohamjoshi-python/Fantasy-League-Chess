import { useEffect, useRef, useState } from 'react'
import AppDialog from './ui/AppDialog'
import {
  chessComAvatar,
  yourBattles,
  type HeadToHeadDuel,
  type HeadToHeadMatch,
} from '../lib/headToHead'

type Side = {
  name: string
  username: string | null
  points: number | null
}

type View = {
  left: Side
  right: Side
  leftMark: 'win' | 'loss' | 'draw'
}

const ENTER_MS = 280
const CLASH_MS = 420
const RESULT_MS = 280
const HOLD_MS = 720

function pointsText(points: number | null): string {
  if (points == null) return ''
  return points.toFixed(2)
}

function viewOf(duel: HeadToHeadDuel, match: HeadToHeadMatch, userId: string): View {
  const home: Side = {
    name: duel.home_name || 'Empty board',
    username: duel.home_player_id ? duel.home_name : null,
    points: duel.home_points,
  }
  const away: Side = {
    name: duel.away_name || 'Empty board',
    username: duel.away_player_id ? duel.away_name : null,
    points: duel.away_points,
  }
  const viewerOnRight = match.away_id === userId
  const left = viewerOnRight ? away : home
  const right = viewerOnRight ? home : away
  const leftWon = viewerOnRight ? duel.result === 'away' : duel.result === 'home'
  const rightWon = viewerOnRight ? duel.result === 'home' : duel.result === 'away'
  return { left, right, leftMark: leftWon ? 'win' : rightWon ? 'loss' : 'draw' }
}

function battleLine(view: View, duel: HeadToHeadDuel): string {
  const middle = duel.away_name === 'The middle' && !duel.away_player_id
  const empty = !middle && (!duel.home_player_id || !duel.away_player_id)
  if (view.leftMark === 'draw') {
    return `${view.left.name} and ${view.right.name} tie at ${pointsText(view.left.points)}.`
  }
  const winner = view.leftMark === 'win' ? view.left : view.right
  const loser = view.leftMark === 'win' ? view.right : view.left
  if (middle) {
    return `${winner.name} beats ${loser.name.toLowerCase()}, ${pointsText(winner.points)} to ${pointsText(loser.points)}.`
  }
  if (empty) return `${winner.name} wins. ${loser.name} had nobody in that spot.`
  return `${winner.name} wins, ${pointsText(winner.points)} to ${pointsText(loser.points)}.`
}

function matchLine(match: HeadToHeadMatch, duels: HeadToHeadDuel[], userId: string, opponent: string): string {
  const { you, opponent: theirs } = yourBattles(match, duels, userId)
  const youWon = match.winner_id === userId
  const paid = youWon && match.coins_awarded === 20
  if (!match.away_id) {
    if (youWon) {
      return paid
        ? `You won more battles than the middle of the league, ${you}–${theirs}. You earn 20 coins.`
        : `You won more battles than the middle of the league, ${you}–${theirs}.`
    }
    if (match.outcome === 'bye_loss') return `The middle of the league won more battles, ${theirs}–${you}.`
    return `You and the middle split the battles ${you}–${theirs}. A split pays nothing.`
  }
  if (youWon) {
    return paid
      ? `You won the battles ${you}–${theirs}. You earn 20 coins.`
      : `You won the battles ${you}–${theirs}.`
  }
  if (match.outcome === 'draw') return `The battles finished ${you}–${theirs}. A split pays nothing.`
  return `${opponent} won the battles ${theirs}–${you}.`
}

function Portrait({ name, username }: { name: string, username: string | null }) {
  const [src, setSrc] = useState<string | null>(null)

  useEffect(() => {
    if (!username) return
    let cancel = false
    chessComAvatar(username).then((url) => {
      if (!cancel) setSrc(url)
    })
    return () => { cancel = true }
  }, [username])

  const letters = name.replace(/[^a-zA-Z0-9]/g, '').slice(0, 2).toUpperCase() || '?'

  return (
    <div className="duel-avatar">
      {src && (
        <img
          src={src}
          alt=""
          referrerPolicy="no-referrer"
          onError={() => setSrc(null)}
        />
      )}
      <span aria-hidden="true">{letters}</span>
    </div>
  )
}

function Fighter({
  side,
  place,
  mark,
}: {
  side: Side
  place: 'left' | 'right'
  mark: string
}) {
  return (
    <div className={`duel-fighter is-${place} ${mark}`.trim()}>
      <Portrait name={side.name} username={side.username} />
      <p className="duel-name">{side.name}</p>
      <p className="duel-points">{pointsText(side.points)}</p>
    </div>
  )
}

export default function HeadToHeadBattles({
  open,
  onClose,
  match,
  duels,
  userId,
  opponent,
}: {
  open: boolean
  onClose: () => void
  match: HeadToHeadMatch
  duels: HeadToHeadDuel[]
  userId: string
  opponent: string
}) {
  const reduce = useState(() => (
    typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
  ))[0]
  const [index, setIndex] = useState(0)
  const [phase, setPhase] = useState<'enter' | 'clash' | 'result'>('enter')
  const [done, setDone] = useState(reduce)
  const [call, setCall] = useState('')
  const [run, setRun] = useState(0)
  const skipRef = useRef(false)
  const sentence = matchLine(match, duels, userId, opponent)

  useEffect(() => {
    if (!open) return
    if (reduce || duels.length === 0) {
      setDone(true)
      setCall(sentence)
      return
    }

    skipRef.current = false
    setDone(false)
    setIndex(0)
    setPhase('enter')
    setCall('')

    let cancelled = false
    const timers: number[] = []
    const wait = (ms: number) => new Promise<void>((resolve) => {
      timers.push(window.setTimeout(resolve, ms))
    })

    ;(async () => {
      for (let i = 0; i < duels.length; i += 1) {
        if (cancelled || skipRef.current) return
        const view = viewOf(duels[i], match, userId)
        setIndex(i)
        setPhase('enter')
        setCall('')
        await wait(ENTER_MS)
        if (cancelled || skipRef.current) return
        setPhase('clash')
        await wait(CLASH_MS)
        if (cancelled || skipRef.current) return
        setPhase('result')
        setCall(battleLine(view, duels[i]))
        await wait(RESULT_MS + HOLD_MS)
      }
      if (cancelled || skipRef.current) return
      setDone(true)
      setCall(sentence)
    })()

    return () => {
      cancelled = true
      for (const id of timers) window.clearTimeout(id)
    }
  }, [open, run, reduce, duels, match, userId, sentence])

  function skip() {
    skipRef.current = true
    setDone(true)
    setCall(sentence)
  }

  const duel = duels[index] ?? duels[0]
  const view = duel ? viewOf(duel, match, userId) : null
  const rightMark = view == null ? '' : view.leftMark === 'win' ? 'is-loss' : view.leftMark === 'loss' ? 'is-win' : 'is-draw'
  const showRing = !done && view != null

  return (
    <AppDialog open={open} onClose={onClose} labelledBy="h2h-duel-title" className="h2h-duel">
      <div className="h2h-duel-body">
        <div className="duel-head">
          <div>
            <h1 id="h2h-duel-title">{done ? 'Battle results' : `Battle ${index + 1} of ${duels.length}`}</h1>
            {!done && duel && (
              <p className="duel-slot">{duel.slot === 1 ? 'Highest rated' : 'Next highest'}</p>
            )}
          </div>
          <form method="dialog">
            <button type="submit" autoFocus className="duel-close">Close</button>
          </form>
        </div>

        {showRing && view && (
          <div className="duel-ring" data-phase={phase}>
            <Fighter side={view.left} place="left" mark={phase === 'result' ? `is-${view.leftMark}` : ''} />
            <p className="duel-vs" aria-hidden="true">vs</p>
            <Fighter side={view.right} place="right" mark={phase === 'result' ? rightMark : ''} />
          </div>
        )}

        {done && (
          <ol className="duel-recap">
            {duels.map((row) => {
              const rowView = viewOf(row, match, userId)
              return (
                <li key={row.slot}>
                  <Portrait name={rowView.left.name} username={rowView.left.username} />
                  <p>{battleLine(rowView, row)}</p>
                  <Portrait name={rowView.right.name} username={rowView.right.username} />
                </li>
              )
            })}
          </ol>
        )}

        <p className="duel-call" aria-live="polite">{call}</p>

        {!done && (
          <button type="button" className="duel-skip" onClick={skip}>Skip to results</button>
        )}
        {done && !reduce && (
          <button type="button" className="h2h-watch" onClick={() => setRun((value) => value + 1)}>
            Watch again
          </button>
        )}
      </div>
    </AppDialog>
  )
}
