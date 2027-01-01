const ACCOUNT_PATHS = new Set([
  '/signin',
  '/signup',
  '/reset-password',
  '/forgot-password',
  '/email-confirmed',
  '/auth/confirm',
])

let currentPath: string | null = null
let previousPath: string | null = null

export function recordPage(path: string) {
  if (path === currentPath) return
  previousPath = currentPath
  currentPath = path
}

/** True when the back button would stay on this site. React Router numbers its history entries. */
export function hasPreviousPage() {
  const index = (window.history.state as { idx?: number } | null)?.idx
  return typeof index === 'number' && index > 0
}

/** Going back to a sign-in form makes no sense once someone is signed in. */
export function cameFromAccountPage() {
  return previousPath !== null && ACCOUNT_PATHS.has(previousPath)
}
