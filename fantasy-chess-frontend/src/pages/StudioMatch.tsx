import { FormEvent, useEffect, useId, useMemo, useRef, useState } from 'react'
import Confetti from 'react-confetti'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { Copy, Info } from 'lucide-react'
import { useAuth } from '../contexts/AuthContext'
import PlayerDetailModal from '../components/PlayerDetailModal'
import { publicErrorMessage } from '../lib/publicError'
import {
  STUDIO_AWARD_SECONDS,
  STUDIO_BID_SECONDS,
  STUDIO_LINEUP_SIZE,
  STUDIO_STARTING_BUDGET,
  copyStudioText,
  fetchStudioPlayers,
  formatStudioMoney,
  installStudioNoIndex,
  isStudioCode,
  remainingMs,
  studioCancelLobby,
  studioCreateGame,
  studioAvatarUrl,
  studioDisplayName,
  studioInitials,
  studioJoinGame,
  studioPlayerTitle,
  studioMatchPath,
  studioMatchUrl,
  studioPlaceBid,
  studioStartGame,
  studioStartNextRound,
  studioTick,
  type StudioGame,
} from '../lib/studio'
import type { ChessPlayer } from '../types'
import { supabase } from '../lib/supabase'
import { useReleaseBoot } from '../lib/bootScreen'
import { isAppBackgrounded, useAppResumeGeneration } from '../lib/appLifecycle'

function playerById(players: ChessPlayer[], id: string | null | undefined) {
  if (!id) return null
  return players.find((player) => player.id === id) || null
}

function parseBidInput(raw: string) {
  const trimmed = raw.trim()
  if (trimmed === '' || trimmed === '-' || trimmed === '−') return null
  if (!/^-?\d+$/.test(trimmed)) return NaN
  return Number(trimmed)
}

function modalPlayer(player: ChessPlayer): ChessPlayer {
  return {
    ...player,
    username: player.username || player.name,
    name: studioDisplayName(player.name),
    title: studioPlayerTitle(player.name, player.title) || undefined,
  }
}

function StudioFace({
  handle,
  size,
  priority,
}: {
  handle: string
  size: 'hero' | 'seat'
  priority?: boolean
}) {
  const src = studioAvatarUrl(handle)
  const [failed, setFailed] = useState(!src)
  const px = size === 'hero' ? 88 : 32

  if (failed || !src) {
    return (
      <span className={`studio-face studio-face--${size} studio-face--fallback`} aria-hidden="true">
        {studioInitials(handle)}
      </span>
    )
  }

  return (
    <img
      className={`studio-face studio-face--${size}`}
      src={src}
      alt=""
      width={px}
      height={px}
      decoding="async"
      fetchPriority={priority ? 'high' : 'low'}
      loading={priority ? 'eager' : 'lazy'}
      data-handle={handle.toLowerCase()}
      onError={() => setFailed(true)}
    />
  )
}

function Bench({
  title,
  budget,
  ids,
  players,
  you,
  highlightId,
  onPlayerClick,
}: {
  title: string
  budget: number
  ids: string[]
  players: ChessPlayer[]
  you?: boolean
  highlightId?: string | null
  onPlayerClick?: (player: ChessPlayer) => void
}) {
  const seats = ids.slice(0, STUDIO_LINEUP_SIZE)
  return (
    <section className={`rounded-2xl border p-4 ${you ? 'border-royalBlue/30 bg-white' : 'border-neutral-200 bg-neutral-50'}`}>
      <div className="flex items-baseline justify-between gap-2">
        <h2 className="font-semibold text-neutral-900">{title}</h2>
        <p className="text-sm text-neutral-600">{seats.length}/{STUDIO_LINEUP_SIZE} · {formatStudioMoney(budget)} left</p>
      </div>
      <ol className="mt-3 grid grid-cols-1 gap-2">
        {Array.from({ length: STUDIO_LINEUP_SIZE }, (_, index) => {
          const id = seats[index]
          const player = playerById(players, id)
          const landing = Boolean(id && highlightId && id === highlightId)
          return (
            <li
              key={id || `empty-${index}`}
              className={`min-h-11 rounded-lg border px-3 py-2 text-sm ${
                player
                  ? `studio-chip border-royalBlue/20 bg-white font-medium text-neutral-900${landing ? ' studio-chip--landing' : ''}`
                  : 'border-dashed border-neutral-300 text-neutral-400'
              }`}
            >
              {player ? (
                <button
                  type="button"
                  onClick={() => onPlayerClick?.(player)}
                  className="flex w-full items-center gap-2 text-left font-medium text-neutral-900"
                >
                  <StudioFace handle={player.name} size="seat" />
                  <span>{studioDisplayName(player.name)}</span>
                </button>
              ) : (
                `Seat ${index + 1}`
              )}
            </li>
          )
        })}
      </ol>
    </section>
  )
}

export default function StudioMatch() {
  const { code = '' } = useParams()
  const navigate = useNavigate()
  const { user, loading: authLoading } = useAuth()
  const resumeGeneration = useAppResumeGeneration()
  const timerLabelId = useId()
  const bidHintId = useId()
  const copyTipId = useId()
  const bidInputId = useId()
  const validCode = isStudioCode(code)

  const [game, setGame] = useState<StudioGame | null>(null)
  const [players, setPlayers] = useState<ChessPlayer[]>([])
  const [loading, setLoading] = useState(true)
  useReleaseBoot(!((authLoading || loading) && !game))
  const [error, setError] = useState('')
  const [bidText, setBidText] = useState('')
  const [bidError, setBidError] = useState('')
  const [now, setNow] = useState(() => Date.now())
  const [statsPlayer, setStatsPlayer] = useState<ChessPlayer | null>(null)
  const [copied, setCopied] = useState(false)
  const [busy, setBusy] = useState(false)
  const [creating, setCreating] = useState(false)
  const ticking = useRef(false)
  const seenRound = useRef<string>('')
  const gameRefHasRow = useRef(false)

  useEffect(() => installStudioNoIndex(), [])

  useEffect(() => {
    if (isAppBackgrounded()) return
    const timer = window.setInterval(() => setNow(Date.now()), 100)
    return () => window.clearInterval(timer)
  }, [resumeGeneration])

  useEffect(() => {
    if (authLoading || !validCode) return
    let cancelled = false
    setLoading((was) => (gameRefHasRow.current ? was : true))
    setError('')
    studioJoinGame(code)
      .then((row) => {
        if (!cancelled) setGame(row)
      })
      .catch((err) => {
        if (!cancelled) {
          setGame(null)
          setError(publicErrorMessage(err, 'This invite is no longer open.'))
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [authLoading, user?.id, validCode, code])

  useEffect(() => {
    if (!game) return
    const ids = [
      ...game.player_order,
      ...game.host_player_ids,
      ...game.guest_player_ids,
      game.current_player_id || '',
    ]
    let cancelled = false
    fetchStudioPlayers(ids)
      .then((rows) => {
        if (!cancelled) setPlayers(rows)
      })
      .catch(() => {
        if (!cancelled) setPlayers([])
      })
    return () => {
      cancelled = true
    }
  }, [game?.id, game?.host_player_ids?.join(','), game?.guest_player_ids?.join(','), game?.current_player_id])

  useEffect(() => {
    gameRefHasRow.current = Boolean(game)
  }, [game])

  useEffect(() => {
    if (!game?.id || isAppBackgrounded()) return
    const refresh = () => {
      studioJoinGame(game.code).then(setGame).catch(() => {})
    }
    const channel = user?.id
      ? supabase
          .channel(`studio-game-${game.id}`)
          .on(
            'postgres_changes',
            { event: '*', schema: 'public', table: 'studio_games', filter: `id=eq.${game.id}` },
            refresh,
          )
          .subscribe()
      : null
    const poll = window.setInterval(refresh, user?.id ? 2500 : 800)
    return () => {
      if (channel) supabase.removeChannel(channel)
      window.clearInterval(poll)
    }
  }, [game?.id, game?.code, user?.id, resumeGeneration])

  const msLeft = remainingMs(game?.phase_ends_at || null, now)
  const secondsLeft = Math.ceil(msLeft / 1000)

  useEffect(() => {
    if (!game) return
    const bothLocked = game.phase === 'bidding' && game.host_has_bid && game.guest_has_bid
    if (game.phase !== 'bidding' && game.phase !== 'awarding') return
    if (!bothLocked && msLeft > 0) return
    if (ticking.current) return
    ticking.current = true
    studioTick(game.id, game.code)
      .then(setGame)
      .catch(() => {})
      .finally(() => {
        ticking.current = false
      })
  }, [game, msLeft])

  useEffect(() => {
    if (!game) return
    const key = `${game.round_index}:${game.current_player_id || ''}`
    if (key !== seenRound.current) {
      seenRound.current = key
      setBidText(game.my_bid == null ? '' : String(game.my_bid))
      setBidError('')
      setStatsPlayer(null)
    }
  }, [game])

  const current = playerById(players, game?.current_player_id)
  const myBudget = game ? (game.is_host ? game.host_budget : game.guest_budget) : STUDIO_STARTING_BUDGET
  const theirBudget = game ? (game.is_host ? game.guest_budget : game.host_budget) : STUDIO_STARTING_BUDGET
  const myIds = game ? (game.is_host ? game.host_player_ids : game.guest_player_ids) : []
  const theirIds = game ? (game.is_host ? game.guest_player_ids : game.host_player_ids) : []
  const opponentName = game
    ? (game.is_host ? game.guest_username : game.host_username) || 'Opponent'
    : 'Opponent'
  const myName = game
    ? (game.is_host ? game.host_username : game.guest_username) || 'You'
    : 'You'
  const mySeatId = game ? (game.is_host ? game.host_id : game.guest_id) : null
  const iWonPlayer = Boolean(game?.reveal_winner_id && mySeatId && game.reveal_winner_id === mySeatId)
  const myReveal = game ? (game.is_host ? game.reveal_host_bid : game.reveal_guest_bid) : null
  const theirReveal = game ? (game.is_host ? game.reveal_guest_bid : game.reveal_host_bid) : null
  const scores = game?.scores
  const myTotal = scores ? (game.is_host ? scores.host_total : scores.guest_total) : 0
  const theirTotal = scores ? (game.is_host ? scores.guest_total : scores.host_total) : 0
  const iWonMatch = myTotal > theirTotal
  const matchTie = scores != null && myTotal === theirTotal
  const myLineupFull = myIds.length >= STUDIO_LINEUP_SIZE
  const timerMax = game?.phase === 'awarding' ? STUDIO_AWARD_SECONDS * 1000 : STUDIO_BID_SECONDS * 1000
  const nextIsFinal = myIds.length + theirIds.length >= STUDIO_LINEUP_SIZE * 2
  const timerValue = Math.min(timerMax, msLeft)
  const awardingToYou = Boolean(
    game?.phase === 'awarding' && game.reveal_winner_id && mySeatId && game.reveal_winner_id === mySeatId,
  )

  const reduceMotion = useMemo(
    () => typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches,
    [],
  )

  const submitBid = async (event: FormEvent) => {
    event.preventDefault()
    if (!game) return
    const amount = parseBidInput(bidText)
    if (amount == null || Number.isNaN(amount)) {
      setBidError('Enter a whole dollar amount. Negatives are allowed.')
      return
    }
    if (myIds.length >= STUDIO_LINEUP_SIZE) {
      setBidError('Your lineup is full.')
      return
    }
    if (amount > myBudget) {
      setBidError(`You only have ${formatStudioMoney(myBudget)} left.`)
      return
    }
    setBusy(true)
    setBidError('')
    try {
      setGame(await studioPlaceBid(game.id, amount, game.code))
    } catch (err) {
      setBidError(publicErrorMessage(err, 'Could not lock that bid.'))
    } finally {
      setBusy(false)
    }
  }

  const startNextRound = async () => {
    if (!game) return
    setBusy(true)
    setError('')
    try {
      setGame(await studioStartNextRound(game.id))
    } catch (err) {
      setError(publicErrorMessage(err, 'Could not start the next round.'))
    } finally {
      setBusy(false)
    }
  }

  const startMatch = async () => {
    if (!game) return
    setBusy(true)
    setError('')
    try {
      setGame(await studioStartGame(game.id))
    } catch (err) {
      setError(publicErrorMessage(err, 'Could not start the match.'))
    } finally {
      setBusy(false)
    }
  }

  const copyInvite = async () => {
    if (!game) return
    try {
      await copyStudioText(studioMatchUrl(game.code))
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1600)
    } catch {
      setError('Could not copy the invite link.')
    }
  }

  const cancelMatch = async () => {
    if (!game) return
    setBusy(true)
    try {
      await studioCancelLobby(game.id)
      navigate('/studio')
    } catch (err) {
      setError(publicErrorMessage(err, 'Could not cancel this match.'))
    } finally {
      setBusy(false)
    }
  }

  const anotherMatch = async () => {
    setCreating(true)
    setError('')
    try {
      const next = await studioCreateGame()
      navigate(studioMatchPath(next.code))
    } catch (err) {
      setError(publicErrorMessage(err, 'Could not create another match.'))
    } finally {
      setCreating(false)
    }
  }

  if (!validCode) {
    return (
      <div className="mx-auto w-full max-w-lg px-4 py-16 text-center">
        <h1 className="text-2xl font-bold text-neutral-900">This invite is no longer open.</h1>
      </div>
    )
  }

  if ((authLoading || loading) && !game) {
    return (
      <div className="flex min-h-[40vh] items-center justify-center">
        <div className="h-12 w-12 animate-spin rounded-full border-b-2 border-royalBlue" />
      </div>
    )
  }

  if (!game) {
    return (
      <div className="mx-auto w-full max-w-lg px-4 py-16 text-center">
        <h1 className="text-2xl font-bold text-neutral-900">This invite is no longer open.</h1>
        {error ? <p className="mt-3 text-neutral-600">{error}</p> : null}
      </div>
    )
  }

  return (
    <div className="studio-table mx-auto w-full max-w-6xl px-4 py-6 sm:px-6">
      {error ? (
        <p className="mb-4 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800" role="alert">
          {error}
        </p>
      ) : null}

      {game.phase === 'lobby' ? (
        <section className="mx-auto max-w-xl rounded-2xl border border-royalBlue/20 bg-white p-6 text-center shadow-sm">
          <p className="text-xs font-semibold uppercase tracking-[0.22em] text-royalBlue">Seat reserved</p>
          <h1 className="mt-2 text-3xl font-bold text-neutral-900">
            {game.guest_id ? 'Both players are in' : 'Waiting for your opponent'}
          </h1>
          <p className="mt-2 text-neutral-600">
            {game.is_host
              ? 'Share the invite. When they join, start the auction together.'
              : `You’re in against ${game.host_username || 'the host'}. The auction starts when they are ready.`}
          </p>
          {game.is_host ? (
            <div className="mt-6 space-y-3">
              <button type="button" onClick={copyInvite} className="inline-flex w-full items-center justify-center gap-2 rounded-lg border border-neutral-300 px-4 py-3 font-medium">
                <Copy className="h-4 w-4" aria-hidden="true" />
                Copy invite link
              </button>
              <p id={copyTipId} className="min-h-5 text-sm text-green-700" role="status">
                {copied ? 'Invite copied.' : ''}
              </p>
              <button
                type="button"
                onClick={startMatch}
                disabled={busy || !game.guest_id}
                className="w-full rounded-lg bg-royalBlue px-4 py-3 font-semibold text-white disabled:opacity-50"
              >
                Start auction
              </button>
              <button type="button" onClick={cancelMatch} disabled={busy} className="w-full py-2 text-sm text-neutral-600">
                Cancel match
              </button>
            </div>
          ) : (
            <p className="mt-6 text-sm text-neutral-500">Hang tight — the board appears for both of you at once.</p>
          )}
        </section>
      ) : null}

      {game.phase === 'bidding' || game.phase === 'revealed' || game.phase === 'awarding' ? (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,16rem)_minmax(0,1fr)_minmax(0,16rem)] lg:items-start">
          <div className="order-2 lg:order-1">
            <Bench
              title={opponentName}
              budget={theirBudget}
              ids={theirIds}
              players={players}
              highlightId={game.phase === 'awarding' ? game.current_player_id : null}
              onPlayerClick={setStatsPlayer}
            />
          </div>

          <div className="order-1 lg:order-2">
            <div className="mb-3 flex items-center justify-between gap-3 text-sm text-neutral-600">
              <span>Player {game.round_index + 1} of {game.round_total}</span>
              <span>{formatStudioMoney(myBudget)} remaining</span>
            </div>

            {current ? (
              <article
                key={`${current.id}-${game.round_index}`}
                className="studio-player-card rounded-3xl border border-royalBlue/20 bg-white p-6 text-center shadow-sm"
              >
                <p className="text-xs font-semibold uppercase tracking-[0.22em] text-royalBlue">
                  {game.phase === 'awarding' ? 'Remainder' : 'On the clock'}
                </p>
                <div className="mt-4 flex items-center justify-center gap-3 sm:gap-4">
                  <StudioFace handle={current.name} size="hero" priority />
                  <div className="min-w-0 text-left">
                    <h1 className="text-2xl font-bold tracking-tight text-neutral-900 sm:text-4xl">
                      <button
                        type="button"
                        onClick={() => setStatsPlayer(current)}
                        className="hover:text-royalBlue"
                      >
                        {studioDisplayName(current.name)}
                      </button>
                    </h1>
                    <p className="mt-1 text-neutral-600">
                      {[studioPlayerTitle(current.name, current.title), current.elo]
                        .filter((part) => part != null && part !== '')
                        .join(' · ')}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setStatsPlayer(current)}
                  className="mt-4 inline-flex items-center gap-2 rounded-lg border border-neutral-300 px-4 py-2 text-sm font-medium"
                >
                  <Info className="h-4 w-4" aria-hidden="true" />
                  View stats
                </button>

                {game.phase !== 'revealed' ? (
                  <div className="mt-6">
                    <label htmlFor={timerLabelId} className="sr-only">
                      {game.phase === 'bidding' ? 'Seconds left to bid' : 'Seconds until the next remainder player'}
                    </label>
                    <progress
                      id={timerLabelId}
                      className={`studio-timer ${secondsLeft <= 5 ? 'studio-timer--low' : ''}`}
                      max={timerMax}
                      value={timerValue}
                    />
                    <p className="mt-2 font-mono text-2xl font-semibold tabular-nums text-neutral-900">
                      {Math.max(secondsLeft, 0)}s
                    </p>
                  </div>
                ) : null}

                {game.phase === 'awarding' ? (
                  <p className="mt-6 text-base font-medium text-neutral-800" role="status">
                    {awardingToYou
                      ? `${studioDisplayName(current.name)} joins your lineup.`
                      : `${studioDisplayName(current.name)} goes to ${opponentName}.`}
                  </p>
                ) : game.phase === 'bidding' ? (
                  <form onSubmit={submitBid} className="mt-6 text-left">
                    <label htmlFor={bidInputId} className="block text-sm font-medium text-neutral-800">
                      Your bid
                    </label>
                    <p id={bidHintId} className="mb-2 mt-1 text-sm text-neutral-600">
                      Highest bid pays that amount. A negative bid pays you if you win.
                    </p>
                    <div className="flex flex-col gap-3 sm:flex-row">
                      <input
                        id={bidInputId}
                        name="bid"
                        type="text"
                        inputMode="decimal"
                        autoComplete="off"
                        enterKeyHint="done"
                        value={bidText}
                        disabled={myLineupFull}
                        onChange={(event) => {
                          setBidText(event.target.value)
                          if (bidError) setBidError('')
                        }}
                        aria-describedby={bidHintId}
                        aria-invalid={bidError ? true : undefined}
                        className="min-h-11 flex-1 rounded-lg border border-neutral-300 px-3 py-2 text-lg"
                        placeholder="0"
                      />
                      <button
                        type="submit"
                        disabled={busy || myLineupFull}
                        className="rounded-lg bg-royalBlue px-5 py-3 font-semibold text-white disabled:opacity-50"
                      >
                        {myLineupFull ? 'Lineup full' : game.my_bid == null ? 'Lock bid' : 'Update bid'}
                      </button>
                    </div>
                    {bidError ? (
                      <p className="mt-2 text-sm text-red-700" role="alert">{bidError}</p>
                    ) : (
                      <p className="mt-2 text-sm text-neutral-500" role="status">
                        {game.my_bid == null
                          ? ((game.is_host ? game.guest_has_bid : game.host_has_bid) ? `${opponentName} has bid.` : 'Bids stay hidden until time is up.')
                          : `Bid locked at ${formatStudioMoney(game.my_bid)}. You can change it until the clock hits zero.`}
                      </p>
                    )}
                  </form>
                ) : (
                  <div className="studio-bid-reveal mt-6 grid grid-cols-2 gap-3">
                    <div className={`rounded-xl p-4 ${iWonPlayer ? 'bg-green-50' : 'bg-neutral-50'}`}>
                      <p className="text-xs uppercase tracking-wide text-neutral-500">You</p>
                      <p className="text-2xl font-bold">{myReveal == null ? '—' : formatStudioMoney(myReveal)}</p>
                    </div>
                    <div className={`rounded-xl p-4 ${!iWonPlayer ? 'bg-green-50' : 'bg-neutral-50'}`}>
                      <p className="text-xs uppercase tracking-wide text-neutral-500">{opponentName}</p>
                      <p className="text-2xl font-bold">{theirReveal == null ? '—' : formatStudioMoney(theirReveal)}</p>
                    </div>
                    <p className="col-span-2 text-sm font-medium text-neutral-800" role="status">
                      {iWonPlayer
                        ? `${studioDisplayName(current.name)} is yours${(myReveal || 0) < 0 ? `, and you collect ${formatStudioMoney(Math.abs(myReveal || 0))}` : myReveal ? ` for ${formatStudioMoney(myReveal)}` : ''}.`
                        : `${opponentName} takes ${studioDisplayName(current.name)}.`}
                    </p>
                    {game.is_host ? (
                      <button
                        type="button"
                        onClick={startNextRound}
                        disabled={busy}
                        className="col-span-2 mt-1 rounded-lg bg-royalBlue px-5 py-3 font-semibold text-white disabled:opacity-50"
                      >
                        {busy ? 'Starting…' : nextIsFinal ? 'Show final' : 'Start next round'}
                      </button>
                    ) : (
                      <p className="col-span-2 text-sm text-neutral-500">
                        {nextIsFinal
                          ? 'Waiting for the host to show the final.'
                          : 'Waiting for the host to start the next round.'}
                      </p>
                    )}
                  </div>
                )}
              </article>
            ) : (
              <div className="rounded-3xl border border-neutral-200 bg-white p-10 text-center text-neutral-500">
                Revealing the next player…
              </div>
            )}
          </div>

          <div className="order-3">
            <Bench
              title="You"
              budget={myBudget}
              ids={myIds}
              players={players}
              you
              highlightId={game.phase === 'awarding' ? game.current_player_id : null}
              onPlayerClick={setStatsPlayer}
            />
          </div>
        </div>
      ) : null}

      {game.phase === 'done' && scores ? (
        <>
          {iWonMatch && !reduceMotion ? (
            <Confetti
              className="pointer-events-none"
              recycle={false}
              numberOfPieces={120}
              gravity={0.16}
              colors={['#fbbf24', '#4f7ffb', '#ffffff', '#f59e0b']}
            />
          ) : null}
          <section className="studio-finale" aria-live="polite">
            <header className="studio-finale-lead">
              <p className="studio-finale-kicker">Final</p>
              <h1 className={`studio-finale-title${iWonMatch ? ' studio-finale-title--win' : ''}`}>
                {matchTie ? (
                  'Draw'
                ) : (
                  <>
                    {iWonMatch ? myName : opponentName} wins
                    {iWonMatch ? <span className="studio-finale-you">(You)</span> : null}
                  </>
                )}
              </h1>
            </header>

            <div className="studio-finale-support">
              <div className="studio-finale-lineups">
                <div>
                  <h2>You</h2>
                  <ul>
                    {myIds.map((id) => {
                      const player = playerById(players, id)
                      return (
                        <li key={id} className="flex items-center gap-2">
                          {player ? <StudioFace handle={player.name} size="seat" /> : null}
                          <span>{player ? studioDisplayName(player.name) : '—'}</span>
                        </li>
                      )
                    })}
                  </ul>
                </div>
                <div>
                  <h2>{opponentName}</h2>
                  <ul>
                    {theirIds.map((id) => {
                      const player = playerById(players, id)
                      return (
                        <li key={id} className="flex items-center gap-2">
                          {player ? <StudioFace handle={player.name} size="seat" /> : null}
                          <span>{player ? studioDisplayName(player.name) : '—'}</span>
                        </li>
                      )
                    })}
                  </ul>
                </div>
              </div>

              {game.is_host ? (
                <div className="studio-finale-actions">
                  <button
                    type="button"
                    onClick={anotherMatch}
                    disabled={creating}
                    className="rounded-xl bg-white px-5 py-3 font-semibold text-neutral-900 disabled:opacity-50"
                  >
                    {creating ? 'Creating…' : 'New match'}
                  </button>
                  <Link to="/studio" className="text-sm font-medium text-white/60">
                    Back to lobby
                  </Link>
                </div>
              ) : (
                <p className="mt-8 text-sm text-white/50">Waiting on the host if they want another game.</p>
              )}
            </div>
          </section>
        </>
      ) : null}

      {statsPlayer ? (
        <PlayerDetailModal
          player={modalPlayer(statsPlayer)}
          onClose={() => setStatsPlayer(null)}
          historyInNewTab
        />
      ) : null}
    </div>
  )
}
