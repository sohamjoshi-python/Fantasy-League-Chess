import { serve } from 'https://deno.land/std@0.168.0/http/server.ts'
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'
import { getSecretKey } from '../_shared/supabaseKeys.ts'
import { denied, identifyCaller, isPublishableRequest } from '../_shared/callerAuth.ts'
import { GENERIC_ERROR, logServerError } from '../_shared/publicError.ts'
import { configureWebPush, sendPushToUser } from '../_shared/webPush.ts'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  })
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })

  try {
    const supabase = createClient(Deno.env.get('SUPABASE_URL')!, getSecretKey())
    const caller = await identifyCaller(req, supabase)
    const body = req.method === 'POST' ? await req.json().catch(() => ({})) : {}
    const notificationId = typeof body.notificationId === 'string' ? body.notificationId : ''

    if (!UUID.test(notificationId)) {
      return caller.kind === 'service' ? json({ success: false, error: 'Missing notificationId.' }, 400) : denied(corsHeaders)
    }

    if (caller.kind === 'anonymous' && !isPublishableRequest(req)) return denied(corsHeaders)

    const claim = () => {
      let query = supabase
        .from('notifications')
        .update({ push_dispatched: true })
        .eq('id', notificationId)
        .eq('push_dispatched', false)
      if (caller.kind === 'user') query = query.eq('user_id', caller.id)
      return query.select('id, user_id, title, message, type, league_id, data, created_at').maybeSingle()
    }

    let { data: claimed, error: claimError } = await claim()
    if (claimError) throw claimError
    if (!claimed) {
      await new Promise((resolve) => setTimeout(resolve, 400))
      ;({ data: claimed, error: claimError } = await claim())
      if (claimError) throw claimError
    }
    if (!claimed) return json({ success: true, skipped: true, reason: 'already_sent_or_missing' })

    const link = typeof claimed.data?.link === 'string' && claimed.data.link.startsWith('/')
      ? claimed.data.link
      : claimed.league_id
        ? `/league/${claimed.league_id}`
        : '/dashboard'

    try {
      configureWebPush()
      const result = await sendPushToUser(supabase, claimed.user_id, {
        title: claimed.title || 'Fantasy League Chess',
        body: claimed.message || 'You have a new update.',
        url: link,
        tag: `inbox:${claimed.id}`,
      })

      // The claim already marked this row sent. Put it back when every device
      // rejected the push so a later open can try again.
      if (result.sent === 0 && result.failed > 0) {
        await supabase.from('notifications').update({ push_dispatched: false }).eq('id', claimed.id)
      }

      return json({ success: true, ...result, notificationId: claimed.id })
    } catch (error) {
      await supabase.from('notifications').update({ push_dispatched: false }).eq('id', claimed.id)
      throw error
    }
  } catch (error) {
    logServerError('send-inbox-push', error)
    return json({ success: false, error: GENERIC_ERROR }, 500)
  }
})
