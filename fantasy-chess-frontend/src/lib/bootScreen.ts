import { useEffect } from 'react'

let settled = false

/** Hide the first-paint splash once the screen the user is opening is ready. */
export function markAppReady() {
  if (settled) return
  settled = true
  document.getElementById('boot')?.remove()
}

export function useReleaseBoot(ready: boolean) {
  useEffect(() => {
    if (ready) markAppReady()
  }, [ready])
}
