import { AlertCircle } from 'lucide-react'
import { useBootSettled } from '../lib/bootScreen'
import { closeErrorPopup, useErrorPopupState } from '../lib/errorPopup'
import AppDialog from './ui/AppDialog'

export default function ErrorPopup() {
  const { open, message } = useErrorPopupState()
  const booted = useBootSettled()

  return (
    <AppDialog open={open && booted} onClose={closeErrorPopup} labelledBy="error-popup-message" className="error-popup">
      <div className="error-popup-body">
        <AlertCircle className="h-10 w-10 text-gold" aria-hidden="true" />
        <h1 id="error-popup-message" className="text-lg font-semibold text-neutral-900">{message}</h1>
        <button
          type="button"
          onClick={closeErrorPopup}
          className="mt-2 w-full min-h-12 rounded-lg bg-[#1e293b] px-4 py-3 font-semibold text-white"
        >
          Got it
        </button>
      </div>
    </AppDialog>
  )
}
