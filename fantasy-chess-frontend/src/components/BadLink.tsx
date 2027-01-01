import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAuth } from '../contexts/AuthContext'
import { useReleaseBoot } from '../lib/bootScreen'
import { showErrorPopup } from '../lib/errorPopup'
import { cameFromAccountPage, hasPreviousPage } from '../lib/pageHistory'
import NotFound from '../pages/NotFound'

type BadLinkProps = {
  message: string
  /** False when the page exists but could not be loaded, such as a dropped connection. */
  missing?: boolean
}

/**
 * Rendered by a page that cannot open. Someone who came from another page here is sent back to it
 * with the error in a popup. Someone who opened the link directly has nowhere to go back to, so
 * they get the 404 page.
 */
export default function BadLink({ message, missing = true }: BadLinkProps) {
  const { user } = useAuth()
  const navigate = useNavigate()
  const [canLeave] = useState(hasPreviousPage)
  const left = useRef(false)
  useReleaseBoot(!canLeave)

  useEffect(() => {
    if (!canLeave || left.current) return
    left.current = true
    showErrorPopup(message)
    // Someone who just signed in should not land back on the sign-in form.
    if (user && cameFromAccountPage()) navigate('/dashboard', { replace: true })
    else navigate(-1)
  }, [canLeave, message, navigate, user])

  if (canLeave) return <div className="min-h-screen" aria-busy="true" />
  if (missing) return <NotFound />

  return (
    <div className="mx-auto flex min-h-[60vh] w-full max-w-lg flex-col items-center justify-center px-4 text-center">
      <h1 className="text-2xl font-bold text-neutral-900">{message}</h1>
      <p className="mt-2 text-neutral-600">Check your connection, then try again.</p>
      <button
        type="button"
        onClick={() => window.location.reload()}
        className="mt-6 min-h-12 rounded-lg bg-[#1e293b] px-6 font-semibold text-white"
      >
        Try again
      </button>
    </div>
  )
}
