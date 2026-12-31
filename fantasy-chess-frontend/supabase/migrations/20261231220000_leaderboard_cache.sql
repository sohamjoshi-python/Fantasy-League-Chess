-- The wins and points leaderboards were recalculated from every lineup and game on each visit,
-- so a few dozen people opening the page together could overload the database.
-- Totals are now saved and recalculated at most once every 5 minutes, by the first visitor after
-- they expire. Everyone else gets the saved copy, even while a recalculation is running.
-- Usernames and avatars are still read live.

CREATE TABLE IF NOT EXISTS app_private.leaderboard_cache (
  board text PRIMARY KEY,
  entries jsonb NOT NULL,
  refreshed_at timestamptz NOT NULL
);

ALTER TABLE app_private.leaderboard_cache ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON app_private.leaderboard_cache FROM PUBLIC, anon, authenticated;

-- Same totals as before. Looking up white and black games separately lets each lookup match on
-- date and name directly instead of scanning a whole day of games per player.
CREATE OR REPLACE FUNCTION app_private.compute_total_points_leaderboard()
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
  WITH lineup_totals AS (
    SELECT
      lineups.user_id,
      COALESCE(SUM(lineups.total_points), 0)::numeric AS total_points,
      COUNT(DISTINCT lineups.league_id)::bigint AS leagues_played
    FROM public.lineups
    WHERE lineups.user_id IS NOT NULL
      AND COALESCE(lineups.total_points, 0) <> 0
    GROUP BY lineups.user_id
  ),
  lineup_players AS MATERIALIZED (
    SELECT
      lineups.user_id,
      REPLACE((lineups.week_start_date + INTERVAL '1 day')::date::text, '-', '.') AS game_date,
      chess_players.name
    FROM public.lineups
    JOIN public.chess_players ON chess_players.id = ANY(lineups.player_ids)
    WHERE lineups.user_id IS NOT NULL
  ),
  player_game_points AS (
    SELECT lp.user_id, COALESCE(games.white_points, 0)::numeric AS player_points
    FROM lineup_players lp
    JOIN public.games ON games.date = lp.game_date AND games.white = lp.name
    UNION ALL
    SELECT lp.user_id, COALESCE(games.black_points, 0)::numeric AS player_points
    FROM lineup_players lp
    JOIN public.games ON games.date = lp.game_date AND games.black = lp.name
    WHERE games.white IS DISTINCT FROM lp.name
  ),
  point_breakdown AS (
    SELECT
      pgp.user_id,
      COALESCE(SUM(GREATEST(pgp.player_points, 0)), 0)::numeric AS points_won,
      COALESCE(ABS(SUM(LEAST(pgp.player_points, 0))), 0)::numeric AS points_lost
    FROM player_game_points pgp
    GROUP BY pgp.user_id
  ),
  board AS (
    SELECT
      lt.user_id,
      lt.total_points,
      COALESCE(pb.points_won, GREATEST(lt.total_points, 0)) AS points_won,
      COALESCE(pb.points_lost, ABS(LEAST(lt.total_points, 0))) AS points_lost,
      lt.leagues_played,
      lt.total_points / lt.leagues_played AS average_points_per_league
    FROM lineup_totals lt
    JOIN public.users ON users.id = lt.user_id
    LEFT JOIN point_breakdown pb ON pb.user_id = lt.user_id
    WHERE lt.total_points <> 0
    ORDER BY lt.total_points DESC
    LIMIT 50
  )
  SELECT COALESCE(jsonb_agg(to_jsonb(board)), '[]'::jsonb) FROM board;
$function$;

-- Unchanged calculation, moved out of public.get_league_wins_leaderboard().
CREATE OR REPLACE FUNCTION app_private.compute_league_wins_leaderboard()
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
  WITH user_league_totals AS (
    SELECT
      ln.league_id,
      ln.user_id,
      l.buy_in,
      l.member_ids,
      SUM(ln.total_points) AS total_points
    FROM public.lineups ln
    JOIN public.leagues l ON ln.league_id = l.id
    WHERE l.end_date < CURRENT_DATE
    GROUP BY ln.league_id, ln.user_id, l.buy_in, l.member_ids
  ),
  league_winners AS (
    SELECT DISTINCT ON (ult.league_id)
      ult.league_id,
      ult.user_id AS winner_id,
      COALESCE(
        (
          SELECT p.amount
          FROM public.payouts p
          WHERE p.league_id = ult.league_id
            AND p.user_id = ult.user_id
          ORDER BY p.rank, p.amount DESC
          LIMIT 1
        ),
        public.league_place_payout(
          COALESCE(ult.buy_in, 0)::integer,
          (
            SELECT COUNT(*)::integer
            FROM unnest(COALESCE(ult.member_ids, ARRAY[]::uuid[])) AS member(member_id)
            JOIN public.users paying ON paying.id = member.member_id
            WHERE NOT EXISTS (
              SELECT 1 FROM public.bots b WHERE b.id = member.member_id
            )
          ),
          1
        )::numeric
      ) AS prize
    FROM user_league_totals ult
    ORDER BY ult.league_id, ult.total_points DESC, ult.user_id
  ),
  board AS (
    SELECT
      u.id AS user_id,
      COUNT(DISTINCT lw.league_id)::bigint AS wins,
      COUNT(DISTINCT CASE WHEN u.id = ANY(l.member_ids) THEN l.id END)::bigint AS total_leagues,
      COALESCE(SUM(lw.prize), 0)::numeric AS total_prize_money
    FROM public.users u
    INNER JOIN league_winners lw ON u.id = lw.winner_id
    LEFT JOIN public.leagues l ON u.id = ANY(l.member_ids) AND l.end_date < CURRENT_DATE
    GROUP BY u.id
    HAVING COUNT(DISTINCT lw.league_id) > 0
    ORDER BY COUNT(DISTINCT lw.league_id) DESC, COALESCE(SUM(lw.prize), 0) DESC
    LIMIT 50
  )
  SELECT COALESCE(jsonb_agg(to_jsonb(board)), '[]'::jsonb) FROM board;
$function$;

CREATE OR REPLACE FUNCTION app_private.cached_leaderboard(p_board text)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_max_age constant interval := interval '5 minutes';
  v_lock constant bigint := hashtextextended('leaderboard_cache:' || p_board, 0);
  v_entries jsonb;
  v_refreshed_at timestamptz;
BEGIN
  SELECT c.entries, c.refreshed_at INTO v_entries, v_refreshed_at
  FROM app_private.leaderboard_cache c WHERE c.board = p_board;

  IF v_refreshed_at > clock_timestamp() - v_max_age THEN
    RETURN v_entries;
  END IF;

  -- One visitor recalculates. Others use the saved copy, or wait if there isn't one yet.
  IF v_entries IS NULL THEN
    PERFORM pg_advisory_xact_lock(v_lock);
  ELSIF NOT pg_try_advisory_xact_lock(v_lock) THEN
    RETURN v_entries;
  END IF;

  -- Someone else may have finished recalculating just before we got the lock.
  SELECT c.entries, c.refreshed_at INTO v_entries, v_refreshed_at
  FROM app_private.leaderboard_cache c WHERE c.board = p_board;
  IF v_refreshed_at > clock_timestamp() - v_max_age THEN
    RETURN v_entries;
  END IF;

  v_entries := CASE p_board
    WHEN 'points' THEN app_private.compute_total_points_leaderboard()
    WHEN 'wins' THEN app_private.compute_league_wins_leaderboard()
  END;
  IF v_entries IS NULL THEN
    RAISE EXCEPTION 'Unknown leaderboard: %', p_board;
  END IF;

  INSERT INTO app_private.leaderboard_cache AS c (board, entries, refreshed_at)
  VALUES (p_board, v_entries, clock_timestamp())
  ON CONFLICT (board) DO UPDATE
    SET entries = EXCLUDED.entries, refreshed_at = EXCLUDED.refreshed_at;

  RETURN v_entries;
END;
$function$;

REVOKE ALL ON FUNCTION app_private.compute_total_points_leaderboard() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION app_private.compute_league_wins_leaderboard() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION app_private.cached_leaderboard(text) FROM PUBLIC, anon, authenticated;

-- public.get_total_points_leaderboard() already calls this one, so the site needs no change.
CREATE OR REPLACE FUNCTION app_private.get_total_points_leaderboard()
RETURNS TABLE(user_id uuid, username text, total_points numeric, points_won numeric, points_lost numeric, leagues_played bigint, average_points_per_league numeric, avatar_url text)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
BEGIN
  RETURN QUERY
  SELECT u.id, u.username, e.total_points, e.points_won, e.points_lost,
         e.leagues_played, e.average_points_per_league, u.selected_avatar_url
  FROM jsonb_to_recordset(app_private.cached_leaderboard('points')) AS e(
    user_id uuid, total_points numeric, points_won numeric, points_lost numeric,
    leagues_played bigint, average_points_per_league numeric
  )
  JOIN public.users u ON u.id = e.user_id
  ORDER BY e.total_points DESC, u.id;
END;
$function$;

CREATE OR REPLACE FUNCTION public.get_league_wins_leaderboard()
RETURNS TABLE(user_id uuid, username text, wins bigint, total_leagues bigint, total_prize_money numeric)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
BEGIN
  RETURN QUERY
  SELECT u.id, u.username, e.wins, e.total_leagues, e.total_prize_money
  FROM jsonb_to_recordset(app_private.cached_leaderboard('wins')) AS e(
    user_id uuid, wins bigint, total_leagues bigint, total_prize_money numeric
  )
  JOIN public.users u ON u.id = e.user_id
  ORDER BY e.wins DESC, e.total_prize_money DESC, u.id;
END;
$function$;
