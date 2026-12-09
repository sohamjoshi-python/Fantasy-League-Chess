import { SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2'
import webpush from 'npm:web-push@3.6.7'

export type PushPayload = {
  title: string
  body: string
  url?: string
  tag?: string
}

type SubscriptionRow = {
  id: string
  endpoint: string
  p256dh: string
  auth: string
}

const SITE_ORIGIN = 'https://fantasyleaguechess.com'

// iOS shows this without waking the service worker. Chrome still reads title/body.
function notificationBody(payload: PushPayload): string {
  const path = payload.url && payload.url.startsWith('/') ? payload.url : '/dashboard'
  const tag = payload.tag || 'fantasy-league-chess'
  return JSON.stringify({
    web_push: 8030,
    title: payload.title,
    body: payload.body,
    url: path,
    tag,
    notification: {
      title: payload.title,
      body: payload.body,
      navigate: `${SITE_ORIGIN}${path}`,
      tag,
      lang: 'en-US',
      dir: 'auto',
      data: { url: path },
    },
  })
}

export function configureWebPush() {
  const publicKey = Deno.env.get('VAPID_PUBLIC_KEY')
  const privateKey = Deno.env.get('VAPID_PRIVATE_KEY')
  if (!publicKey || !privateKey) throw new Error('Missing VAPID keys.')
  webpush.setVapidDetails(
    Deno.env.get('VAPID_SUBJECT') || 'mailto:soham@fantasyleaguechess.com',
    publicKey,
    privateKey,
  )
}

export async function sendPushToSubscriptions(
  supabase: SupabaseClient,
  subscriptions: SubscriptionRow[],
  payload: PushPayload,
): Promise<{ sent: number; removed: number; failed: number }> {
  const expired: string[] = []
  let sent = 0
  let failed = 0

  for (const subscription of subscriptions) {
    try {
      await webpush.sendNotification(
        {
          endpoint: subscription.endpoint,
          keys: { p256dh: subscription.p256dh, auth: subscription.auth },
        },
        notificationBody(payload),
        { TTL: 60 * 60 * 24, urgency: 'high' },
      )
      sent += 1
    } catch (error: any) {
      const status = error?.statusCode
      if (status === 404 || status === 410) expired.push(subscription.id)
      else {
        failed += 1
        console.error('web push send failed')
      }
    }
  }

  if (expired.length > 0) {
    await supabase.from('push_subscriptions').delete().in('id', expired)
  }

  return { sent, removed: expired.length, failed }
}

export async function sendPushToUser(
  supabase: SupabaseClient,
  userId: string,
  payload: PushPayload,
): Promise<{ sent: number; removed: number; failed: number }> {
  const { data, error } = await supabase
    .from('push_subscriptions')
    .select('id, endpoint, p256dh, auth')
    .eq('user_id', userId)
  if (error) throw error
  return sendPushToSubscriptions(supabase, data || [], payload)
}
