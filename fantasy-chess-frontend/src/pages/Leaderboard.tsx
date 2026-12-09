import React, { useEffect, useState } from 'react';
import { supabase } from '../lib/supabase';
import { useAuth } from '../contexts/AuthContext';
import { resolveAvatarUrl } from '../lib/avatars';
import { Trophy, Target, Clock, Calendar, Medal, Crown, ChevronLeft, ChevronRight } from 'lucide-react';
import { getLocalDateString, getWeekStartMonday, addDaysToYmd } from '../lib/calendarDate';
import { LeaderboardPageSkeleton } from '../components/ui/LoadingSpinner';
import { keepIfSame } from '../lib/keepIfSame';
import { forgetView, forgetViewsWithPrefix, readView, writeView } from '../lib/viewCache';
import { useReleaseBoot } from '../lib/bootScreen';

interface LeaderboardCache {
  wins: LeaderboardEntry[]
  points: LeaderboardEntry[]
}

interface LeaderboardEntry {
  user_id: string;
  username: string;
  wins?: number;
  total_points?: number;
  points_won?: number;
  points_lost?: number;
  total_leagues?: number;
  total_prize_money?: number;
  leagues_played?: number;
  average_points_per_league?: number;
  avatar_url?: string;
}

interface RecentWinner {
  user_id: string;
  username: string;
  league_name: string;
  prize_amount: number;
  won_date: string;
  avatar_url?: string;
}

interface WeeklyPerformer {
  user_id: string;
  username: string;
  league_name: string;
  week_points: number;
  avatar_url?: string;
}

type LeaderboardType = 'wins' | 'points' | 'recent' | 'weekly';

const TOP_LEADERBOARD_COUNT = 10;
const PRIVATE_LEAGUE_LABEL = 'Private league';

function LeagueName({ name }: { name: string }) {
  if (name === PRIVATE_LEAGUE_LABEL) {
    return <p className="truncate text-xs italic text-violet-600 sm:text-sm">{PRIVATE_LEAGUE_LABEL}</p>;
  }
  return <p className="truncate text-xs text-neutral-600 sm:text-sm">{name}</p>;
}

function BoardRow({
  rankIcon,
  avatarUrl,
  title,
  subtitle,
  value,
  detail,
  highlight,
}: {
  rankIcon: React.ReactNode
  avatarUrl?: string
  title: string
  subtitle?: React.ReactNode
  value: React.ReactNode
  detail?: React.ReactNode
  highlight: boolean
}) {
  return (
    <div
      className={`flex min-w-0 items-center gap-2 rounded-lg p-3 sm:gap-4 sm:p-4 ${
        highlight ? 'border border-royalBlue bg-royalBlue/10' : 'bg-neutral-50'
      }`}
    >
      <div className="flex w-7 shrink-0 items-center justify-center sm:w-8">{rankIcon}</div>
      <img
        src={resolveAvatarUrl(avatarUrl)}
        alt=""
        className="h-9 w-9 shrink-0 rounded-full border-2 border-gold sm:h-12 sm:w-12"
      />
      <div className="min-w-0 flex-1">
        <h3 className="truncate text-sm font-semibold sm:text-lg">{title}</h3>
        {subtitle}
      </div>
      <div className="max-w-[45%] shrink-0 text-right">
        <div className="text-sm font-bold leading-tight text-gold sm:text-2xl">{value}</div>
        {detail}
      </div>
    </div>
  )
}

function rowsForViewer<T extends { user_id: string }>(rows: T[], userId?: string | null) {
  const ranked = rows.map((row, index) => ({ row, rank: index + 1 }));
  const top = ranked.slice(0, TOP_LEADERBOARD_COUNT);
  if (!userId) return top;
  const ownBelowTop = ranked.filter((item) => item.row.user_id === userId && item.rank > TOP_LEADERBOARD_COUNT);
  return [...top, ...ownBelowTop];
}

const SHARED_LEADERBOARD_CACHE = 'leaderboard:v3';

function recentWinnersCacheKey(userId?: string | null) {
  return userId ? `${userId}:recent-winners:v3` : null;
}

function weeklyPerformersCacheKey(userId: string | null | undefined, weekDate: string) {
  return userId ? `${userId}:weekly:${weekDate}` : null;
}

const Leaderboard: React.FC = () => {
  const { user } = useAuth();
  const cachedBoard = readView<LeaderboardCache>(SHARED_LEADERBOARD_CACHE);
  const recentKey = recentWinnersCacheKey(user?.id);
  const cachedRecent = recentKey ? readView<RecentWinner[]>(recentKey) : null;
  const [activeTab, setActiveTab] = useState<LeaderboardType>('wins');
  const [winsData, setWinsData] = useState<LeaderboardEntry[]>(cachedBoard?.wins || []);
  const [pointsData, setPointsData] = useState<LeaderboardEntry[]>(cachedBoard?.points || []);
  const [recentWinners, setRecentWinners] = useState<RecentWinner[]>(user?.id ? cachedRecent || [] : []);
  const [weeklyPerformers, setWeeklyPerformers] = useState<WeeklyPerformer[]>([]);
  const [loading, setLoading] = useState(!cachedBoard);
  useReleaseBoot(!loading);
  const [selectedWeek, setSelectedWeek] = useState<string>('');

  useEffect(() => {
    forgetView('leaderboard');
    forgetViewsWithPrefix('weekly:');
  }, []);

  useEffect(() => {
    fetchAllLeaderboards();
  }, [user?.id]);

  useEffect(() => {
    if (selectedWeek) {
      fetchWeeklyPerformers(selectedWeek);
    }
  }, [selectedWeek, user?.id]);

  const fetchAllLeaderboards = async () => {
    if (!readView(SHARED_LEADERBOARD_CACHE)) setLoading(true);
    try {
      const [winsResult, pointsResult, recentResult] = await Promise.all([
        supabase.rpc('get_league_wins_leaderboard'),
        supabase.rpc('get_total_points_leaderboard'),
        supabase.rpc('get_recent_winners'),
      ]);
      const wins = winsResult.data || [];
      const points = pointsResult.data || [];
      const recent = recentResult.data || [];
      setWinsData(keepIfSame(wins));
      setPointsData(keepIfSame(points));
      setRecentWinners(keepIfSame(recent));
      writeView<LeaderboardCache>(SHARED_LEADERBOARD_CACHE, {
        wins: wins.slice(0, TOP_LEADERBOARD_COUNT),
        points: points.slice(0, TOP_LEADERBOARD_COUNT),
      });
      const recentKey = recentWinnersCacheKey(user?.id);
      if (recentKey) writeView(recentKey, recent.slice(0, TOP_LEADERBOARD_COUNT));

      setSelectedWeek(getWeekStartMonday());

    } catch (error) {
      console.error('Error fetching leaderboards:', error);
    } finally {
      setLoading(false);
    }
  };

  const fetchWeeklyPerformers = async (weekDate: string) => {
    const weeklyKey = weeklyPerformersCacheKey(user?.id, weekDate);
    const cached = weeklyKey ? readView<WeeklyPerformer[]>(weeklyKey) : null;
    if (cached) setWeeklyPerformers(cached);
    try {
      const { data } = await supabase.rpc('get_weekly_top_performers', { week_date: weekDate });
      const rows = data || [];
      setWeeklyPerformers(keepIfSame(rows));
      if (weeklyKey) writeView(weeklyKey, rows.slice(0, TOP_LEADERBOARD_COUNT));
    } catch (error) {
      console.error('Error fetching weekly performers:', error);
    }
  };

  const navigateWeek = (direction: 'prev' | 'next') => {
    if (!selectedWeek) return;
    setSelectedWeek(
      addDaysToYmd(selectedWeek, direction === 'prev' ? -7 : 7)
    );
  };
  
  const canNavigateNext = () => {
    if (!selectedWeek) return false;
    const nextWeek = addDaysToYmd(selectedWeek, 7);
    return nextWeek <= getLocalDateString();
  };
  
  const formatWeekDisplay = (weekDate: string) => {
    const date = new Date(`${weekDate}T12:00:00`);
    return `Week of ${date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}`;
  };

  const formatGems = (amount: number) => {
    return `${Math.floor(amount)} 💎`;
  };

  const formatPoints = (amount?: number) => {
    return Number(amount || 0).toFixed(1);
  };

  const formatDate = (dateString: string) => {
    return new Date(dateString).toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    });
  };

  const getRankIcon = (rank: number) => {
    if (rank === 0) return <Crown className="w-5 h-5 text-yellow-500" />;
    if (rank === 1) return <Medal className="w-5 h-5 text-gray-400" />;
    if (rank === 2) return <Medal className="w-5 h-5 text-amber-600" />;
    return <span className="text-lg font-bold text-neutral-600">{rank + 1}</span>;
  };

  const visibleWins = rowsForViewer(winsData, user?.id);
  const visiblePoints = rowsForViewer(pointsData, user?.id);
  const visibleRecent = rowsForViewer(recentWinners, user?.id);
  const visibleWeekly = rowsForViewer(weeklyPerformers, user?.id);

  if (loading) {
    return <LeaderboardPageSkeleton />;
  }

  const tabClass = (tab: LeaderboardType) =>
    `flex min-h-11 items-center justify-center gap-1.5 rounded-lg px-2 py-2 text-sm font-medium transition-colors sm:gap-2 sm:px-4 ${
      activeTab === tab ? 'bg-white text-royalBlue' : 'text-white hover:bg-white/20'
    }`

  return (
    <div className="min-h-screen min-w-0 overflow-x-clip bg-gradient-to-br from-royalBlue to-purple-900">
      <div className="mx-auto w-full max-w-6xl px-3 py-6 sm:p-6">
        <div className="mb-6 text-center">
          <h1 className="mb-1 flex items-center justify-center gap-2 text-xl font-bold text-white sm:mb-2 sm:text-4xl">
            <Trophy className="h-6 w-6 shrink-0 text-gold sm:h-10 sm:w-10" />
            Leaderboards
          </h1>
          <p className="hidden text-lg text-white/80 sm:block">Track the best players across all leagues</p>
        </div>

        <div className="mb-6 rounded-lg bg-white/15 p-1">
          <div className="grid grid-cols-2 gap-1 sm:flex sm:flex-wrap sm:justify-center sm:gap-2">
            <button type="button" onClick={() => setActiveTab('wins')} className={tabClass('wins')}>
              <Crown className="h-4 w-4 shrink-0" />
              Wins
            </button>
            <button type="button" onClick={() => setActiveTab('points')} className={tabClass('points')}>
              <Target className="h-4 w-4 shrink-0" />
              Points
            </button>
            <button type="button" onClick={() => setActiveTab('recent')} className={tabClass('recent')}>
              <Clock className="h-4 w-4 shrink-0" />
              Recent
            </button>
            <button type="button" onClick={() => setActiveTab('weekly')} className={tabClass('weekly')}>
              <Calendar className="h-4 w-4 shrink-0" />
              Weekly
            </button>
          </div>
        </div>

        {/* Content */}
        <div className="bg-white rounded-lg shadow-xl overflow-hidden">
          {/* League Wins Leaderboard */}
          {activeTab === 'wins' && (
            <div className="p-3 sm:p-6">
              <h2 className="mb-4 flex items-center text-lg font-bold sm:mb-6 sm:text-2xl">
                <Crown className="mr-2 h-5 w-5 shrink-0 text-gold sm:h-6 sm:w-6" />
                Most League Wins
              </h2>
              {winsData.length === 0 ? (
                <div className="py-12 text-center text-neutral-500">
                  <Trophy className="mx-auto mb-4 h-16 w-16 text-neutral-300" />
                  <p>No league wins recorded yet.</p>
                  <p className="text-sm">Join leagues and start competing!</p>
                </div>
              ) : (
                <div className="space-y-3 sm:space-y-4">
                  {visibleWins.map((item, index) => (
                    <div key={item.row.user_id}>
                      {item.rank > TOP_LEADERBOARD_COUNT && visibleWins[index - 1]?.rank <= TOP_LEADERBOARD_COUNT && (
                        <p className="mb-2 text-sm font-medium text-neutral-500">Your rank</p>
                      )}
                      <BoardRow
                        rankIcon={getRankIcon(item.rank - 1)}
                        avatarUrl={item.row.avatar_url}
                        title={`${item.row.username}${item.row.user_id === user?.id ? ' (You)' : ''}`}
                        subtitle={<p className="truncate text-xs text-neutral-600 sm:text-sm">{item.row.total_leagues} leagues</p>}
                        value={`${item.row.wins} wins`}
                        detail={<div className="truncate text-xs text-neutral-600 sm:text-sm">{formatGems(item.row.total_prize_money || 0)}</div>}
                        highlight={item.row.user_id === user?.id}
                      />
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Total Points Leaderboard */}
          {activeTab === 'points' && (
            <div className="p-3 sm:p-6">
              <h2 className="mb-4 flex items-center text-lg font-bold sm:mb-6 sm:text-2xl">
                <Target className="mr-2 h-5 w-5 shrink-0 text-gold sm:h-6 sm:w-6" />
                Total Points
              </h2>
              {pointsData.length === 0 ? (
                <div className="py-12 text-center text-neutral-500">
                  <Target className="mx-auto mb-4 h-16 w-16 text-neutral-300" />
                  <p>No points recorded yet.</p>
                  <p className="text-sm">Set lineups and earn points!</p>
                </div>
              ) : (
                <div className="space-y-3 sm:space-y-4">
                  {visiblePoints.map((item, index) => (
                    <div key={item.row.user_id}>
                      {item.rank > TOP_LEADERBOARD_COUNT && visiblePoints[index - 1]?.rank <= TOP_LEADERBOARD_COUNT && (
                        <p className="mb-2 text-sm font-medium text-neutral-500">Your rank</p>
                      )}
                      <BoardRow
                        rankIcon={getRankIcon(item.rank - 1)}
                        avatarUrl={item.row.avatar_url}
                        title={`${item.row.username}${item.row.user_id === user?.id ? ' (You)' : ''}`}
                        subtitle={
                          <p className="truncate text-xs text-neutral-600 sm:text-sm">
                            {item.row.leagues_played} leagues • {item.row.average_points_per_league?.toFixed(1)} avg
                          </p>
                        }
                        value={`${formatPoints(item.row.total_points)} pts`}
                        detail={
                          <div className="mt-1 text-[11px] font-semibold leading-tight sm:text-xs">
                            <span className="text-green-700">+{formatPoints(item.row.points_won)}</span>
                            <span className="text-neutral-400"> · </span>
                            <span className="text-red-700">-{formatPoints(item.row.points_lost)}</span>
                          </div>
                        }
                        highlight={item.row.user_id === user?.id}
                      />
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Recent Winners */}
          {activeTab === 'recent' && (
            <div className="p-3 sm:p-6">
              <h2 className="mb-4 flex items-center text-lg font-bold sm:mb-6 sm:text-2xl">
                <Clock className="mr-2 h-5 w-5 shrink-0 text-gold sm:h-6 sm:w-6" />
                Recent Winners
              </h2>
              {recentWinners.length === 0 ? (
                <div className="py-12 text-center text-neutral-500">
                  <Clock className="mx-auto mb-4 h-16 w-16 text-neutral-300" />
                  <p>No recent winners.</p>
                  <p className="text-sm">Leagues need to end to see winners here.</p>
                </div>
              ) : (
                <div className="space-y-3 sm:space-y-4">
                  {visibleRecent.map((item, index) => (
                    <div key={`${item.row.user_id}-${item.row.league_name}-${item.rank}`}>
                      {item.rank > TOP_LEADERBOARD_COUNT && visibleRecent[index - 1]?.rank <= TOP_LEADERBOARD_COUNT && (
                        <p className="mb-2 text-sm font-medium text-neutral-500">Your rank</p>
                      )}
                      <BoardRow
                        rankIcon={<span className="text-sm font-bold text-neutral-600 sm:text-lg">{item.rank}</span>}
                        avatarUrl={item.row.avatar_url}
                        title={`${item.row.username}${item.row.user_id === user?.id ? ' (You)' : ''}`}
                        subtitle={<LeagueName name={item.row.league_name} />}
                        value={formatGems(item.row.prize_amount)}
                        detail={<div className="truncate text-xs text-neutral-600 sm:text-sm">{formatDate(item.row.won_date)}</div>}
                        highlight={item.row.user_id === user?.id}
                      />
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Weekly Top Performers */}
          {activeTab === 'weekly' && (
            <div className="p-3 sm:p-6">
              <div className="mb-4 sm:mb-6">
                <h2 className="mb-3 flex items-center text-lg font-bold sm:mb-4 sm:text-2xl">
                  <Calendar className="mr-2 h-5 w-5 shrink-0 text-gold sm:h-6 sm:w-6" />
                  Weekly Top Performers
                </h2>
                <div className="flex min-w-0 items-center gap-2">
                  <button
                    type="button"
                    onClick={() => navigateWeek('prev')}
                    className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg bg-royalBlue text-white"
                    aria-label="Previous week"
                  >
                    <ChevronLeft className="h-5 w-5" />
                  </button>
                  <div className="min-w-0 flex-1 truncate rounded-lg bg-neutral-100 px-3 py-2 text-center text-sm font-semibold text-neutral-900">
                    {formatWeekDisplay(selectedWeek)}
                  </div>
                  <button
                    type="button"
                    onClick={() => navigateWeek('next')}
                    disabled={!canNavigateNext()}
                    aria-label="Next week"
                    className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-lg ${
                      canNavigateNext()
                        ? 'bg-royalBlue text-white'
                        : 'cursor-not-allowed bg-neutral-300 text-neutral-500'
                    }`}
                  >
                    <ChevronRight className="h-5 w-5" />
                  </button>
                </div>
              </div>
              {weeklyPerformers.length === 0 ? (
                <div className="py-12 text-center text-neutral-500">
                  <Calendar className="mx-auto mb-4 h-16 w-16 text-neutral-300" />
                  <p>No performances recorded for this week.</p>
                  <p className="text-sm">Set lineups and earn points!</p>
                </div>
              ) : (
                <div className="space-y-3 sm:space-y-4">
                  {visibleWeekly.map((item, index) => (
                    <div key={`${item.row.user_id}-${item.row.league_name}-${item.rank}`}>
                      {item.rank > TOP_LEADERBOARD_COUNT && visibleWeekly[index - 1]?.rank <= TOP_LEADERBOARD_COUNT && (
                        <p className="mb-2 text-sm font-medium text-neutral-500">Your rank</p>
                      )}
                      <BoardRow
                        rankIcon={getRankIcon(item.rank - 1)}
                        avatarUrl={item.row.avatar_url}
                        title={`${item.row.username}${item.row.user_id === user?.id ? ' (You)' : ''}`}
                        subtitle={<LeagueName name={item.row.league_name} />}
                        value={`${item.row.week_points.toFixed(1)} pts`}
                        detail={<div className="text-xs text-neutral-600">this week</div>}
                        highlight={item.row.user_id === user?.id}
                      />
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

export default Leaderboard; 