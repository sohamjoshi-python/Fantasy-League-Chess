import { useEffect, useState } from 'react'
import { useLocation } from 'react-router-dom'
import { useAuth } from '../contexts/AuthContext'
import {
  canUseWebPush,
  disablePushNotifications,
  enablePushNotifications,
  isIos,
  isStandaloneDisplay,
  keepPushAlive,
} from '../lib/webPush'

const INSTALL_DISMISS_KEY = 'flc-pwa-install-dismissed'
const REMINDER_DISMISS_KEY = 'flc-pwa-reminder-dismissed'

export default function PwaSetup() {
  const { user } = useAuth()
  const location = useLocation()
  const [standalone, setStandalone] = useState(false)
  const [installDismissed, setInstallDismissed] = useState(
    () => localStorage.getItem(INSTALL_DISMISS_KEY) === '1',
  )
  const [reminderDismissed, setReminderDismissed] = useState(
    () => localStorage.getItem(REMINDER_DISMISS_KEY) === '1',
  )
  const [subscribed, setSubscribed] = useState(false)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')

  useEffect(() => {
    setStandalone(isStandaloneDisplay())

    const onInstalled = () => setStandalone(true)
    window.addEventListener('appinstalled', onInstalled)
    return () => window.removeEventListener('appinstalled', onInstalled)
  }, [])

  useEffect(() => {
    if (!user || !canUseWebPush()) return
    let cancelled = false
    const sync = () => {
      void keepPushAlive(user.id)
        .then(() => {
          if (!cancelled && Notification.permission === 'granted') setSubscribed(true)
        })
        .catch(() => undefined)
    }
    sync()
    const onVisible = () => {
      if (document.visibilityState === 'visible') sync()
    }
    window.addEventListener('pageshow', sync)
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      cancelled = true
      window.removeEventListener('pageshow', sync)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [user?.id])

  if (location.pathname === '/tutorial') return null

  const ios = typeof navigator !== 'undefined' && isIos()
  const permission = typeof Notification !== 'undefined' ? Notification.permission : 'denied'
  const showInstall = !standalone && !installDismissed && ios
  const showReminder = Boolean(user) && canUseWebPush() && (!ios || standalone)
    && !(reminderDismissed && permission !== 'default')
  if (!showInstall && !showReminder) return null

  const dismissInstall = () => {
    localStorage.setItem(INSTALL_DISMISS_KEY, '1')
    setInstallDismissed(true)
  }

  const dismissReminder = () => {
    localStorage.setItem(REMINDER_DISMISS_KEY, '1')
    setReminderDismissed(true)
  }

  const enableReminder = async () => {
    if (!user) return
    setBusy(true)
    setMessage('')
    try {
      await enablePushNotifications(user.id)
      setSubscribed(true)
      setMessage('Notifications are on. The same updates as the bell will also reach your lock screen, plus a Monday lineup reminder.')
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Could not turn on reminders.')
    } finally {
      setBusy(false)
    }
  }

  const disableReminder = async () => {
    if (!user) return
    setBusy(true)
    try {
      await disablePushNotifications(user.id)
      setSubscribed(false)
      setMessage('App notifications are off.')
    } catch {
      setMessage('Could not turn off reminders.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="fixed inset-x-0 bottom-0 z-40 px-3 pb-[max(0.75rem,env(safe-area-inset-bottom,0px))] pointer-events-none">
      <div className="app-material pointer-events-auto mx-auto max-w-lg rounded-xl border-2 border-gold p-4 shadow-2xl">
        {showInstall && (
          <div className={showReminder ? 'mb-4' : ''}>
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="font-semibold text-neutral-900">Add Fantasy League Chess to your home screen</p>
                <p className="mt-1 text-sm text-neutral-600">
                  It opens full screen, with the app icon, and no browser bar.
                </p>
              </div>
              <button type="button" onClick={dismissInstall} className="min-h-11 min-w-11 text-neutral-500" aria-label="Dismiss">
                ✕
              </button>
            </div>
            <p className="mt-3 text-sm text-neutral-700">
              On iPhone, tap the Share button, then <span className="font-semibold">Add to Home Screen</span>.
            </p>
          </div>
        )}

        {showReminder && (
          <div>
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="font-semibold text-neutral-900">App notifications</p>
                <p className="mt-1 text-sm text-neutral-600">
                  Lock-screen alerts for the same updates as the bell, plus a Monday lineup reminder before Titled Tuesday.
                </p>
              </div>
              {!showInstall && (
                <button type="button" onClick={dismissReminder} className="min-h-11 min-w-11 text-neutral-500" aria-label="Dismiss reminder">
                  ✕
                </button>
              )}
            </div>
            {subscribed ? (
              <button
                type="button"
                onClick={disableReminder}
                disabled={busy}
                className="mt-3 w-full min-h-12 rounded-lg border-2 border-royalBlue px-4 py-3 font-semibold text-royalBlue disabled:opacity-60"
              >
                Turn off notifications
              </button>
            ) : (
              <button
                type="button"
                onClick={enableReminder}
                disabled={busy}
                className="mt-3 w-full min-h-12 rounded-lg bg-[#1e293b] px-4 py-3 font-semibold text-white disabled:opacity-60"
              >
                {busy ? 'Turning on...' : 'Turn on notifications'}
              </button>
            )}
            {message && <p className="mt-2 text-sm text-neutral-700">{message}</p>}
          </div>
        )}
      </div>
    </div>
  )
}
