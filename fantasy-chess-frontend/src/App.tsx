import { lazy, Suspense, useEffect, useRef } from 'react'
import { BrowserRouter as Router, Routes, Route, useLocation, useNavigate } from 'react-router-dom'
import { useAuth } from './contexts/AuthContext'
import { consumeAuthRedirect } from './lib/consumeAuthRedirect'
import { supabase } from './lib/supabase'
import { trackPageView } from './lib/googleAnalytics'
import { Analytics } from '@vercel/analytics/react'
import { SpeedInsights } from '@vercel/speed-insights/react'
import Navbar from './components/Navbar'
import NewUserRedirect from './components/NewUserRedirect'
import Footer from './components/Footer';
import PwaSetup from './components/PwaSetup';
import DailyGemBonus from './components/DailyGemBonus';
import PwaLinkCapture from './components/PwaLinkCapture';
import AuthRedirect from './components/AuthRedirect';
import ProtectedRoute from './components/ProtectedRoute';
import { LoadingSpinner } from './components/ui/LoadingSpinner';
import { markAppReady } from './lib/bootScreen';
import { recordPage } from './lib/pageHistory';
import ErrorPopup from './components/ErrorPopup';
import NotFound from './pages/NotFound';

const Dashboard = lazy(() => import('./pages/Dashboard'))
const JoinLeague = lazy(() => import('./pages/JoinLeague'))
const JoinInvite = lazy(() => import('./pages/JoinInvite'))
const LeaguePage = lazy(() => import('./pages/League'))
const Profile = lazy(() => import('./pages/Profile'))
const Help = lazy(() => import('./pages/Help'))
const Onboarding = lazy(() => import('./pages/Onboarding'))
const SignUp = lazy(() => import('./pages/SignUp'))
const SignIn = lazy(() => import('./pages/SignIn'))
const ResetPassword = lazy(() => import('./pages/ResetPassword'))
const Tutorial = lazy(() => import('./pages/Tutorial'))
const EmailConfirmationSuccess = lazy(() => import('./pages/EmailConfirmationSuccess'))
const Feedback = lazy(() => import('./pages/Feedback'))
const Leaderboard = lazy(() => import('./pages/Leaderboard'))
const PlayerHistory = lazy(() => import('./pages/PlayerHistory'))
const Tos = lazy(() => import('./pages/tos'))
const Privacy = lazy(() => import('./pages/privacy'))
const StudioLobby = lazy(() => import('./pages/StudioLobby'))
const StudioMatch = lazy(() => import('./pages/StudioMatch'))

function AvatarShopPage() {
  const navigate = useNavigate();
  return (
    <Profile
      showOnlyShop
      onCloseShop={() => navigate('/profile')}
    />
  );
}

function AuthConfirm() {
  const { user, loading } = useAuth()
  const navigate = useNavigate()

  useEffect(() => {
    if (loading) return
    navigate(user ? '/join-league' : '/signin', { replace: true })
  }, [user, loading, navigate])

  return (
    <div className="flex items-center justify-center py-24">
      <LoadingSpinner size="lg" />
    </div>
  )
}

function AuthLinkHandler() {
  const location = useLocation()

  useEffect(() => {
    void consumeAuthRedirect(supabase)
  }, [location.search, location.hash, location.pathname])

  return null
}

function GoogleAnalyticsPageViews() {
  const location = useLocation()
  const skipFirstView = useRef(true)

  useEffect(() => {
    if (skipFirstView.current) {
      skipFirstView.current = false
      return
    }
    trackPageView(`${location.pathname}${location.search}`)
  }, [location.pathname, location.search])

  return null
}

function PageRecorder() {
  const { pathname } = useLocation()

  useEffect(() => {
    recordPage(pathname)
  }, [pathname])

  return null
}

function BootGate() {
  const { loading, user } = useAuth()
  const { pathname } = useLocation()

  useEffect(() => {
    if (loading) return
    const studio = pathname === '/studio' || pathname.startsWith('/studio/')
    if (!user && !studio) {
      markAppReady()
      return
    }
    const holds =
      pathname === '/dashboard'
      || pathname.startsWith('/league/')
      || pathname === '/profile'
      || pathname === '/avatar-shop'
      || pathname === '/leaderboard'
      || pathname.startsWith('/player/')
      || pathname === '/join-league'
      || pathname === '/studio'
      || pathname.startsWith('/studio/')
    if (!holds) markAppReady()
  }, [loading, user, pathname])

  useEffect(() => {
    const timer = window.setTimeout(markAppReady, 12000)
    return () => window.clearTimeout(timer)
  }, [])

  return null
}

function App() {
  return (
    <Router>
      <BootGate />
      <PageRecorder />
      <GoogleAnalyticsPageViews />
      <AuthLinkHandler />
      <PwaLinkCapture />
      <NewUserRedirect />
      <div className="min-h-screen flex flex-col w-full min-w-0">
        <Navbar />
        <main className="flex-1 w-full px-0 py-0">
          <Suspense fallback={<div className="flex items-center justify-center py-24"><LoadingSpinner size="lg" /></div>}>
          <Routes>
            <Route path="/" element={<AuthRedirect />} />
            <Route path="/dashboard" element={<ProtectedRoute><Dashboard /></ProtectedRoute>} />
            <Route path="/join-league" element={<ProtectedRoute><JoinLeague /></ProtectedRoute>} />
            <Route path="/join/:code" element={<JoinInvite />} />
            <Route path="/league/:leagueId" element={<ProtectedRoute><LeaguePage /></ProtectedRoute>} />
            <Route path="/profile" element={<ProtectedRoute><Profile /></ProtectedRoute>} />
            <Route path="/help" element={<Help />} />
            <Route path="/help/rules" element={<Help />} />
            <Route path="/tutorial" element={<ProtectedRoute><Tutorial /></ProtectedRoute>} />
            <Route path="/email-confirmed" element={<EmailConfirmationSuccess />} />
            <Route path="/auth/confirm" element={<AuthConfirm />} />
            <Route path="/onboarding" element={<Onboarding />} />
            <Route path="/signup" element={<SignUp />} />
            <Route path="/signin" element={<SignIn />} />
            <Route path="/reset-password" element={<ResetPassword />} />
            <Route path="/forgot-password" element={<ResetPassword />} />
            <Route path="/feedback" element={<Feedback />} />
            <Route path="/leaderboard" element={<ProtectedRoute><Leaderboard /></ProtectedRoute>} />
            <Route path="/avatar-shop" element={<ProtectedRoute><AvatarShopPage /></ProtectedRoute>} />
            <Route path="/tos" element={<Tos />} />
            <Route path="/privacy" element={<Privacy />} />
            <Route path="/player/:playerName" element={<ProtectedRoute><PlayerHistory /></ProtectedRoute>} />
            <Route path="/studio" element={<StudioLobby />} />
            <Route path="/studio/:code" element={<StudioMatch />} />
            <Route path="*" element={<NotFound />} />
          </Routes>
          </Suspense>
        </main>
        <Footer />
        <div className="bottom-dock">
          <DailyGemBonus />
          <PwaSetup />
        </div>
      </div>
      <ErrorPopup />
      <Analytics />
      <SpeedInsights />
    </Router>
  )
}

export default App 
