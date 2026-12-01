import { useEffect, useId, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { Copy, Plus, Trophy, Users } from 'lucide-react'
import { useAuth } from '../contexts/AuthContext'
import { publicErrorMessage } from '../lib/publicError'
import { prefetchUser } from '../lib/viewCache'
import {
  copyStudioText,
  installStudioNoIndex,
  isStudioHostUsername,
  studioCancelLobby,
  studioCreateGame,
  studioListGames,
  studioMatchPath,
  studioMatchUrl,
  type StudioGame,
} from '../lib/studio'

function NotFound() {
  return (
    <div className="mx-auto w-full max-w-lg px-4 py-16 text-center">
      <h1 className="text-2xl font-bold text-neutral-900">Page not found</h1>
      <p className="mt-2 text-neutral-600">This page does not exist.</p>
      <Link to="/dashboard" className="mt-6 inline-flex font-semibold text-royalBlue">
        Back to dashboard
      </Link>
    </div>
  )
}

export default function StudioLobby() {
  const { user, loading: authLoading } = useAuth()
  const navigate = useNavigate()
  const copyTipId = useId()
  const [allowed, setAllowed] = useState<boolean | null>(null)
  const [games, setGames] = useState<StudioGame[]>([])
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [copied, setCopied] = useState(false)

  useEffect(() => installStudioNoIndex(), [])

  useEffect(() => {
    if (authLoading) return
    if (!user) {
      setAllowed(false)
      setLoading(false)
      return
    }
    let cancelled = false
    prefetchUser(user.id).then((profile) => {
      if (cancelled) return
      const ok = isStudioHostUsername(profile?.username)
      setAllowed(ok)
      if (!ok) setLoading(false)
    })
    return () => {
      cancelled = true
    }
  }, [authLoading, user?.id])

  useEffect(() => {
    if (!allowed) return
    let cancelled = false
    studioListGames()
      .then((rows) => {
        if (!cancelled) setGames(rows)
      })
      .catch((err) => {
        if (!cancelled) setError(publicErrorMessage(err, 'Could not load matches.'))
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [allowed])

  const live = games.find((game) => game.phase !== 'done')
  const finished = games.filter((game) => game.phase === 'done')

  const createMatch = async () => {
    setBusy(true)
    setError('')
    try {
      const game = await studioCreateGame()
      setGames((current) => [game, ...current.filter((row) => row.id !== game.id)])
      navigate(studioMatchPath(game.code))
    } catch (err) {
      setError(publicErrorMessage(err, 'Could not create a match.'))
    } finally {
      setBusy(false)
    }
  }

  const copyInvite = async () => {
    if (!live) return
    try {
      await copyStudioText(studioMatchUrl(live.code))
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1600)
    } catch {
      setError('Could not copy the invite link.')
    }
  }

  const cancelLive = async () => {
    if (!live) return
    setBusy(true)
    setError('')
    try {
      await studioCancelLobby(live.id)
      setGames((current) => current.filter((row) => row.id !== live.id))
    } catch (err) {
      setError(publicErrorMessage(err, 'Could not cancel this match.'))
    } finally {
      setBusy(false)
    }
  }

  if (authLoading || allowed === null || (allowed && loading)) {
    return (
      <div className="flex min-h-[40vh] items-center justify-center">
        <div className="h-12 w-12 animate-spin rounded-full border-b-2 border-royalBlue" />
      </div>
    )
  }

  if (!user) {
    return (
      <div className="mx-auto w-full max-w-lg px-4 py-16 text-center">
        <h1 className="text-2xl font-bold text-neutral-900">Sign in to continue</h1>
        <div className="mt-6 space-y-3">
          <Link
            to={`/signin?next=${encodeURIComponent('/studio')}`}
            className="block w-full rounded-lg bg-royalBlue px-6 py-3 font-medium text-white"
          >
            Sign in
          </Link>
          <Link
            to={`/signup?next=${encodeURIComponent('/studio')}`}
            className="block w-full rounded-lg border-2 border-royalBlue px-6 py-3 font-medium text-royalBlue"
          >
            Create account
          </Link>
        </div>
      </div>
    )
  }

  if (!allowed) return <NotFound />

  return (
    <div className="mx-auto w-full max-w-3xl px-4 py-8 sm:px-6">
      <header className="studio-hero">
        <p className="text-xs font-semibold uppercase tracking-[0.22em] text-royalBlue">Private table</p>
        <h1 className="mt-2 text-3xl font-bold tracking-tight text-neutral-900">Blind auction</h1>
        <p className="mt-2 max-w-xl text-neutral-600">
          Ten players. Thirty seconds each. Highest bid takes them — even if the bid is negative.
          First to a five-player lineup, then last month’s Titled Tuesdays decide it.
        </p>
      </header>

      {error ? (
        <p className="mt-4 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800" role="alert">
          {error}
        </p>
      ) : null}

      {live ? (
        <section className="mt-8 rounded-2xl border border-royalBlue/20 bg-white p-5 shadow-sm">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="text-lg font-semibold text-neutral-900">Current match</h2>
              <p className="text-sm text-neutral-600">
                {live.guest_username
                  ? `Waiting with ${live.guest_username}`
                  : 'Share the invite. They join, then you start.'}
              </p>
            </div>
            <span className="rounded-full bg-blue-50 px-3 py-1 text-sm font-medium text-royalBlue">
              {live.phase === 'lobby' ? 'Lobby' : 'Live'}
            </span>
          </div>
          <div className="mt-4 flex flex-col gap-3 sm:flex-row">
            <button
              type="button"
              onClick={() => navigate(studioMatchPath(live.code))}
              className="inline-flex items-center justify-center rounded-lg bg-royalBlue px-4 py-3 font-semibold text-white"
            >
              Open table
            </button>
            {live.phase === 'lobby' ? (
              <>
                <button
                  type="button"
                  onClick={copyInvite}
                  className="inline-flex items-center justify-center gap-2 rounded-lg border border-neutral-300 px-4 py-3 font-medium text-neutral-800"
                >
                  <Copy className="h-4 w-4" aria-hidden="true" />
                  Copy invite
                </button>
                <button
                  type="button"
                  onClick={cancelLive}
                  disabled={busy}
                  className="inline-flex items-center justify-center rounded-lg px-4 py-3 font-medium text-neutral-600"
                >
                  Cancel
                </button>
              </>
            ) : null}
          </div>
          <p id={copyTipId} className="mt-2 min-h-5 text-sm text-green-700" role="status">
            {copied ? 'Invite copied.' : ''}
          </p>
        </section>
      ) : (
        <section className="mt-8">
          <button
            type="button"
            onClick={createMatch}
            disabled={busy}
            className="inline-flex items-center gap-2 rounded-xl bg-royalBlue px-5 py-3 font-semibold text-white"
          >
            <Plus className="h-5 w-5" aria-hidden="true" />
            {busy ? 'Creating…' : 'New match'}
          </button>
        </section>
      )}

      <section className="mt-10">
        <h2 className="flex items-center gap-2 text-lg font-semibold text-neutral-900">
          <Trophy className="h-5 w-5 text-gold" aria-hidden="true" />
          Past matches
        </h2>
        {finished.length === 0 ? (
          <p className="mt-3 text-sm text-neutral-600">Finished games will land here.</p>
        ) : (
          <ul className="mt-4 space-y-3">
            {finished.map((game) => {
              const you = game.scores?.host_total ?? 0
              const them = game.scores?.guest_total ?? 0
              const opponent = game.guest_username || 'Opponent'
              return (
                <li key={game.id}>
                  <Link
                    to={studioMatchPath(game.code)}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-neutral-200 bg-white px-4 py-3"
                  >
                    <span className="inline-flex items-center gap-2 font-medium text-neutral-900">
                      <Users className="h-4 w-4 text-neutral-500" aria-hidden="true" />
                      vs {opponent}
                    </span>
                    <span className="text-sm text-neutral-600">
                      {you.toFixed(1)} you · {them.toFixed(1)} them
                    </span>
                  </Link>
                </li>
              )
            })}
          </ul>
        )}
      </section>
    </div>
  )
}
