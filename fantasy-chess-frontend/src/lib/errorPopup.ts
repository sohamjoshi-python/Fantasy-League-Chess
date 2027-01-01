import { useSyncExternalStore } from 'react'

type ErrorPopupState = { open: boolean; message: string }

let state: ErrorPopupState = { open: false, message: '' }
const listeners = new Set<() => void>()

function update(next: ErrorPopupState) {
  state = next
  listeners.forEach((listener) => listener())
}

/** Shows an error over whatever page is on screen. It stays up through navigation until dismissed. */
export function showErrorPopup(message: string) {
  if (message) update({ open: true, message })
}

export function closeErrorPopup() {
  // The message is kept so the text does not vanish before the popup does.
  if (state.open) update({ ...state, open: false })
}

export function useErrorPopupState() {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    () => state,
  )
}
