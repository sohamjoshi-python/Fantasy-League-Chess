-- Head-to-head is five rating battles, not the lineup total.
-- Season standings and the prize pot stay the lineup total. The loser is not charged.
-- Slot 1 is each side's highest-rated starter. A battle is that player's fantasy
-- points for the Tuesday. More battle wins earns 20 coins. A split pays 0.
-- A bye plays the median score at each slot among managers who had an opponent.
-- An empty slot loses to a real player. Apply this file in the Supabase SQL editor.

CREATE TABLE IF NOT EXISTS public.head_to_head_duels (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  match_id uuid NOT NULL REFERENCES public.head_to_head_matches(id) ON DELETE CASCADE,
  league_id uuid NOT NULL REFERENCES public.leagues(id) ON DELETE CASCADE,
  slot smallint NOT NULL CHECK (slot BETWEEN 1 AND 5),
  home_player_id uuid,
  away_player_id uuid,
  home_name text,
  away_name text,
  home_points numeric,
  away_points numeric,
  result text NOT NULL CHECK (result IN ('home', 'away', 'draw')),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (match_id, slot)
);

CREATE INDEX IF NOT EXISTS head_to_head_duels_league_idx
  ON public.head_to_head_duels (league_id, match_id, slot);

COMMENT ON TABLE public.head_to_head_duels IS
  'One battle on a head-to-head card. Slot 1 is the highest-rated starter. The match winner is whoever wins more battles.';

ALTER TABLE public.head_to_head_duels ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS head_to_head_duels_member_read ON public.head_to_head_duels;

CREATE POLICY head_to_head_duels_member_read
  ON public.head_to_head_duels
  FOR SELECT
  TO authenticated
  USING ((SELECT public.user_is_league_participant(league_id)));

REVOKE ALL ON TABLE public.head_to_head_duels FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.head_to_head_duels TO authenticated;
GRANT ALL ON TABLE public.head_to_head_duels TO service_role;

-- The five starters, highest rating first. Points are that player's games on the Tuesday.
CREATE OR REPLACE FUNCTION public.head_to_head_slots(
  p_league_id uuid,
  p_manager_id uuid,
  p_monday date,
  p_game_date text
)
RETURNS TABLE (
  slot integer,
  player_id uuid,
  player_name text,
  points numeric
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  WITH lineup AS (
    SELECT l.player_ids
    FROM public.lineups AS l
    WHERE l.league_id = p_league_id
      AND l.week_start_date = p_monday
      AND (
        (l.user_id = p_manager_id AND l.bot_id IS NULL)
        OR l.bot_id = p_manager_id
      )
    ORDER BY l.created_at DESC
    LIMIT 1
  ),
  picked AS (
    SELECT
      cp.id,
      cp.name,
      COALESCE(cp.elo, 0) AS elo,
      COALESCE((
        SELECT SUM(
          CASE
            WHEN lower(g.white) = lower(cp.name) THEN g.white_points
            WHEN lower(g.black) = lower(cp.name) THEN g.black_points
            ELSE 0
          END
        )
        FROM public.games AS g
        WHERE g.date = p_game_date
          AND (
            lower(g.white) = lower(cp.name)
            OR lower(g.black) = lower(cp.name)
          )
      ), 0) AS points
    FROM lineup
    JOIN public.chess_players AS cp ON cp.id = ANY (lineup.player_ids)
  ),
  ranked AS (
    SELECT
      picked.id,
      picked.name,
      picked.points,
      row_number() OVER (ORDER BY picked.elo DESC, picked.name) AS slot
    FROM picked
  )
  SELECT ranked.slot::integer, ranked.id, ranked.name, ranked.points
  FROM ranked
  WHERE ranked.slot <= 5;
$$;

REVOKE ALL ON FUNCTION public.head_to_head_slots(uuid, uuid, date, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.head_to_head_slots(uuid, uuid, date, text) TO service_role;

-- Still refuses to pay until the Tuesday is over in America/New_York, and a
-- second call does not pay a match that already has coins_awarded_at.
CREATE OR REPLACE FUNCTION public.award_head_to_head_coins(p_week_date date)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_today date;
  v_game_date text;
  v_league uuid;
  v_match public.head_to_head_matches%ROWTYPE;
  v_home_wins integer;
  v_away_wins integer;
  v_has_real boolean;
  v_winner uuid;
  v_is_bot boolean;
  v_balance integer;
  v_rows integer;
  v_matches integer := 0;
  v_paid integer := 0;
  v_unpaid integer := 0;
  v_no_coins integer := 0;
BEGIN
  IF p_week_date IS NULL OR EXTRACT(DOW FROM p_week_date) <> 2 THEN
    RETURN jsonb_build_object('success', false, 'status', 'not_a_tuesday');
  END IF;

  v_today := (pg_catalog.timezone('America/New_York', pg_catalog.now()))::date;
  IF v_today <= p_week_date THEN
    RETURN jsonb_build_object(
      'success', true,
      'status', 'tuesday_not_complete',
      'week_date', p_week_date
    );
  END IF;

  v_game_date := to_char(p_week_date, 'YYYY.MM.DD');

  PERFORM 1
  FROM public.head_to_head_matches
  WHERE week_date = p_week_date
  FOR UPDATE;

  UPDATE public.head_to_head_matches AS m
  SET
    home_points = COALESCE((
      SELECT SUM(l.total_points)
      FROM public.lineups AS l
      WHERE l.league_id = m.league_id
        AND l.week_start_date = m.lineup_week
        AND (
          (l.user_id = m.home_id AND l.bot_id IS NULL)
          OR l.bot_id = m.home_id
        )
    ), 0),
    away_points = CASE
      WHEN m.away_id IS NULL THEN NULL
      ELSE COALESCE((
        SELECT SUM(l.total_points)
        FROM public.lineups AS l
        WHERE l.league_id = m.league_id
          AND l.week_start_date = m.lineup_week
          AND (
            (l.user_id = m.away_id AND l.bot_id IS NULL)
            OR l.bot_id = m.away_id
          )
      ), 0)
    END
  WHERE m.week_date = p_week_date
    AND m.coins_awarded_at IS NULL;

  FOR v_league IN
    SELECT DISTINCT league_id
    FROM public.head_to_head_matches
    WHERE week_date = p_week_date
      AND coins_awarded_at IS NULL
  LOOP
    FOR v_match IN
      SELECT *
      FROM public.head_to_head_matches
      WHERE league_id = v_league
        AND week_date = p_week_date
        AND away_id IS NOT NULL
        AND coins_awarded_at IS NULL
      FOR UPDATE
    LOOP
      DELETE FROM public.head_to_head_duels WHERE match_id = v_match.id;

      INSERT INTO public.head_to_head_duels (
        match_id, league_id, slot,
        home_player_id, away_player_id,
        home_name, away_name,
        home_points, away_points,
        result
      )
      SELECT
        v_match.id,
        v_match.league_id,
        COALESCE(h.slot, a.slot),
        h.player_id,
        a.player_id,
        h.player_name,
        a.player_name,
        h.points,
        a.points,
        CASE
          WHEN h.player_id IS NULL THEN 'away'
          WHEN a.player_id IS NULL THEN 'home'
          WHEN h.points > a.points THEN 'home'
          WHEN a.points > h.points THEN 'away'
          ELSE 'draw'
        END
      FROM public.head_to_head_slots(
        v_match.league_id, v_match.home_id, v_match.lineup_week, v_game_date
      ) AS h
      FULL JOIN public.head_to_head_slots(
        v_match.league_id, v_match.away_id, v_match.lineup_week, v_game_date
      ) AS a ON a.slot = h.slot
      WHERE h.player_id IS NOT NULL OR a.player_id IS NOT NULL;

      SELECT
        count(*) FILTER (WHERE result = 'home'),
        count(*) FILTER (WHERE result = 'away')
      INTO v_home_wins, v_away_wins
      FROM public.head_to_head_duels
      WHERE match_id = v_match.id;

      UPDATE public.head_to_head_matches
      SET
        outcome = CASE
          WHEN v_home_wins > v_away_wins THEN 'win_home'
          WHEN v_away_wins > v_home_wins THEN 'win_away'
          ELSE 'draw'
        END,
        winner_id = CASE
          WHEN v_home_wins > v_away_wins THEN home_id
          WHEN v_away_wins > v_home_wins THEN away_id
          ELSE NULL
        END
      WHERE id = v_match.id;
    END LOOP;

    SELECT EXISTS (
      SELECT 1
      FROM public.head_to_head_matches
      WHERE league_id = v_league
        AND week_date = p_week_date
        AND away_id IS NOT NULL
    ) INTO v_has_real;

    FOR v_match IN
      SELECT *
      FROM public.head_to_head_matches
      WHERE league_id = v_league
        AND week_date = p_week_date
        AND away_id IS NULL
        AND coins_awarded_at IS NULL
      FOR UPDATE
    LOOP
      DELETE FROM public.head_to_head_duels WHERE match_id = v_match.id;

      IF v_has_real THEN
        INSERT INTO public.head_to_head_duels (
          match_id, league_id, slot,
          home_player_id, away_player_id,
          home_name, away_name,
          home_points, away_points,
          result
        )
        SELECT
          v_match.id,
          v_match.league_id,
          h.slot,
          h.player_id,
          NULL,
          h.player_name,
          'The middle',
          h.points,
          med.points,
          CASE
            WHEN med.points IS NULL THEN 'home'
            WHEN h.points > med.points THEN 'home'
            WHEN h.points < med.points THEN 'away'
            ELSE 'draw'
          END
        FROM public.head_to_head_slots(
          v_match.league_id, v_match.home_id, v_match.lineup_week, v_game_date
        ) AS h
        LEFT JOIN LATERAL (
          SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY pts) AS points
          FROM (
            SELECT d.home_points AS pts
            FROM public.head_to_head_duels AS d
            JOIN public.head_to_head_matches AS m ON m.id = d.match_id
            WHERE m.league_id = v_match.league_id
              AND m.week_date = p_week_date
              AND m.away_id IS NOT NULL
              AND d.slot = h.slot
              AND d.home_player_id IS NOT NULL
            UNION ALL
            SELECT d.away_points
            FROM public.head_to_head_duels AS d
            JOIN public.head_to_head_matches AS m ON m.id = d.match_id
            WHERE m.league_id = v_match.league_id
              AND m.week_date = p_week_date
              AND m.away_id IS NOT NULL
              AND d.slot = h.slot
              AND d.away_player_id IS NOT NULL
          ) AS samples
        ) AS med ON true;
      END IF;

      SELECT
        count(*) FILTER (WHERE result = 'home'),
        count(*) FILTER (WHERE result = 'away')
      INTO v_home_wins, v_away_wins
      FROM public.head_to_head_duels
      WHERE match_id = v_match.id;

      UPDATE public.head_to_head_matches
      SET
        median_points = NULL,
        outcome = CASE
          WHEN NOT v_has_real THEN 'bye_draw'
          WHEN v_home_wins > v_away_wins THEN 'bye_win'
          WHEN v_away_wins > v_home_wins THEN 'bye_loss'
          ELSE 'bye_draw'
        END,
        winner_id = CASE
          WHEN v_has_real AND v_home_wins > v_away_wins THEN home_id
          ELSE NULL
        END
      WHERE id = v_match.id;
    END LOOP;

    FOR v_match IN
      SELECT *
      FROM public.head_to_head_matches
      WHERE league_id = v_league
        AND week_date = p_week_date
        AND coins_awarded_at IS NULL
        AND outcome IN ('win_home', 'win_away', 'bye_win')
        AND winner_id IS NOT NULL
      FOR UPDATE
    LOOP
      v_winner := v_match.winner_id;
      v_balance := NULL;

      SELECT EXISTS (
        SELECT 1 FROM public.bots AS b WHERE b.id = v_winner
      ) INTO v_is_bot;

      UPDATE public.league_coin_balances
      SET
        coin_balance = coin_balance + 20,
        updated_at = pg_catalog.now()
      WHERE id = (
        SELECT b.id
        FROM public.league_coin_balances AS b
        WHERE b.league_id = v_league
          AND (
            (v_is_bot AND b.bot_id = v_winner)
            OR (NOT v_is_bot AND b.user_id = v_winner)
          )
        ORDER BY b.created_at
        LIMIT 1
      )
      RETURNING coin_balance INTO v_balance;

      IF v_balance IS NULL THEN
        v_unpaid := v_unpaid + 1;
        CONTINUE;
      END IF;

      INSERT INTO public.coin_transactions (
        user_id, bot_id, league_id, transaction_type, amount, balance_after, description
      ) VALUES (
        CASE WHEN v_is_bot THEN NULL ELSE v_winner END,
        CASE WHEN v_is_bot THEN v_winner ELSE NULL END,
        v_league,
        'bonus',
        20,
        v_balance,
        'Head-to-head win'
      );

      UPDATE public.head_to_head_matches
      SET coins_awarded = 20, coins_awarded_at = pg_catalog.now()
      WHERE id = v_match.id;

      v_paid := v_paid + 1;
    END LOOP;

    UPDATE public.head_to_head_matches
    SET coins_awarded = 0, coins_awarded_at = pg_catalog.now()
    WHERE league_id = v_league
      AND week_date = p_week_date
      AND coins_awarded_at IS NULL
      AND outcome IS NOT NULL
      AND outcome NOT IN ('win_home', 'win_away', 'bye_win');

    GET DIAGNOSTICS v_rows = ROW_COUNT;
    v_no_coins := v_no_coins + v_rows;
  END LOOP;

  SELECT count(*) INTO v_matches
  FROM public.head_to_head_matches
  WHERE week_date = p_week_date;

  RETURN jsonb_build_object(
    'success', true,
    'status', 'awarded',
    'week_date', p_week_date,
    'matches', v_matches,
    'wins_paid', v_paid,
    'wins_unpaid', v_unpaid,
    'no_coins', v_no_coins
  );
END;
$$;

REVOKE ALL ON FUNCTION public.award_head_to_head_coins(date)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.award_head_to_head_coins(date) TO service_role;
