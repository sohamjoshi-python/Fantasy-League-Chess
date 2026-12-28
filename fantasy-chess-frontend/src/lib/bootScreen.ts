import { useEffect, useState } from 'react'

let settled = false
const listeners = new Set<() => void>()

/** Hide the first-paint splash once the screen the user is opening is ready. */
export function markAppReady() {
  if (settled) return
  settled = true
  document.getElementById('boot')?.remove()
  listeners.forEach((listener) => listener())
}

export function useReleaseBoot(ready: boolean) {
  useEffect(() => {
    if (ready) markAppReady()
  }, [ready])
}

/** False while the splash is up. Modals render above it, so they wait for this. */
export function useBootSettled(): boolean {
  const [ready, setReady] = useState(settled)
  useEffect(() => {
    const sync = () => setReady(settled)
    listeners.add(sync)
    sync()
    return () => {
      listeners.delete(sync)
    }
  }, [])
  return ready
}
