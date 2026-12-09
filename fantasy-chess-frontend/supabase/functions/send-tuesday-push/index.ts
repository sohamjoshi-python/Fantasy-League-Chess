import { serve } from 'https://deno.land/std@0.168.0/http/server.ts'
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'
import { getSecretKey } from '../_shared/supabaseKeys.ts'
import { denied, identifyCaller } from '../_shared/callerAuth.ts'
import { GENERIC_ERROR, logServerError } from '../_shared/publicError.ts'
import { dispatchInboxPush } from '../_shared/siteNotification.ts'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}

const REMINDER = {
  title: 'Lineups lock tonight',
  body: 'Titled Tuesday is tomorrow. Check your lineup before Tuesday starts (US Eastern). It locks then, even if you already set one.',
  url: '/dashboard',
}

function addDays(isoDate: string, days: number) {
  const [year, month, day] = isoDate.split('-').map(Number)
  const date = new Date(Date.UTC(year, (month || 1) - 1, day || 1))
  date.setUTCDate(date.getUTCDate() + days)
  return date.toISOString().slice(0, 10)
}

function easternNow(now = new Date()) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      timeZone: 'America/New_York',
      weekday: 'short',
      hour: 'numeric',
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(now).map((part) => [part.type, part.value]),
  )
  return {
    weekday: String(parts.weekday),
    hour: Number(parts.hour),
    date: `${parts.year}-${parts.month}-${parts.day}`,
  }
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  })
}

serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })

  try {
    const supabase = createClient(Deno.env.get('SUPABASE_URL')!, getSecretKey())
    const caller = await identifyCaller(req, supabase)
    if (caller.kind !== 'service') return denied(corsHeaders)

    const body = req.method === 'POST' ? await req.json().catch(() => ({})) : {}
    const when = easternNow()
    // GitHub's Monday-night cron often arrives hours late, on Tuesday morning.
    // The on-time slot is Monday 8pm Eastern. A Tuesday run is that same reminder.
    const reminderDate = body.force
      ? when.date
      : when.weekday === 'Mon' && when.hour >= 20
        ? when.date
        : when.weekday === 'Tue'
          ? addDays(when.date, -1)
          : null
    if (!reminderDate) {
      return json({ success: true, skipped: true, reason: 'not_monday_night_window', ...when })
    }

    if (!body.force) {
      const { data: already, error: alreadyError } = await supabase
        .from('push_reminder_sends')
        .select('sent_on')
        .eq('kind', 'tuesday_lineup')
        .eq('sent_on', reminderDate)
        .maybeSingle()
      if (alreadyError) throw alreadyError
      if (already) return json({ success: true, skipped: true, reason: 'already_sent', date: reminderDate })
    }

    const reminder = when.weekday === 'Tue'
      ? {
          title: 'Lineups are locked',
          body: 'Titled Tuesday is today. Your lineup is locked for this week (US Eastern).',
          url: '/dashboard',
        }
      : REMINDER

    const tomorrow = addDays(when.date, 1)
    const seasonThrough = when.weekday === 'Tue' ? when.date : tomorrow
    const { data: leagues, error: leagueError } = await supabase
      .from('leagues')
      .select('member_ids, start_date, end_date')
      .lte('start_date', seasonThrough)
      .gte('end_date', when.date)
    if (leagueError) throw leagueError

    const memberIds = [...new Set(
      (leagues || []).flatMap((league) => (Array.isArray(league.member_ids) ? league.member_ids : [])),
    )].filter((id) => typeof id === 'string' && id.length > 0)

    const userIds: string[] = []
    for (let index = 0; index < memberIds.length; index += 200) {
      const chunk = memberIds.slice(index, index + 200)
      const { data: users, error: userError } = await supabase.from('users').select('id').in('id', chunk)
      if (userError) throw userError
      for (const user of users || []) userIds.push(user.id)
    }

    const insertedIds: string[] = []
    for (let index = 0; index < userIds.length; index += 100) {
      const chunk = userIds.slice(index, index + 100)
      const { data: inserted, error: inboxError } = await supabase
        .from('notifications')
        .insert(chunk.map((userId) => ({
          user_id: userId,
          title: reminder.title,
          message: reminder.body,
          type: 'lineup_reminder',
          is_read: false,
          push_dispatched: false,
          data: { link: reminder.url, source: 'send-tuesday-push' },
        })))
        .select('id')
      if (inboxError) throw inboxError
      for (const row of inserted || []) {
        if (row.id) insertedIds.push(row.id)
      }
    }

    let sent = 0
    for (const notificationId of insertedIds) {
      await dispatchInboxPush(notificationId)
      sent += 1
    }

    if (!body.force) {
      const { error: logError } = await supabase.from('push_reminder_sends').upsert({
        kind: 'tuesday_lineup',
        sent_on: reminderDate,
        sent_count: sent,
      })
      if (logError) throw logError
    }

    return json({ success: true, reminded: userIds.length, dispatched: sent, date: reminderDate })
  } catch (error) {
    logServerError('send-tuesday-push', error)
    return json({ success: false, error: GENERIC_ERROR }, 500)
  }
})
