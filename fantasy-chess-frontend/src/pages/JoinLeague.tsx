import * as React from 'react'
import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAuth } from '../contexts/AuthContext'
import { supabase } from '../lib/supabase'
import { League } from '../types'
import { Users, Trophy, Calendar, Search, Copy } from 'lucide-react'
import { getLeagueEndDateFromStart, getMinLeagueStartDateString } from '../lib/calendarDate'
import { draftHasStarted, formatCalendarDate, isLeagueJoinClosed } from '../lib/leagueStatus'
import { publicErrorMessage } from '../lib/publicError'
import { leagueJoinUrl } from '../lib/leagueJoinLink'
import { keepIfSame } from '../lib/keepIfSame'
import { readView, writeView } from '../lib/viewCache'
import { useReleaseBoot } from '../lib/bootScreen'
import { ButtonSpinner } from '../components/ui/LoadingSpinner'

const PUBLIC_LEAGUES_CACHE = 'public-leagues'

async function cachedCoinBalance(userId: string): Promise<number | null> {
  const cached = readView<{ coins?: number }>(`${userId}:profile`)
  if (typeof cached?.coins === 'number') return cached.coins
  const { data } = await supabase.from('users').select('coins').eq('id', userId).single()
  return typeof data?.coins === 'number' ? data.coins : null
}

function getSupabaseErrorMessage(error: unknown, fallback = 'Failed to create league'): string {
  return publicErrorMessage(error, fallback)
}

const JoinLeague: React.FC = () => {
  const { user } = useAuth()
  const navigate = useNavigate()
  const [activeTab, setActiveTab] = useState<'create' | 'public' | 'code'>('public')
  const cachedPublic = readView<League[]>(PUBLIC_LEAGUES_CACHE)
  const [publicLeagues, setPublicLeagues] = useState<League[]>(cachedPublic ?? [])
  const [publicLeaguesLoading, setPublicLeaguesLoading] = useState(!cachedPublic)
  const [joiningId, setJoiningId] = useState<string | null>(null)
  useReleaseBoot(!publicLeaguesLoading)
  const [joinCode, setJoinCode] = useState('')
  const [copiedLeagueId, setCopiedLeagueId] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')

  // Create league form state
  const [leagueName, setLeagueName] = useState('')
  const [leagueDescription, setLeagueDescription] = useState('')
  const [buyIn, setBuyIn] = useState(10)
  const [maxMembers, setMaxMembers] = useState(10)
  const [isPublic, setIsPublic] = useState(true)
  const [startDate, setStartDate] = useState(getMinLeagueStartDateString())

  useEffect(() => {
    if (activeTab === 'public') {
      loadPublicLeagues()
    }
  }, [activeTab])

  const loadPublicLeagues = async () => {
    if (!cachedPublic?.length) setPublicLeaguesLoading(true)
    try {
      const { data: leagues, error } = await supabase.rpc('list_joinable_public_leagues')
      if (error) {
        console.error('Error loading public leagues:', error)
        return
      }
      if (leagues) {
        const open = (leagues as League[]).filter((l) => !draftHasStarted(l) && !isLeagueJoinClosed(l))
        setPublicLeagues(keepIfSame(open))
        writeView(PUBLIC_LEAGUES_CACHE, open)
      }
    } catch (error) {
      console.error('Error loading public leagues:', error)
    } finally {
      setPublicLeaguesLoading(false)
    }
  }

  const generateJoinCode = () => {
    return Math.random().toString(36).substring(2, 8).toUpperCase()
  }

  const createLeague = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!user) {
      setError('You must be signed in to create a league.')
      return
    }

    try {
      setLoading(true)
      setError('')

      // Validate buy-in
      if (buyIn < 1) {
        setError('Buy-in must be at least 1 gem')
        return
      }

      // Validate start date (must be at least 7 days from today)
      const minStartDate = getMinLeagueStartDateString()
      if (!startDate || startDate < minStartDate) {
        setError(`Start date must be at least a week from today (${formatCalendarDate(minStartDate)}).`)
        return
      }

      const coins = await cachedCoinBalance(user.id)
      if (coins == null || coins < buyIn) {
        setError('You don\'t have enough gems for this buy-in')
        return
      }

      const joinCode = generateJoinCode()

      const { data: league, error: leagueError } = await supabase
        .from('leagues')
        .insert({
          name: leagueName,
          description: leagueDescription,
          is_public: isPublic,
          buy_in: buyIn,
          max_members: maxMembers,
          start_date: startDate,
          end_date: getLeagueEndDateFromStart(startDate),
          join_code: joinCode,
          creator_id: user.id,
          member_ids: [user.id],
          draft_order: [user.id],
          current_draft_turn: 0,
          draft_completed: false
        })
        .select()
        .single()

      if (leagueError) throw leagueError
      if (!league?.id) throw new Error('League was created but no league ID was returned.')

      try {
        const { error: createDataError } = await supabase.rpc('create_league_data_for_user', {
          user_id_input: user.id,
          league_id_input: league.id
        });
        if (createDataError) {
          console.error('Error creating league data:', createDataError)
        }
      } catch (err) {
        console.error('League data creation failed:', err)
      }

      await supabase
        .from('users')
        .update({ coins: coins - buyIn })
        .eq('id', user.id)
      navigate(`/league/${league.id}`)
    } catch (error) {
      setError(getSupabaseErrorMessage(error))
    } finally {
      setLoading(false)
    }
  }

  const joinLeagueWithCode = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!user || !joinCode.trim()) return

    try {
      setLoading(true)
      setError('')

      const joinCodeInput = joinCode.trim().toUpperCase();
      
      const { data: leagueRows, error: leagueError } = await supabase.rpc(
        'lookup_league_by_join_code',
        { p_join_code: joinCodeInput }
      )

      if (leagueError) {
        console.error('lookup_league_by_join_code failed:', leagueError)
        setError(getSupabaseErrorMessage(leagueError, 'Could not look up that join code.'))
        return
      }

      const league = Array.isArray(leagueRows) ? leagueRows[0] : leagueRows
      if (!league) {
        setError('Invalid join code')
        return
      }

      if (draftHasStarted(league)) {
        setError('This league\'s draft has already started.')
        return
      }

      if (isLeagueJoinClosed(league)) {
        setError('You cannot join a league that is in progress or has already started.');
        return;
      }

      if ((league.member_ids || []).includes(user.id)) {
        setError('You are already a member of this league')
        return
      }

      const maxMembers = league.max_members || 10
      if ((league.member_ids || []).length >= maxMembers) {
        setError(`League is full (${league.member_ids.length}/${maxMembers} members)`)
        return
      }

      // Check if user has enough coins
      const { data: userData } = await supabase
        .from('users')
        .select('coins')
        .eq('id', user.id)
        .single()

      if (!userData || userData.coins < league.buy_in) {
        setError('You don\'t have enough gems for this league')
        return
      }

      // Get user's display name from users table
      try {
        const { data: userData } = await supabase
          .from('users')
          .select('display_name, username')
          .eq('id', user.id)
          .single();
        
        if (userData?.display_name && userData.display_name.trim() !== '') {
          // displayName = userData.display_name;
        } else if (userData?.username) {
          // displayName = userData.username;
        }
      } catch (err) {
        console.error('Error getting user display name:', err);
      }

      await completeLeagueJoin(league)
    } catch (error) {
      setError(publicErrorMessage(error, 'Failed to join league'))
    } finally {
      setLoading(false)
    }
  }

  const completeLeagueJoin = async (league: League) => {
    if (!user) return

    const { data, error: joinError } = await supabase.rpc('join_league_atomic', {
      p_league_id: league.id,
    })

    if (joinError) throw joinError

    const result = data as { success?: boolean; error?: string; league_id?: string }
    if (!result?.success) {
      throw new Error(result?.error || 'Failed to join league')
    }
    navigate(`/league/${league.id}`)
  }

  const joinPublicLeague = async (league: League) => {
    if (!user || joiningId) return

    try {
      setJoiningId(league.id)
      setLoading(true)
      setError('')

      if (draftHasStarted(league)) {
        setError('This league\'s draft has already started.')
        return
      }

      if (isLeagueJoinClosed(league)) {
        setError('You cannot join a league that is in progress or has already started.');
        return;
      }

      if ((league.member_ids || []).includes(user.id)) {
        setError('You are already a member of this league')
        return
      }

      // Check if league is full using max_members field
      const maxMembers = league.max_members || 10
      if (league.member_ids.length >= maxMembers) {
        setError(`League is full (${league.member_ids.length}/${maxMembers} members)`)
        return
      }

      const coins = await cachedCoinBalance(user.id)
      if (coins == null || coins < league.buy_in) {
        setError('You don\'t have enough gems for this league')
        return
      }

      // Note: User will be added to member_ids array in the league update below
      // No need to insert into league_members table since it doesn't exist anymore

      await completeLeagueJoin(league)
    } catch (error) {
      setError(publicErrorMessage(error, 'Failed to join league'))
    } finally {
      setJoiningId(null)
      setLoading(false)
    }
  }

  const copyInviteLink = async (leagueId: string, code: string) => {
    try {
      await navigator.clipboard.writeText(leagueJoinUrl(code))
      setCopiedLeagueId(leagueId)
    } catch (copyError) {
      console.error('Could not copy invite link:', copyError)
    }
  }

  return (
    <div className="w-full max-w-4xl mx-auto bg-white min-h-screen p-4 lg:p-6">
      <h1 className="text-2xl lg:text-3xl font-bold mb-6 lg:mb-8 text-neutral-900">Join a League</h1>
      
      {/* Tab Navigation */}
      <div className="flex space-x-1 mb-6 bg-neutral-100 p-1 rounded-lg">
        <button
          onClick={() => setActiveTab('public')}
          className={`flex-1 py-2 px-3 lg:px-4 rounded-md font-medium transition-colors text-sm lg:text-base ${
            activeTab === 'public'
              ? 'bg-white text-royalBlue shadow-sm border border-royalBlue'
              : 'text-neutral-600 hover:text-neutral-900'
          }`}
        >
          Public Leagues
        </button>
        <button
          onClick={() => setActiveTab('code')}
          className={`flex-1 py-2 px-3 lg:px-4 rounded-md font-medium transition-colors text-sm lg:text-base ${
            activeTab === 'code'
              ? 'bg-white text-royalBlue shadow-sm border border-royalBlue'
              : 'text-neutral-600 hover:text-neutral-900'
          }`}
        >
          Join with Code
        </button>
        <button
          onClick={() => setActiveTab('create')}
          className={`flex-1 py-2 px-3 lg:px-4 rounded-md font-medium transition-colors text-sm lg:text-base ${
            activeTab === 'create'
              ? 'bg-white text-royalBlue shadow-sm border border-royalBlue'
              : 'text-neutral-600 hover:text-neutral-900'
          }`}
        >
          Create League
        </button>
      </div>

      {error && (
        <div className="bg-red-50 border border-red-200 text-red-700 px-4 py-3 rounded-lg mb-6">
          {error}
        </div>
      )}

      {/* Create League Tab */}
      {activeTab === 'create' && (
        <div className="bg-white rounded-lg shadow-lg p-4 lg:p-6 border-2 border-royalBlue">
          <h2 className="text-xl lg:text-2xl font-bold mb-4 lg:mb-6 text-neutral-900">Create Your Own League</h2>
          {error && (
            <div className="bg-red-50 border border-red-200 text-red-700 px-4 py-3 rounded-lg mb-4">
              {error}
            </div>
          )}
          <form onSubmit={createLeague} noValidate className="space-y-4 lg:space-y-6">
            <div>
              <label htmlFor="leagueName" className="block text-sm font-medium text-neutral-700 mb-2">
                League Name *
              </label>
              <input
                type="text"
                id="leagueName"
                value={leagueName}
                onChange={(e) => setLeagueName(e.target.value)}
                required
                className="w-full px-3 py-2 border border-neutral-300 rounded-md focus:outline-none focus:ring-2 focus:ring-royalBlue text-neutral-900 placeholder-neutral-500"
                placeholder="Enter league name"
              />
            </div>

            <div>
              <label htmlFor="leagueDescription" className="block text-sm font-medium text-neutral-700 mb-2">
                Description
              </label>
              <textarea
                id="leagueDescription"
                value={leagueDescription}
                onChange={(e) => setLeagueDescription(e.target.value)}
                rows={3}
                className="w-full px-3 py-2 border border-neutral-300 rounded-md focus:outline-none focus:ring-2 focus:ring-royalBlue text-neutral-900 placeholder-neutral-500"
                placeholder="Optional description for your league"
              />
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 lg:gap-6">
              <div>
                <label htmlFor="buyIn" className="block text-sm font-medium text-neutral-700 mb-2">
                  Buy-in (gems) *
                </label>
                <input
                  type="number"
                  id="buyIn"
                  value={buyIn}
                  onChange={(e) => setBuyIn(parseInt(e.target.value) || 0)}
                  min="1"
                  required
                  className="w-full px-3 py-2 border border-neutral-300 rounded-md focus:outline-none focus:ring-2 focus:ring-royalBlue text-neutral-900"
                />
              </div>

              <div>
                <label htmlFor="maxMembers" className="block text-sm font-medium text-neutral-700 mb-2">
                  Max Members *
                </label>
                <input
                  type="number"
                  id="maxMembers"
                  value={maxMembers}
                  onChange={(e) => setMaxMembers(parseInt(e.target.value) || 10)}
                  min="2"
                  max="100"
                  required
                  className="w-full px-3 py-2 border border-neutral-300 rounded-md focus:outline-none focus:ring-2 focus:ring-royalBlue text-neutral-900"
                />
                <p className="text-xs text-neutral-500 mt-1">Default: 10, Max: 100</p>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 lg:gap-6">
              <div>
                <label htmlFor="startDate" className="block text-sm font-medium text-neutral-700 mb-2 flex items-center gap-1 overflow-visible">
                  Start Date *
                  <span className="relative group cursor-pointer align-middle">
                    <svg className="w-4 h-4 text-royalBlue inline-block" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/></svg>
                    <span className="absolute left-1/2 top-full mt-2 -translate-x-1/2 w-64 bg-white text-neutral-900 text-xs rounded shadow-lg border border-royalBlue px-3 py-2 z-50 opacity-0 group-hover:opacity-100 transition-opacity pointer-events-none whitespace-normal">
                      The start date is when points start accumulating. Leagues must start at least 7 days from today. The owner can start the draft immediately, schedule an earlier date at 10:00 AM Pacific, or leave it to open one week before this date. A scheduled date still has to be at least a week before the league starts. Players cannot join after the marketplace starts.
                    </span>
                  </span>
                </label>
                <input
                  type="date"
                  id="startDate"
                  value={startDate}
                  onChange={(e) => setStartDate(e.target.value)}
                  required
                  className="w-full px-3 py-2 border border-neutral-300 rounded-md focus:outline-none focus:ring-2 focus:ring-royalBlue text-neutral-900"
                />
                <p className="text-xs text-neutral-500 mt-1">
                  Earliest allowed start date: {formatCalendarDate(getMinLeagueStartDateString())}. The draft opens at 10:00 AM Pacific, either on a scheduled date at least a week before this date, when the owner starts it, or automatically one week before.
                </p>
              </div>
            </div>

            <div className="flex items-center">
              <input
                type="checkbox"
                id="isPublic"
                checked={isPublic}
                onChange={(e) => setIsPublic(e.target.checked)}
                className="h-4 w-4 text-royalBlue focus:ring-royalBlue border-neutral-300 rounded"
              />
              <label htmlFor="isPublic" className="ml-2 block text-sm text-neutral-900">
                Make this league public (others can find and join it)
              </label>
            </div>

            <button
              type="submit"
              disabled={loading}
              aria-busy={loading}
              className="w-full bg-[#1e293b] hover:bg-royalBlue disabled:bg-neutral-400 text-white py-3 px-4 rounded-lg font-semibold shadow-lg transition-colors"
            >
              {loading ? <ButtonSpinner label="Creating" /> : 'Create League'}
            </button>
          </form>
        </div>
      )}
      {/* Public Leagues Tab */}
      {activeTab === 'public' && (
        <div className="space-y-4 lg:space-y-6">
          <div>
            <h2 className="text-xl lg:text-2xl font-bold text-neutral-900">Public Leagues</h2>
            <p className="text-sm text-neutral-600 mt-1">Only leagues whose draft has not started.</p>
          </div>
          {publicLeaguesLoading && publicLeagues.length === 0 ? (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 lg:gap-6" aria-busy="true" aria-label="Loading public leagues">
              {Array.from({ length: 3 }).map((_, i) => (
                <div key={i} className="h-48 animate-pulse rounded-lg border-2 border-royalBlue bg-neutral-100" />
              ))}
            </div>
          ) : publicLeagues.length === 0 ? (
            <div className="text-center py-8 lg:py-12 bg-white rounded-lg shadow-lg border-2 border-royalBlue">
              <Search className="h-8 w-8 lg:h-12 lg:w-12 text-neutral-400 mx-auto mb-4" />
              <p className="text-neutral-600 text-sm lg:text-base">No public leagues with an open draft. A league leaves this list once its draft starts.</p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 lg:gap-6">
              {publicLeagues.map((league) => {
                if (!user || draftHasStarted(league) || isLeagueJoinClosed(league)) return null;
                const alreadyMember = league.member_ids.includes(user.id);
                const maxMembers = league.max_members || 10;
                const isFull = league.member_ids.length >= maxMembers;
                const joinClosed = isLeagueJoinClosed(league);
                return (
                  <div key={league.id} className="bg-white rounded-lg shadow-lg p-4 lg:p-6 border-2 border-royalBlue">
                    <div className="flex items-center justify-between mb-4">
                      <h3 className="text-base lg:text-lg font-semibold text-neutral-900">{league.name}</h3>
                      <button
                        onClick={() => copyInviteLink(league.id, league.join_code)}
                        className="text-royalBlue hover:text-purple transition-colors text-xs font-medium"
                        title="Copy invite link"
                      >
                        {copiedLeagueId === league.id ? 'Link copied' : <Copy className="h-4 w-4" />}
                      </button>
                    </div>
                    
                    {league.description && (
                      <p className="text-neutral-600 text-xs lg:text-sm mb-4">{league.description}</p>
                    )}
                    
                    <div className="space-y-2 mb-4">
                      <div className="flex items-center space-x-2">
                        <Users className="h-4 w-4 text-royalBlue" />
                        <span className="text-xs lg:text-sm text-neutral-600">
                          {league.member_ids.length}/{maxMembers} members
                        </span>
                      </div>
                      <div className="flex items-center space-x-2">
                        <Trophy className="h-4 w-4 text-royalBlue" />
                        <span className="text-xs lg:text-sm text-neutral-600">
                          {league.buy_in} gems buy-in
                        </span>
                      </div>
                      <div className="flex items-center space-x-2">
                        <Calendar className="h-4 w-4 text-royalBlue" />
                        <span className="text-xs lg:text-sm text-neutral-600">
                          Starts {formatCalendarDate(league.start_date)}
                        </span>
                      </div>
                    </div>
                    
                    <button
                      type="button"
                      className={`w-full bg-[#1e293b] hover:bg-royalBlue disabled:bg-neutral-400 text-white py-2 px-4 rounded-lg font-medium text-sm lg:text-base shadow-lg transition-colors ${alreadyMember || isFull || joinClosed ? 'opacity-50 cursor-not-allowed' : ''}`}
                      disabled={alreadyMember || isFull || joinClosed || joiningId === league.id}
                      aria-busy={joiningId === league.id}
                      title={
                        alreadyMember
                          ? 'You are already a member of this league'
                          : isFull
                            ? 'League is full'
                            : joinClosed
                              ? 'This league is no longer accepting new members'
                              : 'Join this league'
                      }
                      onClick={() => !alreadyMember && !isFull && !joinClosed && joinPublicLeague(league)}
                    >
                      {joiningId === league.id
                        ? <ButtonSpinner label="Joining" />
                        : alreadyMember
                          ? 'Already Member'
                          : isFull
                            ? 'League Full'
                            : joinClosed
                              ? 'Closed'
                              : 'Join League'}
                    </button>
                    {joinClosed && !alreadyMember && !isFull && (
                      <div className="text-xs text-neutral-500 mt-1">Draft started or the league season has begun</div>
                    )}
                    {alreadyMember && (
                      <div className="text-xs text-neutral-500 mt-1">You are already a member of this league</div>
                    )}
                    {isFull && !alreadyMember && (
                      <div className="text-xs text-neutral-500 mt-1">League is full</div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Join with Code Tab */}
      {activeTab === 'code' && (
        <div className="bg-white rounded-lg shadow-lg p-4 lg:p-6 border-2 border-royalBlue">
          <h2 className="text-xl lg:text-2xl font-bold mb-4 lg:mb-6 text-neutral-900">Join with Code</h2>
          <form onSubmit={joinLeagueWithCode} className="space-y-4 lg:space-y-6">
            <div>
              <label htmlFor="joinCode" className="block text-sm font-medium text-neutral-700 mb-2">
                League Join Code *
              </label>
              <input
                type="text"
                id="joinCode"
                value={joinCode}
                onChange={(e) => setJoinCode(e.target.value.toUpperCase())}
                required
                className="w-full px-3 py-2 border border-neutral-300 rounded-md focus:outline-none focus:ring-2 focus:ring-royalBlue text-neutral-900 placeholder-neutral-500"
                placeholder="Enter 6-character code"
                maxLength={6}
              />
            </div>

            <button
              type="submit"
              disabled={loading}
              aria-busy={loading}
              className="w-full bg-[#1e293b] hover:bg-royalBlue disabled:bg-neutral-400 text-white py-3 px-4 rounded-lg font-semibold shadow-lg transition-colors"
            >
              {loading ? <ButtonSpinner label="Joining" /> : 'Join League'}
            </button>
          </form>
        </div>
      )}
    </div>
  )
}

export default JoinLeague 
