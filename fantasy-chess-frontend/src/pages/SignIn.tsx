import React, { useState, useEffect } from 'react'
import { useNavigate, Link, useSearchParams } from 'react-router-dom'
import { useAuth } from '../contexts/AuthContext'
import { ArrowLeft, Eye, EyeOff, CheckCircle } from 'lucide-react'
import logo from '../assets/fantasy-league-chess-logo-updated.png'
import { getBrandName } from '../utils/browserDetection'
import { publicErrorMessage } from '../lib/publicError'
import { safeReturnPath } from '../lib/leagueJoinLink'

const SignIn: React.FC = () => {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState(false)
  const [needsConfirmation, setNeedsConfirmation] = useState(false)
  const [resendNote, setResendNote] = useState('')

  const { signIn, resendConfirmation } = useAuth()
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const nextPath = safeReturnPath(searchParams.get('next'))

  // Check for error in URL hash (from expired/invalid reset links)
  useEffect(() => {
    const hash = window.location.hash
    if (hash) {
      const params = new URLSearchParams(hash.substring(1))
      const errorParam = params.get('error')
      const errorDescription = params.get('error_description')
      
      if (errorParam === 'access_denied' && errorDescription) {
        const message = errorDescription.replace(/\+/g, ' ')
        setError(publicErrorMessage(message, 'This link is invalid or has expired.'))
        // Clear the hash from URL
        window.history.replaceState(null, '', window.location.pathname)
      }
    }
  }, [])

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError('')
    setLoading(true)

    try {
      setNeedsConfirmation(false)
      setResendNote('')
      await signIn(email, password)
      setSuccess(true)
      setTimeout(() => {
        navigate(nextPath || '/dashboard')
      }, 1000)
    } catch (error: any) {
      const message = publicErrorMessage(error, 'Failed to sign in')
      setError(message)
      setNeedsConfirmation(/not confirmed/i.test(error?.message || message))
    } finally {
      setLoading(false)
    }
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
            <h2 className="text-2xl font-bold text-neutral-900 mb-2">Welcome Back!</h2>
            <p className="text-neutral-700 mb-4">
              {nextPath ? 'Taking you to the league invite...' : 'Redirecting to your dashboard...'}
            </p>
          </div>
        </div>
      </div>
    )
  }

  return (
    <div className="min-h-screen bg-white py-10">
      <div className="max-w-md mx-auto px-4">
        {/* Header */}
        <div className="text-center mb-8">
          <div className="w-20 h-20 mx-auto mb-4 bg-white rounded-full p-0 shadow-lg border-2 border-royalBlue">
            <img src={logo} alt="Logo" className="w-full h-full object-contain" />
          </div>
          <h1 className="text-3xl font-extrabold text-neutral-900 mb-2 font-serif drop-shadow">Sign In</h1>
          <p className="text-neutral-700">Welcome back to {getBrandName()}!</p>
        </div>

        {/* Back Button */}
        <div className="mb-6">
          <button
            onClick={() => navigate('/')}
            className="flex items-center text-gray-600 hover:text-gray-800 transition-colors"
          >
            <ArrowLeft className="w-5 h-5 mr-2" />
            Back to Home
          </button>
        </div>

        {/* Form */}
        <div className="bg-white rounded-xl shadow-lg p-6 border-2 border-royalBlue">
          <form onSubmit={handleSubmit} className="space-y-6">
            {/* Email */}
            <div>
              <label htmlFor="email" className="block text-sm font-medium text-neutral-900 mb-2">
                Email Address
              </label>
              <input
                type="email"
                id="email"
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

            {/* Password */}
            <div>
              <label htmlFor="password" className="block text-sm font-medium text-neutral-900 mb-2">
                Password
              </label>
              <div className="relative">
                <input
                  type={showPassword ? 'text' : 'password'}
                  id="password"
                  name="password"
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="w-full px-4 py-3 pr-12 border border-gray-300 rounded-lg focus:ring-2 focus:ring-royalBlue focus:border-transparent transition-colors"
                  placeholder="Enter your password"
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
            </div>

            {/* Forgot Password Link */}
            <div className="text-right">
              <Link
                to={email.trim() ? `/reset-password?email=${encodeURIComponent(email.trim())}` : '/reset-password'}
                className="text-sm text-royalBlue hover:text-blue-700 font-semibold"
              >
                Forgot Password?
              </Link>
            </div>

            {error && (
              <div className="p-4 bg-red-50 border border-red-300 rounded-lg" role="alert">
                <p className="text-red-700 font-semibold mb-2">{error}</p>
                {error.includes('expired') && (
                  <p className="text-sm text-red-600">
                    Your password reset link has expired. Please request a new one using the "Forgot Password?" link below.
                  </p>
                )}
                {needsConfirmation && (
                  <button
                    type="button"
                    disabled={loading}
                    onClick={async () => {
                      setLoading(true)
                      setResendNote('')
                      try {
                        await resendConfirmation(email)
                        setResendNote('Confirmation email sent. Check junk or spam if it isn’t in your inbox, then open the link on this device.')
                      } catch (resendError: unknown) {
                        setResendNote(publicErrorMessage(resendError, 'Could not resend the confirmation email.'))
                      } finally {
                        setLoading(false)
                      }
                    }}
                    className="mt-3 text-sm text-royalBlue hover:text-blue-700 font-semibold"
                  >
                    Resend confirmation email
                  </button>
                )}
                {resendNote && <p className="text-sm text-neutral-700 mt-2">{resendNote}</p>}
              </div>
            )}

            <button
              type="submit"
              disabled={loading}
              className="w-full py-3 bg-royalBlue hover:bg-blue-700 disabled:bg-gray-400 text-white font-semibold rounded-lg shadow-lg transition-all duration-200"
            >
              {loading ? 'Signing In...' : 'Sign In'}
            </button>
          </form>

          {/* Sign Up Link */}
          <div className="mt-6 text-center">
            <p className="text-neutral-700">
              Don't have an account?{' '}
              <Link
                to={nextPath ? `/signup?next=${encodeURIComponent(nextPath)}` : '/signup'}
                className="text-royalBlue hover:text-blue-700 font-semibold"
              >
                Create Account
              </Link>
            </p>
          </div>
        </div>
      </div>
    </div>
  )
}

export default SignIn

