const JOIN_CODE_PATTERN = /^[A-Z0-9]{6}$/

export function normalizeJoinCode(value: string): string {
  return value.trim().toUpperCase()
}

export function isJoinCode(value: string): boolean {
  return JOIN_CODE_PATTERN.test(normalizeJoinCode(value))
}

export function leagueJoinPath(code: string): string {
  return `/join/${normalizeJoinCode(code)}`
}

export function leagueJoinUrl(code: string): string {
  if (typeof window === 'undefined') return leagueJoinPath(code)
  return `${window.location.origin}${leagueJoinPath(code)}`
}

/** Only allow a return path that opens one league invite. */
export function safeJoinNext(value: string | null): string | null {
  if (!value) return null
  try {
    const url = new URL(value, window.location.origin)
    if (url.origin !== window.location.origin) return null
    if (url.pathname === '/join-league') return '/join-league'
    const match = url.pathname.match(/^\/join\/([A-Za-z0-9]{6})$/)
    if (!match || !isJoinCode(match[1])) return null
    return leagueJoinPath(match[1])
  } catch {
    return null
  }
}

function safeStudioNext(value: string | null): string | null {
  if (!value) return null
  try {
    const url = new URL(value, window.location.origin)
    if (url.origin !== window.location.origin) return null
    if (url.pathname === '/studio') return '/studio'
    const match = url.pathname.match(/^\/studio\/([A-Za-z0-9]{8})$/)
    if (!match) return null
    return `/studio/${match[1].toUpperCase()}`
  } catch {
    return null
  }
}

/** League invite or private table — never an open redirect. */
export function safeReturnPath(value: string | null): string | null {
  return safeJoinNext(value) ?? safeStudioNext(value)
}

export const PENDING_JOIN_KEY = 'flc:join-next'

export function rememberJoinPath(path: string) {
  const next = safeReturnPath(path)
  if (!next) return
  sessionStorage.setItem(PENDING_JOIN_KEY, next)
}

export function takePendingJoinPath(): string | null {
  const next = safeReturnPath(sessionStorage.getItem(PENDING_JOIN_KEY))
  if (next) sessionStorage.removeItem(PENDING_JOIN_KEY)
  return next
}

export function peekPendingJoinPath(): string | null {
  return safeReturnPath(sessionStorage.getItem(PENDING_JOIN_KEY))
}
