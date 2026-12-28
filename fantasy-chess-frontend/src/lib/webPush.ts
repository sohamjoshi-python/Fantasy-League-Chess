import { requestPersistentStorage } from './authStorage'
import { supabase } from './supabase'
import { VAPID_PUBLIC_KEY } from './vapid'

export function canUseWebPush(): boolean {
  return typeof window !== 'undefined'
    && 'serviceWorker' in navigator
    && 'PushManager' in window
    && 'Notification' in window
}

export function isStandaloneDisplay(): boolean {
  return window.matchMedia('(display-mode: standalone)').matches
    || (navigator as Navigator & { standalone?: boolean }).standalone === true
}

export function isIos(): boolean {
  return /iphone|ipad|ipod/i.test(navigator.userAgent)
    || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
}

function urlBase64ToUint8Array(value: string): Uint8Array {
  const padding = '='.repeat((4 - (value.length % 4)) % 4)
  const base64 = (value + padding).replace(/-/g, '+').replace(/_/g, '/')
  const raw = atob(base64)
  const output = new Uint8Array(raw.length)
  for (let index = 0; index < raw.length; index += 1) output[index] = raw.charCodeAt(index)
  return output
}

export async function currentPushSubscription(): Promise<PushSubscription | null> {
  const registration = await navigator.serviceWorker.getRegistration()
  if (!registration) return null
  return registration.pushManager.getSubscription()
}

export async function savePushSubscription(userId: string, subscription: PushSubscription): Promise<void> {
  const json = subscription.toJSON()
  const { error } = await supabase.from('push_subscriptions').upsert(
    {
      user_id: userId,
      endpoint: subscription.endpoint,
      p256dh: json.keys?.p256dh,
      auth: json.keys?.auth,
      updated_at: new Date().toISOString(),
    },
    { onConflict: 'endpoint' },
  )
  if (error) throw error
}

export async function enablePushNotifications(userId: string): Promise<void> {
  await requestPersistentStorage()
  const registration = await navigator.serviceWorker.register('/sw.js')
  await navigator.serviceWorker.ready
  const permission = await Notification.requestPermission()
  if (permission !== 'granted') {
    throw new Error('Notifications are blocked. Allow them in the browser settings, then try again.')
  }

  await bindPushSubscription(userId, registration)
}

/** Re-attach this device to the signed-in user so lock-screen alerts survive app close. */
export async function keepPushAlive(userId: string): Promise<void> {
  if (!canUseWebPush()) return
  await requestPersistentStorage()
  const registration = await navigator.serviceWorker.register('/sw.js').catch(() => null)
  if (!registration) return
  await navigator.serviceWorker.ready.catch(() => null)
  if (Notification.permission !== 'granted') return
  await bindPushSubscription(userId, registration)
}

async function bindPushSubscription(userId: string, registration: ServiceWorkerRegistration): Promise<void> {
  const { data: { user } } = await supabase.auth.getUser()
  if (!user || user.id !== userId) return

  let subscription = await registration.pushManager.getSubscription()
  if (!subscription) {
    subscription = await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(VAPID_PUBLIC_KEY) as BufferSource,
    })
  }
  await savePushSubscription(user.id, subscription)
}

export async function replayMissedInboxPush(): Promise<void> {
  const since = new Date(Date.now() - 48 * 60 * 60 * 1000).toISOString()
  const { data, error } = await supabase
    .from('notifications')
    .select('id')
    .eq('push_dispatched', false)
    .eq('is_read', false)
    .gte('created_at', since)
    .limit(20)
  if (error || !data?.length) return
  await Promise.all(
    data.map((row) =>
      supabase.functions.invoke('send-inbox-push', { body: { notificationId: row.id } }).catch(() => undefined),
    ),
  )
}

export async function showInboxAlert(alert: {
  title: string
  body: string
  url?: string
  tag?: string
}): Promise<void> {
  if (!canUseWebPush() || Notification.permission !== 'granted') return
  // Background alerts come from the push service worker. A hidden page should
  // not post another notification or keep the PWA active.
  const { isAppBackgrounded } = await import('./appLifecycle')
  if (isAppBackgrounded()) return
  const registration = await navigator.serviceWorker.ready.catch(() => null)
  if (!registration) return
  const options: NotificationOptions & { renotify?: boolean } = {
    body: alert.body,
    icon: '/icons/icon-192.png',
    badge: '/icons/icon-192.png',
    tag: alert.tag || 'fantasy-league-chess',
    renotify: true,
    data: { url: alert.url || '/dashboard' },
  }
  await registration.showNotification(alert.title || 'Fantasy League Chess', options)
}

export async function disablePushNotifications(userId: string): Promise<void> {
  const registration = await navigator.serviceWorker.getRegistration()
  const subscription = await registration?.pushManager.getSubscription()
  if (subscription) {
    await supabase
      .from('push_subscriptions')
      .delete()
      .eq('user_id', userId)
      .eq('endpoint', subscription.endpoint)
    await subscription.unsubscribe()
  }
}
