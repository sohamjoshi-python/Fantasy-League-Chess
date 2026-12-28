import * as React from 'react'
import * as ReactDOM from 'react-dom'
import { useState, useEffect, useRef } from 'react'
import { Link, useNavigate, useLocation } from 'react-router-dom'
import { useAuth } from '../contexts/AuthContext'
import { ArrowLeft, LogIn, UserPlus, HelpCircle, Bell, Menu, X } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { showInboxAlert } from '../lib/webPush'
import { isAppBackgrounded, useAppResumeGeneration } from '../lib/appLifecycle'
import { inboxCacheKey, prefetchInbox, prefetchUser, readView, type InboxCache } from '../lib/viewCache'
import type { User as ProfileUser } from '../types'
import Inbox from './Inbox'
import logo from '../assets/fantasy-league-chess-logo-updated.png'
import { useResponsiveBrandName } from '../utils/browserDetection';
import { ACCOUNT_EXISTS_MESSAGE, isAccountExistsError } from '../lib/authErrors';
import { publicErrorMessage } from '../lib/publicError';

const Navbar: React.FC = () => {
  const { user, signOut } = useAuth();
  const resumeGeneration = useAppResumeGeneration();
  const navigate = useNavigate();
  const location = useLocation();
  const isTutorial = location.pathname === '/tutorial';
  const appHome = user ? '/dashboard' : '/';
  const showBack = location.pathname !== '/' && location.pathname !== '/dashboard';

  const goBack = () => {
    if (location.key !== 'default') {
      navigate(-1);
      return;
    }
    navigate(appHome);
  };
  const dropdownRef = useRef<HTMLDivElement>(null)
  const [showDropdown, setShowDropdown] = useState(false);
  const [showInbox, setShowInbox] = useState(false);
  const [showMobileMenu, setShowMobileMenu] = useState(false);
  const { brandName } = useResponsiveBrandName();
  const [showAuthModal, setShowAuthModal] = useState(false)
  const [isSignUp, setIsSignUp] = useState(false)
  const cachedInbox = user ? readView<InboxCache>(inboxCacheKey(user.id)) : null
  const [unreadCount, setUnreadCount] = useState(cachedInbox?.unreadCount ?? 0)
  const [displayName, setDisplayName] = useState('')
  const instantName = user
    ? readView<ProfileUser>(`${user.id}:profile`)?.username
      || (user.user_metadata?.display_name as string | undefined)
      || (user.user_metadata?.username as string | undefined)
      || ''
    : ''
  const shownName = displayName || instantName

  useEffect(() => {
    if (!user) {
      setDisplayName('')
      return
    }
    let cancelled = false
    prefetchUser(user.id).then((profile) => {
      if (cancelled) return
      if (profile?.username) setDisplayName(profile.username)
      else setDisplayName((user.user_metadata?.display_name as string | undefined) || `User_${user.id.slice(0, 6)}`)
    })
    const onProfile = () => {
      const profile = readView<ProfileUser>(`${user.id}:profile`)
      if (profile?.username) setDisplayName(profile.username)
    }
    window.addEventListener('flc-profile', onProfile)
    return () => {
      cancelled = true
      window.removeEventListener('flc-profile', onProfile)
    }
  }, [user?.id])

  useEffect(() => {
    if (!user || isAppBackgrounded()) {
      if (!user) setUnreadCount(0)
      return
    }
    const cached = readView<InboxCache>(inboxCacheKey(user.id))
    if (cached) setUnreadCount(cached.unreadCount)
    void prefetchInbox(user.id).then((fresh) => {
      if (fresh) setUnreadCount(fresh.unreadCount)
    })
    const onInbox = () => {
      const next = readView<InboxCache>(inboxCacheKey(user.id))
      if (next) setUnreadCount(next.unreadCount)
    }
    window.addEventListener('flc-inbox', onInbox)
    const onVisible = () => {
      if (document.visibilityState !== 'visible') return
      void prefetchInbox(user.id, true)
    }
    document.addEventListener('visibilitychange', onVisible)
    const bumpUnread = () => {
      setUnreadCount((count) => count + 1)
      void prefetchInbox(user.id, true)
    }
    const channel = supabase
      .channel(`notifications:${user.id}`)
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'notifications', filter: `user_id=eq.${user.id}` },
        (payload) => {
          bumpUnread()
          const row = payload.new as {
            id?: string
            title?: string
            message?: string
            data?: { link?: string | null }
          }
          if (!row?.title || !row?.message) return
          const link = typeof row.data?.link === 'string' && row.data.link.startsWith('/')
            ? row.data.link
            : '/dashboard'
          void showInboxAlert({
            title: row.title,
            body: row.message,
            url: link,
            tag: row.id ? `inbox:${row.id}` : 'fantasy-league-chess',
          })
        },
      )
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'trade_notifications', filter: `user_id=eq.${user.id}` },
        (payload) => {
          bumpUnread()
          const row = payload.new as { trade_id?: string }
          void showInboxAlert({
            title: 'New trade offer',
            body: 'Someone listed a player in your league.',
            url: '/dashboard',
            tag: row.trade_id ? `trade:${row.trade_id}` : 'trade',
          })
        },
      )
      .subscribe();
    return () => {
      window.removeEventListener('flc-inbox', onInbox)
      document.removeEventListener('visibilitychange', onVisible)
      supabase.removeChannel(channel);
    };
  }, [user?.id, resumeGeneration]);

  useEffect(() => {
    setShowMobileMenu(false);
  }, [location.pathname]);

  useEffect(() => {
    if (!showDropdown && !showMobileMenu) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setShowDropdown(false)
        setShowMobileMenu(false)
      }
    }
    const onPointer = (event: PointerEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target as Node)) {
        setShowDropdown(false)
      }
    }
    document.addEventListener('keydown', onKey)
    document.addEventListener('pointerdown', onPointer)
    return () => {
      document.removeEventListener('keydown', onKey)
      document.removeEventListener('pointerdown', onPointer)
    }
  }, [showDropdown, showMobileMenu])

  const currentIf = (path: string) => (location.pathname === path ? 'page' : undefined)

  const handleTutorialNav = (event: React.MouseEvent) => {
    if (!isTutorial) return;
    event.preventDefault();
    setShowMobileMenu(false);
  };

  const handleSignOut = async () => {
    try {
      await signOut()
    } catch (error) {
      console.error('Error signing out:', error)
    }
  }

  return (
    <header className="app-header">
      <div className="max-w-7xl mx-auto px-4">
        <div className="flex justify-between min-h-16 items-center gap-2">
          {/* Logo Section */}
          <div className="flex items-center min-w-0">
            {showBack && (
              <button
                type="button"
                onClick={goBack}
                className="mr-1 flex min-h-11 min-w-11 items-center justify-center rounded-md text-neutral-700 hover:bg-neutral-100 hover:text-royalBlue"
                aria-label="Back"
              >
                <ArrowLeft className="h-6 w-6" />
              </button>
            )}
            <Link to={appHome} className="flex items-center space-x-2 min-w-0">
              <div className="h-12 w-12 sm:h-14 sm:w-14 bg-white rounded-full p-0 shadow-md border border-royalBlue">
                <img src={logo} alt="Fantasy League Chess Logo" className="h-full w-full object-contain" />
              </div>
              <span className="text-lg sm:text-2xl font-extrabold text-royalBlue tracking-wide font-serif drop-shadow">{brandName}</span>
            </Link>
          </div>

          {/* Desktop Navigation */}
          <nav className="hidden lg:flex items-center gap-4 flex-wrap" aria-label="Primary">
            {user ? (
              <>
                <Link
                  to="/avatar-shop"
                  aria-current={currentIf('/avatar-shop')}
                  className="text-neutral-700 hover:text-royalBlue hover:underline hover:underline-offset-4 px-3 py-2 rounded-md text-sm font-medium transition-colors"
                >
                  Avatar Shop
                </Link>
                <Link
                  to="/leaderboard"
                  aria-current={currentIf('/leaderboard')}
                  onClick={handleTutorialNav}
                  className="text-neutral-700 hover:text-royalBlue hover:underline hover:underline-offset-4 px-3 py-2 rounded-md text-sm font-medium transition-colors"
                >
                  Leaderboard
                </Link>
                <Link
                  to="/help"
                  aria-current={currentIf('/help')}
                  className="text-neutral-700 hover:text-royalBlue hover:underline hover:underline-offset-4 px-3 py-2 rounded-md text-sm font-medium flex items-center transition-colors"
                >
                  <HelpCircle className="h-4 w-4 mr-1" aria-hidden="true" />
                  Help
                </Link>

                <button
                  type="button"
                  onClick={() => setShowInbox(true)}
                  aria-label={unreadCount > 0 ? `Notifications, ${unreadCount} unread` : 'Notifications'}
                  className="relative text-neutral-700 hover:text-royalBlue px-3 py-2 rounded-md text-sm font-medium transition-colors"
                >
                  <Bell className="h-5 w-5" aria-hidden="true" />
                  {unreadCount > 0 && (
                    <span className="absolute -top-1 -right-1 bg-red-500 text-white text-xs font-bold px-1.5 py-0.5 rounded-full min-w-[18px] flex items-center justify-center">
                      {unreadCount > 99 ? '99+' : unreadCount}
                    </span>
                  )}
                </button>

                <div className="relative ml-4" ref={dropdownRef}>
                  <button
                    type="button"
                    className="flex items-center gap-2 px-3 py-2 rounded hover:bg-neutral-100"
                    aria-expanded={showDropdown}
                    aria-controls="account-menu"
                    aria-haspopup="true"
                    onClick={() => setShowDropdown((prev) => !prev)}
                  >
                    <span className="inline-block min-w-[7rem] text-right font-semibold text-neutral-900">
                      {shownName || <span className="inline-block h-4 w-24 animate-pulse rounded bg-neutral-200" />}
                    </span>
                    <svg className="w-4 h-4 text-neutral-500" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24"><path d="M19 9l-7 7-7-7"/></svg>
                  </button>
                  {showDropdown && (
                    <div id="account-menu" className="absolute right-0 mt-2 w-48 origin-top-right rounded-md border border-gray-200 bg-white py-1 shadow-lg z-50 app-material">
                      <Link to="/profile" onClick={() => setShowDropdown(false)} className="block px-4 py-2 text-sm text-gray-700 hover:bg-gray-100">Profile</Link>
                      <Link to="/dashboard" onClick={() => setShowDropdown(false)} className="block px-4 py-2 text-sm text-gray-700 hover:bg-gray-100">Dashboard</Link>
                      <Link to="/join-league" onClick={() => setShowDropdown(false)} className="block px-4 py-2 text-sm text-gray-700 hover:bg-gray-100">Join League</Link>
                      <Link to="/help" onClick={() => setShowDropdown(false)} className="block px-4 py-2 text-sm text-gray-700 hover:bg-gray-100">Help & Tutorial</Link>
                      <Link to="/feedback" className="block px-4 py-2 text-sm text-gray-700 hover:bg-gray-100">Feedback & Bugs</Link>
                      <a href="mailto:support@fantasyleaguechess.com" className="block px-4 py-2 text-sm text-gray-700 hover:bg-gray-100">Contact Support</a>
                      <button onClick={handleSignOut} className="block w-full text-left px-4 py-2 text-sm text-gray-700 hover:bg-gray-100">Sign Out</button>
                    </div>
                  )}
                </div>
              </>
            ) : (
              <div className="flex items-center space-x-2">
                <Link
                  to="/signin"
                  className="flex items-center space-x-1 bg-white border-2 border-royalBlue text-royalBlue hover:bg-royalBlue hover:text-white px-4 py-2 rounded-md text-sm font-bold shadow-lg transition-colors"
                >
                  <LogIn className="h-4 w-4" />
                  <span>Sign In</span>
                </Link>
                <Link
                  to="/signup?next=/join-league"
                  className="flex items-center space-x-1 bg-[#1e293b] hover:bg-royalBlue text-white px-4 py-2 rounded-md text-sm font-bold shadow-lg transition-colors"
                >
                  <UserPlus className="h-4 w-4" />
                  <span>Sign Up</span>
                </Link>
              </div>
            )}
          </nav>

          {/* Mobile Menu Button & Notification Bell */}
          <div className="lg:hidden flex items-center space-x-2">
            {user ? (
              <button
                type="button"
                onClick={() => setShowInbox(true)}
                aria-label={unreadCount > 0 ? `Notifications, ${unreadCount} unread` : 'Notifications'}
                className="relative text-neutral-700 hover:text-royalBlue p-2 rounded-md transition-colors min-h-11 min-w-11"
              >
                <Bell className="h-6 w-6" aria-hidden="true" />
                {unreadCount > 0 && (
                  <span className="absolute top-0 right-0 bg-red-500 text-white text-xs font-bold px-1.5 py-0.5 rounded-full min-w-[18px] flex items-center justify-center">
                    {unreadCount > 99 ? '99+' : unreadCount}
                  </span>
                )}
              </button>
            ) : (
              <Link
                to="/signup?next=/join-league"
                className="bg-[#1e293b] hover:bg-royalBlue text-white px-3 py-2 rounded-md text-sm font-bold shadow-lg transition-colors"
              >
                Sign Up
              </Link>
            )}
            <button
              type="button"
              onClick={() => setShowMobileMenu(!showMobileMenu)}
              aria-expanded={showMobileMenu}
              aria-controls="mobile-primary-menu"
              aria-label={showMobileMenu ? 'Close menu' : 'Open menu'}
              className="text-neutral-700 hover:text-royalBlue p-2 rounded-md transition-colors min-h-11 min-w-11"
            >
              {showMobileMenu ? <X className="h-6 w-6" aria-hidden="true" /> : <Menu className="h-6 w-6" aria-hidden="true" />}
            </button>
          </div>
        </div>

        {/* Mobile Menu */}
        {showMobileMenu && (
          <nav
            id="mobile-primary-menu"
            aria-label="Primary"
            className="lg:hidden max-h-[calc(100dvh-4rem-env(safe-area-inset-top,0px))] overflow-y-auto overscroll-contain border-t border-gray-200 py-4 space-y-2 origin-top"
          >
            {user ? (
              <>
                <div className="px-4 py-2 border-b border-gray-200 mb-2">
                  <span className="inline-block min-h-[1.75rem] min-w-[8rem] font-semibold text-neutral-900 text-lg">
                    {shownName || <span className="inline-block h-5 w-32 animate-pulse rounded bg-neutral-200" />}
                  </span>
                </div>
                <Link
                  to="/dashboard"
                  aria-current={currentIf('/dashboard')}
                  className="block px-4 py-2 text-neutral-700 hover:bg-gray-100 hover:text-royalBlue rounded-md transition-colors"
                  onClick={() => setShowMobileMenu(false)}
                >
                  Dashboard
                </Link>
                <Link
                  to="/join-league"
                  className="block px-4 py-2 text-neutral-700 hover:bg-gray-100 hover:text-royalBlue rounded-md transition-colors"
                  onClick={() => setShowMobileMenu(false)}
                >
                  Join League
                </Link>
                <Link
                  to="/avatar-shop"
                  className="block px-4 py-2 text-neutral-700 hover:bg-gray-100 hover:text-royalBlue rounded-md transition-colors"
                  onClick={() => setShowMobileMenu(false)}
                >
                  Avatar Shop
                </Link>
                <Link
                  to="/leaderboard"
                  className="block px-4 py-2 text-neutral-700 hover:bg-gray-100 hover:text-royalBlue rounded-md transition-colors"
                  onClick={(event) => {
                    setShowMobileMenu(false);
                    handleTutorialNav(event);
                  }}
                >
                  Leaderboard
                </Link>
                <Link
                  to="/help"
                  className="block px-4 py-2 text-neutral-700 hover:bg-gray-100 hover:text-royalBlue rounded-md transition-colors"
                  onClick={() => setShowMobileMenu(false)}
                >
                  <div className="flex items-center">
                    <HelpCircle className="h-4 w-4 mr-2" />
                    Help
                  </div>
                </Link>
                <Link
                  to="/profile"
                  className="block px-4 py-2 text-neutral-700 hover:bg-gray-100 hover:text-royalBlue rounded-md transition-colors"
                  onClick={() => setShowMobileMenu(false)}
                >
                  Profile
                </Link>
                <Link
                  to="/help"
                  className="block px-4 py-2 text-neutral-700 hover:bg-gray-100 hover:text-royalBlue rounded-md transition-colors"
                  onClick={() => setShowMobileMenu(false)}
                >
                  Help & Tutorial
                </Link>
                <Link
                  to="/feedback"
                  className="block px-4 py-2 text-neutral-700 hover:bg-gray-100 hover:text-royalBlue rounded-md transition-colors"
                  onClick={() => setShowMobileMenu(false)}
                >
                  Feedback & Bugs
                </Link>
                <a
                  href="mailto:support@fantasyleaguechess.com"
                  className="block px-4 py-2 text-neutral-700 hover:bg-gray-100 hover:text-royalBlue rounded-md transition-colors"
                  onClick={() => setShowMobileMenu(false)}
                >
                  Contact Support
                </a>
                <button
                  onClick={() => {
                    handleSignOut();
                    setShowMobileMenu(false);
                  }}
                  className="block w-full text-left px-4 py-2 text-red-600 hover:bg-red-50 rounded-md transition-colors font-medium"
                >
                  Sign Out
                </button>
              </>
            ) : (
              <>
                <Link
                  to="/signup?next=/join-league"
                  className="flex items-center justify-center space-x-2 mx-4 bg-[#1e293b] hover:bg-royalBlue text-white px-4 py-3 rounded-md font-bold shadow-lg transition-colors"
                  onClick={() => setShowMobileMenu(false)}
                >
                  <UserPlus className="h-5 w-5" />
                  <span>Sign Up</span>
                </Link>
                <Link
                  to="/signin"
                  className="flex items-center justify-center space-x-2 mx-4 bg-white border-2 border-royalBlue text-royalBlue hover:bg-royalBlue hover:text-white px-4 py-3 rounded-md font-bold shadow-lg transition-colors"
                  onClick={() => setShowMobileMenu(false)}
                >
                  <LogIn className="h-5 w-5" />
                  <span>Sign In</span>
                </Link>
              </>
            )}
          </nav>
        )}
      </div>

      {showAuthModal && typeof window !== 'undefined' && ReactDOM.createPortal(
        <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50">
          <AuthModal
            isSignUp={isSignUp}
            onClose={() => setShowAuthModal(false)}
            onToggleMode={() => setIsSignUp(!isSignUp)}
          />
        </div>,
        document.body
      )}
      
      <Inbox
        isOpen={showInbox}
        onClose={() => setShowInbox(false)}
      />
    </header>
  )
}

type AuthModalProps = {
  isSignUp: boolean;
  onClose: () => void;
  onToggleMode: () => void;
};

const AuthModal: React.FC<AuthModalProps> = ({ isSignUp, onClose, onToggleMode }: AuthModalProps) => {
  const { signIn, signUp } = useAuth()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [displayName, setDisplayName] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')
  
  // Progressive disclosure for signup
  const [signupStep, setSignupStep] = useState<'basic' | 'complete'>('basic')
  
  const navigate = useNavigate();

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setLoading(true)
    setError('')
    setSuccess('')

    try {
             if (isSignUp) {
         await signUp(email, password, displayName)
         setSuccess('Account created! Check your email to verify — including junk or spam — before signing in.')
         setTimeout(() => {
           setSuccess('')
           onClose()
         }, 5000)
       } else {
        await signIn(email, password)
        setSuccess('Logged in!')
        navigate('/dashboard');
        setTimeout(() => {
          setSuccess('')
          onClose()
        }, 1500)
      }
    } catch (error: unknown) {
      const exists = isSignUp && isAccountExistsError(error)
      setError(exists ? ACCOUNT_EXISTS_MESSAGE : publicErrorMessage(error, 'An error occurred'))
    } finally {
      setLoading(false)
    }
  }

  const handleSignupNext = () => {
    if (!email.trim() || !displayName.trim()) {
      setError('Please fill in all required fields')
      return
    }
    setSignupStep('complete')
    setError('')
  }

  const handleSignupBack = () => {
    setSignupStep('basic')
    setError('')
  }

  const resetForm = () => {
    setEmail('')
    setPassword('')
    setDisplayName('')
    setError('')
    setSignupStep('basic')
  }

  const handleToggleMode = () => {
    resetForm()
    onToggleMode()
  }

  return (
    <div className="bg-white rounded-lg p-8 max-w-md w-full mx-4 relative shadow-lg border-2 border-royalBlue">
      <h2 className="text-2xl font-bold mb-6 text-center text-neutral-900">
        {isSignUp ? 'Create Account' : 'Sign In'}
      </h2>
      
      {/* Progress indicator for signup */}
      {isSignUp && (
        <div className="mb-6">
          <div className="flex items-center justify-center space-x-4">
            <div className={`flex items-center ${signupStep === 'basic' ? 'text-royalBlue' : 'text-gray-400'}`}>
              <div className={`w-6 h-6 rounded-full flex items-center justify-center text-xs font-semibold ${
                signupStep === 'basic' ? 'bg-royalBlue text-white' : 'bg-gray-200 text-gray-600'
              }`}>
                1
              </div>
              <span className="ml-2 text-sm">Basic Info</span>
            </div>
            <div className="w-8 h-px bg-gray-300"></div>
            <div className={`flex items-center ${signupStep === 'complete' ? 'text-royalBlue' : 'text-gray-400'}`}>
              <div className={`w-6 h-6 rounded-full flex items-center justify-center text-xs font-semibold ${
                signupStep === 'complete' ? 'bg-royalBlue text-white' : 'bg-gray-200 text-gray-600'
              }`}>
                2
              </div>
              <span className="ml-2 text-sm">Complete</span>
            </div>
          </div>
        </div>
      )}

      <form onSubmit={handleSubmit} className="space-y-4">
        {/* Step 1: Basic Information (Signup only) */}
        {isSignUp && signupStep === 'basic' && (
          <>
            <div>
              <label htmlFor="email" className="block text-sm font-medium text-neutral-700 mb-1">
                Email *
              </label>
              <input
                type="email"
                id="email"
                name="email"
                autoComplete="username"
                spellCheck={false}
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
                className="w-full px-3 py-2 border border-neutral-300 rounded-md focus:outline-none focus:ring-2 focus:ring-royalBlue text-neutral-900 placeholder-neutral-500"
                placeholder="Enter your email"
              />
            </div>
            <div>
              <label htmlFor="displayName" className="block text-sm font-medium text-neutral-700 mb-1">
                Display Name *
              </label>
              <input
                type="text"
                id="displayName"
                name="name"
                autoComplete="name"
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                required
                className="w-full px-3 py-2 border border-neutral-300 rounded-md focus:outline-none focus:ring-2 focus:ring-royalBlue text-neutral-900 placeholder-neutral-500"
                placeholder="Enter your display name"
              />
            </div>
            
            <button
              type="button"
              onClick={handleSignupNext}
              className="w-full bg-royalBlue hover:bg-blue-700 text-white py-2 px-4 rounded-md font-medium shadow-lg transition-colors"
            >
              Continue to Security
            </button>
          </>
        )}

        {/* Step 2: Security & Complete (Signup) or Sign In */}
        {(isSignUp && signupStep === 'complete') || !isSignUp ? (
          <>
            {/* Email field for sign in, or show summary for signup */}
            {!isSignUp ? (
              <div>
                <label htmlFor="email" className="block text-sm font-medium text-neutral-700 mb-1">
                  Email
                </label>
                <input
                  type="email"
                  id="email"
                  name="email"
                  autoComplete="username"
                  spellCheck={false}
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  required
                  className="w-full px-3 py-2 border border-neutral-300 rounded-md focus:outline-none focus:ring-2 focus:ring-royalBlue text-neutral-900 placeholder-neutral-500"
                  placeholder="Enter your email"
                />
              </div>
            ) : (
              <div className="bg-blue-50 p-3 rounded-md border border-blue-200">
                <div className="text-sm text-blue-800">
                  <div className="flex justify-between mb-1">
                    <span>Email:</span>
                    <span className="font-medium">{email}</span>
                  </div>
                  <div className="flex justify-between">
                    <span>Display Name:</span>
                    <span className="font-medium">{displayName}</span>
                  </div>
                </div>
              </div>
            )}

            <div>
              <label htmlFor="password" className="block text-sm font-medium text-neutral-700 mb-1">
                Password
              </label>
              <input
                type="password"
                id="password"
                name={isSignUp ? 'new-password' : 'password'}
                autoComplete={isSignUp ? 'new-password' : 'current-password'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                className="w-full px-3 py-2 border border-neutral-300 rounded-md focus:outline-none focus:ring-2 focus:ring-royalBlue text-neutral-900 placeholder-neutral-500"
                placeholder="Enter your password"
              />
            </div>
            {!isSignUp ? (
              <div className="text-right">
                <Link
                  to={email.trim() ? `/reset-password?email=${encodeURIComponent(email.trim())}` : '/reset-password'}
                  className="text-sm text-royalBlue hover:text-blue-700 font-semibold"
                  onClick={onClose}
                >
                  Forgot Password?
                </Link>
              </div>
            ) : null}

            {/* Back button for signup step 2 */}
            {isSignUp && (
              <button
                type="button"
                onClick={handleSignupBack}
                className="w-full bg-gray-300 hover:bg-gray-400 text-gray-700 py-2 px-4 rounded-md font-medium transition-colors"
              >
                Back to Basic Info
              </button>
            )}

            {/* Submit button */}
            <button
              type="submit"
              disabled={loading}
              className="w-full bg-[#1e293b] hover:bg-royalBlue disabled:bg-neutral-400 text-white py-2 px-4 rounded-md font-medium shadow-lg transition-colors"
            >
              {loading ? 'Loading...' : (isSignUp ? 'Create Account' : 'Sign In')}
            </button>
          </>
        ) : null}

        {error && (
          <div className="text-red-600 text-sm bg-red-50 p-2 rounded border border-red-200" role="alert">
            <p>{error}</p>
            {isAccountExistsError(error) ? (
              <p className="mt-2">
                <button type="button" onClick={handleToggleMode} className="font-semibold underline">
                  Sign in
                </button>
                {' · '}
                <Link
                  to={email.trim() ? `/reset-password?email=${encodeURIComponent(email.trim())}` : '/reset-password'}
                  className="font-semibold underline"
                  onClick={onClose}
                >
                  Reset password
                </Link>
              </p>
            ) : null}
          </div>
        )}
        {success && (
          <div className="text-green-600 text-sm animate-fade-in-out absolute top-2 left-1/2 transform -translate-x-1/2 bg-white px-4 py-2 rounded shadow z-50 border border-green-200">
            {success}
          </div>
        )}
      </form>
      
      <div className="mt-4 text-center">
        <button
          onClick={handleToggleMode}
          className="text-neutral-500 hover:text-royalBlue text-sm transition-colors"
        >
          {isSignUp ? 'Already have an account? Sign In' : "Don't have an account? Sign Up"}
        </button>
      </div>
      
      <button
        onClick={onClose}
        className="absolute top-4 right-4 text-neutral-400 hover:text-neutral-600 transition-colors"
      >
        ✕
      </button>
    </div>
  )
}

export default Navbar 
