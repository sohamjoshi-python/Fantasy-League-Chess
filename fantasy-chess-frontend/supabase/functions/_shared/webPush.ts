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
): Promise<{ sent: number; removed: number }> {
  const expired: string[] = []
  let sent = 0

  for (const subscription of subscriptions) {
    try {
      await webpush.sendNotification(
        {
          endpoint: subscription.endpoint,
          keys: { p256dh: subscription.p256dh, auth: subscription.auth },
        },
        JSON.stringify({
          title: payload.title,
          body: payload.body,
          url: payload.url || '/dashboard',
          tag: payload.tag,
        }),
      )
      sent += 1
    } catch (error: any) {
      const status = error?.statusCode
      if (status === 404 || status === 410) expired.push(subscription.id)
      else console.error('web push send failed')
    }
  }

  if (expired.length > 0) {
    await supabase.from('push_subscriptions').delete().in('id', expired)
  }

  return { sent, removed: expired.length }
}

export async function sendPushToUser(
  supabase: SupabaseClient,
  userId: string,
  payload: PushPayload,
): Promise<{ sent: number; removed: number }> {
  const { data, error } = await supabase
    .from('push_subscriptions')
    .select('id, endpoint, p256dh, auth')
    .eq('user_id', userId)
  if (error) throw error
  return sendPushToSubscriptions(supabase, data || [], payload)
}
