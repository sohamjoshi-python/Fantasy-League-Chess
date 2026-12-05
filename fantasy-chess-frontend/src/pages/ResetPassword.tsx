import React, { useState, useEffect } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { Eye, EyeOff, CheckCircle, Mail } from 'lucide-react'
import logo from '../assets/fantasy-league-chess-logo-updated.png'
import { supabase } from '../lib/supabase'
import { consumeAuthRedirect } from '../lib/consumeAuthRedirect'
import { requestPasswordReset } from '../lib/authErrors'
import { publicErrorMessage } from '../lib/publicError'

const ResetPassword: React.FC = () => {
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [showConfirmPassword, setShowConfirmPassword] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState(false)
  const [canSetPassword, setCanSetPassword] = useState(false)
  const [checkingSession, setCheckingSession] = useState(true)
  const [email, setEmail] = useState('')
  const [resetEmailSent, setResetEmailSent] = useState(false)

  const navigate = useNavigate()
  const [searchParams] = useSearchParams()

  useEffect(() => {
    const prefill = searchParams.get('email')
    if (prefill) setEmail(prefill)
  }, [searchParams])

  useEffect(() => {
    let cancelled = false

    const hashParams = new URLSearchParams(window.location.hash.replace(/^#/, ''))
    const queryParams = new URLSearchParams(window.location.search)
    const hadAuthError = Boolean(
      hashParams.get('error') || queryParams.get('error') || hashParams.get('error_description')
    )
    const errorDescription = (
      hashParams.get('error_description') || queryParams.get('error_description') || ''
    ).replace(/\+/g, ' ')

    async function validateResetLink() {
      try {
        await consumeAuthRedirect(supabase)
        if (cancelled) return

        const { data: { session }, error: sessionError } = await supabase.auth.getSession()
        if (cancelled) return

        if (sessionError || !session?.user) {
          setCanSetPassword(false)
          if (hadAuthError) {
            setError(publicErrorMessage(errorDescription, 'This link is invalid or has expired. Request a new one below.'))
            window.history.replaceState(null, '', window.location.pathname)
          }
        } else {
          setCanSetPassword(true)
          setError('')
        }
      } catch {
        if (!cancelled) {
          setCanSetPassword(false)
          setError('Could not open this reset link. Request a new one below.')
        }
      } finally {
        if (!cancelled) setCheckingSession(false)
      }
    }

    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === 'PASSWORD_RECOVERY' && session?.user) {
        setCanSetPassword(true)
        setCheckingSession(false)
        setError('')
      }
    })

    validateResetLink()

    return () => {
      cancelled = true
      subscription.unsubscribe()
    }
  }, [])

  const handleSetPassword = async (e: React.FormEvent) => {
    e.preventDefault()
    setError('')
    setLoading(true)

    if (password !== confirmPassword) {
      setError('Passwords do not match')
      setLoading(false)
      return
    }

    if (password.length < 6) {
      setError('Password must be at least 6 characters long')
      setLoading(false)
      return
    }

    try {
      const { error: updateError } = await supabase.auth.updateUser({
        password: password
      })

      if (updateError) throw updateError

      await supabase.auth.signOut()

      setSuccess(true)
      setTimeout(() => {
        navigate('/signin')
      }, 2500)
    } catch (err: unknown) {
      setError(publicErrorMessage(err, 'Failed to reset password'))
    } finally {
      setLoading(false)
    }
  }

  const handleRequestReset = async (e: React.FormEvent) => {
    e.preventDefault()
    setError('')
    setLoading(true)

    if (!email.trim()) {
      setError('Please enter your email address')
      setLoading(false)
      return
    }

    try {
      await requestPasswordReset(email)
      setResetEmailSent(true)
    } catch (err: unknown) {
      setError(publicErrorMessage(err, 'Failed to send reset email'))
    } finally {
      setLoading(false)
    }
  }

  if (checkingSession) {
    return (
      <div className="min-h-screen bg-white flex items-center justify-center">
        <div className="animate-spin rounded-full h-32 w-32 border-b-2 border-royalBlue"></div>
      </div>
    )
  }

  if (success) {
    return (
      <div className="min-h-screen bg-white flex items-center justify-center py-10">
        <div className="max-w-md w-full mx-auto px-4">
          <div className="text-center">
            <div className="w-20 h-20 mx-auto mb-4 bg-white rounded-full p-0 shadow-lg border-2 border-royalBlue">
              <img src={logo} alt="Logo" className="w-full h-full object-contain" />
            </div>
            <CheckCircle className="w-16 h-16 mx-auto mb-4 text-green-500" />
            <h2 className="text-2xl font-bold text-neutral-900 mb-2">Password Reset Successful!</h2>
            <p className="text-neutral-700 mb-4">
              Your password has been successfully changed.
            </p>
            <p className="text-sm text-neutral-600">
              Redirecting to sign in...
            </p>
          </div>
        </div>
      </div>
    )
  }

  if (canSetPassword) {
    return (
      <div className="min-h-screen bg-white py-10">
        <div className="max-w-md mx-auto px-4">
          <div className="text-center mb-8">
            <div className="w-20 h-20 mx-auto mb-4 bg-white rounded-full p-0 shadow-lg border-2 border-royalBlue">
              <img src={logo} alt="Logo" className="w-full h-full object-contain" />
            </div>
            <h1 className="text-3xl font-extrabold text-neutral-900 mb-2 font-serif drop-shadow">Reset Your Password</h1>
            <p className="text-neutral-700">Enter your new password below</p>
          </div>

          <div className="bg-white rounded-xl shadow-lg p-6 border-2 border-royalBlue">
            <form onSubmit={handleSetPassword} className="space-y-6">
              <div>
                <label htmlFor="password" className="block text-sm font-medium text-neutral-900 mb-2">
                  New Password
                </label>
                <div className="relative">
                  <input
                    type={showPassword ? 'text' : 'password'}
                    id="password"
                    name="new-password"
                    autoComplete="new-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className="w-full px-4 py-3 pr-12 border border-gray-300 rounded-lg focus:ring-2 focus:ring-royalBlue focus:border-transparent transition-colors"
                    placeholder="Enter your new password"
                    minLength={6}
                    required
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword(!showPassword)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    className="absolute right-3 top-1/2 transform -translate-y-1/2 text-gray-500 hover:text-gray-700 min-h-11 min-w-11"
                  >
                    {showPassword ? <EyeOff className="w-5 h-5" /> : <Eye className="w-5 h-5" />}
                  </button>
                </div>
                <p className="text-xs text-gray-600 mt-1">Must be at least 6 characters long</p>
              </div>

              <div>
                <label htmlFor="confirmPassword" className="block text-sm font-medium text-neutral-900 mb-2">
                  Confirm New Password
                </label>
                <div className="relative">
                  <input
                    type={showConfirmPassword ? 'text' : 'password'}
                    id="confirmPassword"
                    name="confirm-password"
                    autoComplete="new-password"
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    className="w-full px-4 py-3 pr-12 border border-gray-300 rounded-lg focus:ring-2 focus:ring-royalBlue focus:border-transparent transition-colors"
                    placeholder="Confirm your new password"
                    minLength={6}
                    required
                  />
                  <button
                    type="button"
                    onClick={() => setShowConfirmPassword(!showConfirmPassword)}
                    aria-label={showConfirmPassword ? 'Hide password' : 'Show password'}
                    className="absolute right-3 top-1/2 transform -translate-y-1/2 text-gray-500 hover:text-gray-700 min-h-11 min-w-11"
                  >
                    {showConfirmPassword ? <EyeOff className="w-5 h-5" /> : <Eye className="w-5 h-5" />}
                  </button>
                </div>
              </div>

              {error && (
                <div className="p-3 bg-red-100 border border-red-400 text-red-700 rounded-lg" role="alert">
                  {error}
                </div>
              )}

              <button
                type="submit"
                disabled={loading}
                className="w-full py-3 bg-royalBlue hover:bg-blue-700 disabled:bg-gray-400 text-white font-semibold rounded-lg shadow-lg transition-all duration-200"
              >
                {loading ? 'Resetting Password...' : 'Reset Password'}
              </button>
            </form>

            <div className="mt-6 text-center">
              <Link to="/signin" className="text-neutral-700 hover:text-neutral-900">
                Back to Sign In
              </Link>
            </div>
          </div>
        </div>
      </div>
    )
  }

  if (resetEmailSent) {
    return (
      <div className="min-h-screen bg-white flex items-center justify-center py-10">
        <div className="max-w-md w-full mx-auto px-4">
          <div className="text-center">
            <div className="w-20 h-20 mx-auto mb-4 bg-white rounded-full p-0 shadow-lg border-2 border-royalBlue">
              <img src={logo} alt="Logo" className="w-full h-full object-contain" />
            </div>
            <Mail className="w-16 h-16 mx-auto mb-4 text-blue-500" />
            <h2 className="text-2xl font-bold text-neutral-900 mb-2">Check Your Email</h2>
            <p className="text-neutral-700 mb-4">
              If an account exists for <strong>{email}</strong>, we sent a password reset link.
              Open it on this device within an hour.
            </p>
            <div className="flex flex-col gap-3">
              <button
                type="button"
                onClick={() => {
                  setResetEmailSent(false)
                  setError('')
                }}
                className="px-6 py-3 bg-royalBlue hover:bg-blue-700 text-white font-semibold rounded-lg shadow-lg transition-all duration-200"
              >
                Send another link
              </button>
              <Link to="/signin" className="text-royalBlue hover:text-blue-700 font-semibold">
                Back to Sign In
              </Link>
            </div>
          </div>
        </div>
      </div>
    )
  }

  return (
    <div className="min-h-screen bg-white py-10">
      <div className="max-w-md mx-auto px-4">
        <div className="text-center mb-8">
          <div className="w-20 h-20 mx-auto mb-4 bg-white rounded-full p-0 shadow-lg border-2 border-royalBlue">
            <img src={logo} alt="Logo" className="w-full h-full object-contain" />
          </div>
          <h1 className="text-3xl font-extrabold text-neutral-900 mb-2 font-serif drop-shadow">Reset Password</h1>
          <p className="text-neutral-700">Enter your email and we’ll send a reset link</p>
        </div>

        <div className="bg-white rounded-xl shadow-lg p-6 border-2 border-royalBlue">
          <form onSubmit={handleRequestReset} className="space-y-6">
            <div>
              <label htmlFor="reset-email" className="block text-sm font-medium text-neutral-900 mb-2">
                Email Address
              </label>
              <input
                type="email"
                id="reset-email"
                name="email"
                autoComplete="username"
                spellCheck={false}
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="w-full px-4 py-3 border border-gray-300 rounded-lg focus:ring-2 focus:ring-royalBlue focus:border-transparent transition-colors"
                placeholder="Enter your email"
                required
              />
            </div>

            {error && (
              <div className="p-3 bg-red-100 border border-red-400 text-red-700 rounded-lg" role="alert">
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={loading}
              className="w-full py-3 bg-royalBlue hover:bg-blue-700 disabled:bg-gray-400 text-white font-semibold rounded-lg shadow-lg transition-all duration-200"
            >
              {loading ? 'Sending...' : 'Send Reset Link'}
            </button>
          </form>

          <div className="mt-6 text-center">
            <Link to="/signin" className="text-royalBlue hover:text-blue-700 font-semibold">
              Back to Sign In
            </Link>
          </div>
        </div>
      </div>
    </div>
  )
}

export default ResetPassword
