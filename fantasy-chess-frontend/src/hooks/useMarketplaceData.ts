import { useState, useEffect, useCallback, useRef } from 'react';
import { CHESS_PLAYER_COLUMNS, supabase } from '../lib/supabase';
import { publicErrorMessage } from '../lib/publicError';
import { isAppBackgrounded, useAppResumeGeneration } from '../lib/appLifecycle';
import { ChessPlayer } from '../types';

interface MarketplaceData {
  allPlayers: ChessPlayer[];
  availablePlayers: ChessPlayer[];
  userTeam: ChessPlayer[];
  userCoinBalance: number | null;
  loading: boolean;
  error: string | null;
}

interface CacheEntry {
  data: any;
  timestamp: number;
  ttl: number; // Time to live in milliseconds
}

class DataCache {
  private cache = new Map<string, CacheEntry>();
  private readonly DEFAULT_TTL = 5 * 60 * 1000; // 5 minutes

  set(key: string, data: any, ttl: number = this.DEFAULT_TTL) {
    this.cache.set(key, {
      data,
      timestamp: Date.now(),
      ttl
    });
  }

  get(key: string): any | null {
    const entry = this.cache.get(key);
    if (!entry) return null;

    const isExpired = Date.now() - entry.timestamp > entry.ttl;
    if (isExpired) {
      this.cache.delete(key);
      return null;
    }

    return entry.data;
  }

  clear() {
    this.cache.clear();
  }

  // Clear specific patterns
  clearPattern(pattern: string) {
    for (const key of this.cache.keys()) {
      if (key.includes(pattern)) {
        this.cache.delete(key);
      }
    }
  }
}

const cache = new DataCache();

const PLAYER_COLUMNS = CHESS_PLAYER_COLUMNS

async function fetchPlayerPage(page: number, pageSize = 1000): Promise<ChessPlayer[]> {
  const { data, error } = await supabase
    .from('chess_players')
    .select(PLAYER_COLUMNS)
    .order('elo', { ascending: false })
    .range(page * pageSize, (page + 1) * pageSize - 1)

  if (error) throw error
  return (data || []) as ChessPlayer[]
}

export function useMarketplaceData(leagueId: string, userId: string | undefined, enabled = true) {
  const resumeGeneration = useAppResumeGeneration();
  const [data, setData] = useState<MarketplaceData>({
    allPlayers: [],
    availablePlayers: [],
    userTeam: [],
    userCoinBalance: null,
    loading: false,
    error: null
  });

  const abortControllerRef = useRef<AbortController | null>(null);

  const loadAllPlayers = useCallback(async (onChunk?: (players: ChessPlayer[]) => void): Promise<ChessPlayer[]> => {
    const cacheKey = 'all-players';
    const cached = cache.get(cacheKey);
    if (cached) {
      onChunk?.(cached);
      return cached;
    }

    let allPlayers: ChessPlayer[] = [];
    const pageSize = 1000;

    for (let page = 0; page <= 10; page += 1) {
      const players = await fetchPlayerPage(page, pageSize);
      if (players.length === 0) break;

      allPlayers = allPlayers.concat(players);
      onChunk?.(allPlayers);
      if (players.length < pageSize) break;
    }

    cache.set(cacheKey, allPlayers, 10 * 60 * 1000);
    return allPlayers;
  }, []);

  const loadUserTeam = useCallback(async (leagueId: string, userId: string): Promise<ChessPlayer[]> => {
    const { data: userTeam, error: teamError } = await supabase
      .from('teams')
      .select('player_ids')
      .eq('user_id', userId)
      .eq('league_id', leagueId)
      .single();

    if (teamError && teamError.code !== 'PGRST116') {
      throw teamError;
    }

    const userPlayerIds = userTeam?.player_ids || [];
    
    if (userPlayerIds.length === 0) {
      return [];
    }

    // Get player details
    const { data: players, error: playersError } = await supabase
      .from('chess_players')
      .select(PLAYER_COLUMNS)
      .in('id', userPlayerIds);

    if (playersError) throw playersError;

    return players || [];
  }, []);

  /**
   * A member whose league setup never finished has no team or coin row, which reads as
   * zero coins and an empty draft. Create the missing rows (100 coins, empty team) once.
   */
  const ensureMemberLeagueData = useCallback(async (leagueId: string, userId: string): Promise<boolean> => {
    const { data: league, error: leagueError } = await supabase
      .from('leagues')
      .select('member_ids')
      .eq('id', leagueId)
      .maybeSingle();
    if (leagueError || !(league?.member_ids || []).includes(userId)) return false;

    const { error } = await supabase.rpc('create_league_data_for_user', {
      user_id_input: userId,
      league_id_input: leagueId,
    });
    if (error) {
      console.error('Could not create missing league data:', error);
      return false;
    }
    return true;
  }, []);

  const loadUserCoinBalance = useCallback(async (leagueId: string, userId: string): Promise<number | null> => {
    const cacheKey = `coin-balance-${userId}-${leagueId}`;
    const cached = cache.get(cacheKey);
    if (cached !== null) {
      return cached;
    }

    const readBalance = () => supabase
      .from('league_coin_balances')
      .select('coin_balance')
      .eq('user_id', userId)
      .eq('league_id', leagueId)
      .maybeSingle();

    let { data: balance, error: balanceError } = await readBalance();
    if (balanceError) throw balanceError;

    if (!balance && await ensureMemberLeagueData(leagueId, userId)) {
      ({ data: balance, error: balanceError } = await readBalance());
      if (balanceError) throw balanceError;
    }

    if (!balance) return null;

    const coinBalance = Number(balance.coin_balance) || 0;
    cache.set(cacheKey, coinBalance, 1 * 60 * 1000); // Cache for 1 minute
    return coinBalance;
  }, [ensureMemberLeagueData]);

  const loadOwnedPlayerIds = useCallback(async (targetLeagueId: string): Promise<Set<string>> => {
    const { data: allTeams, error: teamsError } = await supabase
      .from('teams')
      .select('player_ids')
      .eq('league_id', targetLeagueId);

    if (teamsError) throw teamsError;

    const ownedPlayerIds = new Set<string>();
    allTeams?.forEach(team => {
      team.player_ids?.forEach((id: string) => ownedPlayerIds.add(id));
    });
    return ownedPlayerIds;
  }, []);

  const refreshAvailablePlayers = useCallback(async () => {
    if (!leagueId) return;

    try {
      const ownedPlayerIds = await loadOwnedPlayerIds(leagueId);
      setData(prev => ({
        ...prev,
        availablePlayers: prev.allPlayers.filter(player => !ownedPlayerIds.has(player.id)),
      }));
    } catch (error) {
      console.error('Error refreshing available players:', error);
    }
  }, [leagueId, loadOwnedPlayerIds]);

  const loadData = useCallback(async () => {
    if (!enabled || !leagueId || !userId) return;

    // Cancel previous request
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
    }
    abortControllerRef.current = new AbortController();

    try {
      setData(prev => ({
        ...prev,
        loading: prev.allPlayers.length === 0,
        error: null
      }));

      let ownedPlayerIds = new Set<string>();
      let userTeam: ChessPlayer[] = [];
      let userCoinBalance: number | null = null;
      let rosterReady = false;

      const publish = (allPlayers: ChessPlayer[]) => {
        if (!rosterReady || abortControllerRef.current?.signal.aborted) return;
        setData({
          allPlayers,
          availablePlayers: allPlayers.filter(player => !ownedPlayerIds.has(player.id)),
          userTeam,
          userCoinBalance,
          loading: false,
          error: null
        });
      };

      const playersPromise = loadAllPlayers(publish);
      const [team, balance, owned] = await Promise.all([
        loadUserTeam(leagueId, userId),
        loadUserCoinBalance(leagueId, userId),
        loadOwnedPlayerIds(leagueId)
      ]);
      userTeam = team;
      userCoinBalance = balance;
      ownedPlayerIds = owned;
      rosterReady = true;

      const allPlayers = await playersPromise;
      publish(allPlayers);

    } catch (error: any) {
      if (error.name === 'AbortError') {
        return; // Request was cancelled
      }
      
      console.error('Error loading marketplace data');
      setData(prev => ({
        ...prev,
        loading: false,
        error: publicErrorMessage(error, 'Failed to load marketplace data')
      }));
    }
  }, [enabled, leagueId, userId, loadAllPlayers, loadUserTeam, loadUserCoinBalance, loadOwnedPlayerIds]);

  // Refresh function to invalidate cache and reload
  const refresh = useCallback(() => {
    cache.clearPattern(leagueId);
    cache.clearPattern(userId || '');
    loadData();
  }, [leagueId, userId, loadData]);

  // Invalidate specific cache entries
  const invalidateCache = useCallback((pattern: string) => {
    cache.clearPattern(pattern);
  }, []);

  useEffect(() => {
    if (!enabled) {
      setData((prev) => ({ ...prev, loading: false, error: null }));
      return;
    }
    loadData();

    return () => {
      if (abortControllerRef.current) {
        abortControllerRef.current.abort();
      }
    };
  }, [loadData]);

  useEffect(() => {
    if (!leagueId || isAppBackgrounded()) return;

    const channel = supabase
      .channel(`marketplace-teams-${leagueId}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'teams', filter: `league_id=eq.${leagueId}` },
        () => {
          refreshAvailablePlayers();
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'league_player_ownership', filter: `league_id=eq.${leagueId}` },
        () => {
          refreshAvailablePlayers();
        }
      )
      .on(
        'postgres_changes',
        { event: 'UPDATE', schema: 'public', table: 'leagues', filter: `id=eq.${leagueId}` },
        () => {
          refreshAvailablePlayers();
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [leagueId, refreshAvailablePlayers, resumeGeneration]);

  return {
    ...data,
    refresh,
    refreshAvailablePlayers,
    invalidateCache
  };
}
