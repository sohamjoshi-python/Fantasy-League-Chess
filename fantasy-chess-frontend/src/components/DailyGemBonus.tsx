import { useEffect, useRef, useState } from 'react'
import { useLocation } from 'react-router-dom'
import { useAuth } from '../contexts/AuthContext'
import { isAppBackgrounded, useAppResumeGeneration } from '../lib/appLifecycle'
import { useBootSettled } from '../lib/bootScreen'
import {
  addGemsOnScreen,
  claimDailyGems,
  fetchDailyGemStatus,
  readDismissedDate,
  removeGemsOnScreen,
  writeDismissedDate,
  type DailyGemStatus,
} from '../lib/dailyGems'
import { showErrorPopup } from '../lib/errorPopup'
import AppDialog from './ui/AppDialog'

// Account steps, the tutorial and live studio matches should not be interrupted.
const QUIET_PATHS = [
  '/tutorial',
  '/onboarding',
  '/signin',
  '/signup',
  '/reset-password',
  '/forgot-password',
  '/email-confirmed',
  '/auth/confirm',
]

const COLLECTED_MS = 1800
const RETRY_MS = 1500

function GemIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 64 56" className={className} aria-hidden="true" focusable="false">
      <path d="M16 2h32l14 17-30 35L2 19z" fill="#4f7ffb" />
      <path d="M16 2 2 19h18z" fill="#93b4ff" />
      <path d="M48 2l14 17H44z" fill="#3563e0" />
      <path d="M16 2h32l-4 17H20z" fill="#c7d8ff" />
      <path d="M2 19h18l12 35z" fill="#6f98ff" />
      <path d="M62 19H44L32 54z" fill="#2850c4" />
    </svg>
  )
}

export default function DailyGemBonus() {
  const { user } = useAuth()
  const userId = user?.id
  const { pathname } = useLocation()
  const booted = useBootSettled()
  const resumeGeneration = useAppResumeGeneration()
  const [bonus, setBonus] = useState<{ userId: string; status: DailyGemStatus } | null>(null)
  const [dismissedDate, setDismissedDate] = useState<string | null>(null)
  const [claimed, setClaimed] = useState(false)
  const [balance, setBalance] = useState<number | null>(null)
  const [dayCount, setDayCount] = useState(0)
  const finishTimer = useRef(0)
  // The day already collected here, so a slower status reply cannot offer it again.
  const collectedDate = useRef<string | null>(null)
  const userIdRef = useRef(userId)
  userIdRef.current = userId

  // Checked on sign-in, on return to the app, and when the Pacific day rolls over.
  useEffect(() => {
    if (!userId || isAppBackgrounded()) return
    let cancelled = false
    let resetTimer = 0
    void fetchDailyGemStatus()
      .then((status) => {
        if (cancelled || !status) return
        setDismissedDate(readDismissedDate(userId))
        if (collectedDate.current !== `${userId}:${status.date}`) {
          setBonus({ userId, status })
          setClaimed(false)
        }
        const untilReset = new Date(status.resets_at).getTime() - Date.now()
        resetTimer = window.setTimeout(() => setDayCount((n) => n + 1), Math.max(untilReset, 0) + 5000)
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
      window.clearTimeout(resetTimer)
    }
  }, [userId, resumeGeneration, dayCount])

  useEffect(() => () => window.clearTimeout(finishTimer.current), [])

  const quiet = QUIET_PATHS.includes(pathname) || pathname.startsWith('/studio')
  if (!userId || !bonus || bonus.userId !== userId || !bonus.status.available || quiet || !booted) return null

  const { amount, date } = bonus.status
  const dialogOpen = dismissedDate !== date

  const finish = () => {
    window.clearTimeout(finishTimer.current)
    setBonus((was) => (was ? { ...was, status: { ...was.status, available: false } } : was))
    setClaimed(false)
  }

  const dismiss = () => {
    if (claimed) {
      finish()
      return
    }
    writeDismissedDate(userId, date)
    setDismissedDate(date)
  }

  // The gems show up on the tap itself and the server is told in the background. It pays once
  // a day however often it is asked, so a second try is safe.
  const collect = async () => {
    const day = `${userId}:${date}`
    if (collectedDate.current === day) return
    collectedDate.current = day
    const shown = addGemsOnScreen(userId, amount)
    setBalance(shown)
    setClaimed(true)
    finishTimer.current = window.setTimeout(finish, COLLECTED_MS)

    try {
      const claim = await claimDailyGems(userId).catch(async () => {
        await new Promise((resolve) => window.setTimeout(resolve, RETRY_MS))
        return claimDailyGems(userId)
      })
      setBalance(claim.balance)
    } catch {
      collectedDate.current = null
      removeGemsOnScreen(userId, amount, shown)
      if (userIdRef.current !== userId) return
      // Bring the button back in the corner. The error popup takes the place of the bonus popup.
      window.clearTimeout(finishTimer.current)
      writeDismissedDate(userId, date)
      setDismissedDate(date)
      setClaimed(false)
      setBonus({ userId, status: bonus.status })
      showErrorPopup('Your daily gems did not go through. Please try again.')
    }
  }

  return (
    <>
      <AppDialog open={dialogOpen} onClose={dismiss} labelledBy="daily-gems-title" className="daily-gems">
        <div className="daily-gems-body">
          <GemIcon className={`daily-gems-art ${claimed ? 'is-claimed' : ''}`} />
          <h1 id="daily-gems-title" className="text-2xl font-bold text-neutral-900">
            {claimed ? `+${amount} gems` : 'Your daily gems are here'}
          </h1>
          <p className="text-neutral-700" role="status">
            {claimed
              ? balance === null ? 'Added to your account.' : `You now have ${balance.toLocaleString()} gems.`
              : `Collect ${amount} free gems today. Come back tomorrow for more.`}
          </p>
          <button
            type="button"
            onClick={collect}
            aria-disabled={claimed}
            className="mt-2 w-full min-h-12 rounded-lg bg-[#1e293b] px-4 py-3 font-semibold text-white"
          >
            {claimed ? 'Collected' : `Collect ${amount} gems`}
          </button>
          <button
            type="button"
            onClick={dismiss}
            className={`min-h-11 w-full rounded-lg bg-transparent px-4 font-semibold text-neutral-600 ${claimed ? 'invisible' : ''}`}
          >
            Maybe later
          </button>
        </div>
      </AppDialog>

      {!dialogOpen && (
        <button
          type="button"
          onClick={collect}
          aria-disabled={claimed}
          className="daily-gems-pill app-material pointer-events-auto"
        >
          <GemIcon className="h-5 w-6 shrink-0" />
          <span aria-live="polite">
            {claimed ? `+${amount} gems added` : `Collect ${amount} gems`}
          </span>
        </button>
      )}
    </>
  )
}
