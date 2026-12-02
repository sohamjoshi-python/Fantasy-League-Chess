import { SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2'
import { getSecretKey } from './supabaseKeys.ts'
import { configureWebPush, sendPushToUser } from './webPush.ts'

/** Email only after the user has been away longer than this. */
export const ACTIVE_WINDOW_MS = 30 * 60 * 1000

export type SiteDelivery = 'email' | 'activity' | 'notification'

export async function recipientIsActive(
  supabase: SupabaseClient,
  userId: string | undefined,
): Promise<boolean> {
  if (!userId) return false
  const { data, error } = await supabase
    .from('users')
    .select('last_active_at')
    .eq('id', userId)
    .maybeSingle()
  if (error || !data?.last_active_at) return false
  const seenAt = new Date(data.last_active_at).getTime()
  if (!Number.isFinite(seenAt)) return false
  return Date.now() - seenAt <= ACTIVE_WINDOW_MS
}

async function dispatchInboxPush(notificationId: string) {
  const base = Deno.env.get('SUPABASE_URL')
  if (!base) return
  try {
    const key = getSecretKey()
    await fetch(`${base}/functions/v1/send-inbox-push`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${key}`,
        apikey: key,
      },
      body: JSON.stringify({ notificationId }),
    })
  } catch {
    // The INSERT trigger also dispatches; a failed backup must not drop the inbox row.
  }
}

export async function insertSiteNotification(
  supabase: SupabaseClient,
  row: {
    userId: string
    leagueId?: string | null
    title: string
    message: string
    type: string
    data?: Record<string, unknown>
  },
): Promise<boolean> {
  const { data, error } = await supabase
    .from('notifications')
    .insert({
      user_id: row.userId,
      league_id: row.leagueId || null,
      title: row.title,
      message: row.message,
      type: row.type,
      is_read: false,
      data: row.data || {},
    })
    .select('id')
    .maybeSingle()
  if (error) {
    console.error('notification insert failed')
    return false
  }
  if (!data?.id) return true

  const link = typeof row.data?.link === 'string' && row.data.link.startsWith('/')
    ? row.data.link
    : row.leagueId
      ? `/league/${row.leagueId}`
      : '/dashboard'
  try {
    configureWebPush()
    await sendPushToUser(supabase, row.userId, {
      title: row.title,
      body: row.message,
      url: link,
      tag: `inbox:${data.id}`,
    })
    await supabase.from('notifications').update({ push_dispatched: true }).eq('id', data.id)
  } catch {
    await dispatchInboxPush(data.id)
  }
  return true
}
