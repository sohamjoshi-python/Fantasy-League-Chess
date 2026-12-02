import type { EmailOtpType, SupabaseClient } from '@supabase/supabase-js'

const OTP_TYPES = new Set<EmailOtpType>([
  'signup',
  'invite',
  'magiclink',
  'recovery',
  'email_change',
  'email',
])

let inFlight: Promise<void> | null = null
let consumedKey = ''

function otpTypeFrom(value: string | null): EmailOtpType | null {
  if (!value) return 'email'
  return OTP_TYPES.has(value as EmailOtpType) ? (value as EmailOtpType) : null
}

function readAuthParams() {
  const url = new URL(window.location.href)
  const hashParams = new URLSearchParams(url.hash.replace(/^#/, ''))
  const tokenHash = url.searchParams.get('token_hash') || hashParams.get('token_hash')
  const type = otpTypeFrom(url.searchParams.get('type') || hashParams.get('type'))
  return { url, tokenHash, type }
}

function stripAuthParams(url: URL) {
  url.searchParams.delete('token_hash')
  url.searchParams.delete('type')
  const hashParams = new URLSearchParams(url.hash.replace(/^#/, ''))
  if (hashParams.has('token_hash') || hashParams.has('type')) {
    hashParams.delete('token_hash')
    hashParams.delete('type')
    url.hash = hashParams.toString() ? `#${hashParams}` : ''
  }
  window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}${url.hash}`)
}

/**
 * PKCE confirmation / recovery links land on the app with token_hash in the
 * query string. supabase-js does not exchange that by itself — verifyOtp does.
 */
export function consumeAuthRedirect(client: SupabaseClient): Promise<void> {
  if (typeof window === 'undefined') return Promise.resolve()
  const { tokenHash, type } = readAuthParams()
  if (!tokenHash || !type) return Promise.resolve()

  const key = `${type}:${tokenHash}`
  if (consumedKey === key) return Promise.resolve()
  if (inFlight) return inFlight

  inFlight = (async () => {
    const { error } = await client.auth.verifyOtp({ token_hash: tokenHash, type })
    consumedKey = key
    stripAuthParams(new URL(window.location.href))
    if (error) {
      console.error('Email link verification failed:', error.message)
    }
  })().finally(() => {
    inFlight = null
  })

  return inFlight
}
