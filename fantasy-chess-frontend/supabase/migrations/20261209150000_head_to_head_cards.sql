-- Head-to-head cards. Additive only.
-- Does not change lineup points, the Monday 50 coins, standings, or the prize pot.
-- Nothing in the weekly jobs calls these functions yet.
--
-- A league of 20 or fewer gets a circle: a new opponent each Tuesday, and the bye
-- moves when the count is odd. A league over 20 gets no card. Past Tuesdays are
-- not written. The card is written once.
--
-- Coins: 20 to the winner, paid by award_head_to_head_coins only after that
-- Tuesday is over in America/New_York. The loser is not charged. A draw pays 0.
-- A bye is paid 20 only when that lineup beats the median score of managers who
-- had a real opponent. Apply this file in the Supabase SQL editor.

CREATE TABLE IF NOT EXISTS public.head_to_head_matches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  league_id uuid NOT NULL REFERENCES public.leagues(id) ON DELETE CASCADE,
  week_date date NOT NULL,
  lineup_week date GENERATED ALWAYS AS (week_date - 1) STORED,
  round_number integer NOT NULL CHECK (round_number > 0),
  home_id uuid NOT NULL,
  away_id uuid,
  home_points numeric,
  away_points numeric,
  median_points numeric,
  outcome text,
  winner_id uuid,
  coins_awarded integer,
  coins_awarded_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT head_to_head_matches_tuesday CHECK (EXTRACT(DOW FROM week_date) = 2),
  CONSTRAINT head_to_head_matches_pair CHECK (
    away_id IS NULL OR (home_id < away_id AND home_id <> away_id)
  ),
  CONSTRAINT head_to_head_matches_outcome CHECK (
    outcome IS NULL OR outcome IN (
      'win_home', 'win_away', 'draw', 'bye_win', 'bye_loss', 'bye_draw'
    )
  ),
  CONSTRAINT head_to_head_matches_coins CHECK (
    coins_awarded IS NULL OR coins_awarded IN (0, 20)
  )
);

CREATE UNIQUE INDEX IF NOT EXISTS head_to_head_matches_home_week_uidx
  ON public.head_to_head_matches (league_id, week_date, home_id);

CREATE INDEX IF NOT EXISTS head_to_head_matches_week_idx
  ON public.head_to_head_matches (week_date);

CREATE INDEX IF NOT EXISTS head_to_head_matches_league_idx
  ON public.head_to_head_matches (league_id, week_date);

COMMENT ON TABLE public.head_to_head_matches IS
  'Weekly head-to-head card. away_id null is a bye. Scores and the 20-coin bonus are filled by award_head_to_head_coins.';

CREATE OR REPLACE FUNCTION public.guard_head_to_head_one_match_per_manager()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF NEW.away_id IS NOT NULL AND NEW.home_id = NEW.away_id THEN
    RAISE EXCEPTION 'A manager cannot play themselves';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.head_to_head_matches AS m
    WHERE m.league_id = NEW.league_id
      AND m.week_date = NEW.week_date
      AND m.id IS DISTINCT FROM NEW.id
      AND (
        m.home_id = NEW.home_id
        OR m.away_id IS NOT DISTINCT FROM NEW.home_id
        OR (
          NEW.away_id IS NOT NULL
          AND (m.home_id = NEW.away_id OR m.away_id IS NOT DISTINCT FROM NEW.away_id)
        )
      )
  ) THEN
    RAISE EXCEPTION 'A manager already has a match this Tuesday';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_head_to_head_one_match_per_manager
  ON public.head_to_head_matches;

CREATE TRIGGER trg_guard_head_to_head_one_match_per_manager
  BEFORE INSERT OR UPDATE ON public.head_to_head_matches
  FOR EACH ROW EXECUTE FUNCTION public.guard_head_to_head_one_match_per_manager();

ALTER TABLE public.head_to_head_matches ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS head_to_head_matches_member_read ON public.head_to_head_matches;

CREATE POLICY head_to_head_matches_member_read
  ON public.head_to_head_matches
  FOR SELECT
  TO authenticated
  USING ((SELECT public.user_is_league_participant(league_id)));

REVOKE ALL ON TABLE public.head_to_head_matches FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.head_to_head_matches TO authenticated;
GRANT ALL ON TABLE public.head_to_head_matches TO service_role;

REVOKE ALL ON FUNCTION public.guard_head_to_head_one_match_per_manager()
  FROM PUBLIC, anon, authenticated;

-- Builds the circle for one league. Writes future Tuesdays only, America/New_York.
-- A second call does not reshuffle a card that already has rows.
CREATE OR REPLACE FUNCTION public.generate_head_to_head_card(p_league_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_league public.leagues%ROWTYPE;
  v_members uuid[];
  v_roster uuid[];
  v_id uuid;
  v_count integer;
  v_today date;
  v_cursor date;
  v_tuesdays date[];
  v_arr uuid[];
  v_n integer;
  v_rounds integer;
  v_round integer;
  v_i integer;
  v_week date;
  v_a uuid;
  v_b uuid;
  v_home uuid;
  v_away uuid;
  v_inserted integer := 0;
  v_existing integer;
BEGIN
  SELECT * INTO v_league
  FROM public.leagues
  WHERE id = p_league_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'status', 'league_not_found');
  END IF;

  SELECT count(*) INTO v_existing
  FROM public.head_to_head_matches
  WHERE league_id = p_league_id;

  IF v_existing > 0 THEN
    RETURN jsonb_build_object(
      'success', true,
      'status', 'already_exists',
      'league_id', p_league_id,
      'matches', v_existing
    );
  END IF;

  v_members := COALESCE(v_league.member_ids, ARRAY[]::uuid[]);
  v_roster := ARRAY[]::uuid[];
  FOREACH v_id IN ARRAY v_members LOOP
    IF v_id IS NULL OR v_id = ANY (v_roster) THEN
      CONTINUE;
    END IF;
    v_roster := v_roster || v_id;
  END LOOP;

  v_count := COALESCE(cardinality(v_roster), 0);
  IF v_count > 20 THEN
    RETURN jsonb_build_object(
      'success', true,
      'status', 'over_20',
      'league_id', p_league_id,
      'managers', v_count
    );
  END IF;
  IF v_count < 2 THEN
    RETURN jsonb_build_object(
      'success', true,
      'status', 'too_few_managers',
      'league_id', p_league_id,
      'managers', v_count
    );
  END IF;

  IF v_league.start_date IS NULL OR v_league.end_date IS NULL OR v_league.start_date > v_league.end_date THEN
    RETURN jsonb_build_object(
      'success', false,
      'status', 'missing_dates',
      'league_id', p_league_id
    );
  END IF;

  v_today := (pg_catalog.timezone('America/New_York', pg_catalog.now()))::date;
  v_cursor := v_league.start_date;
  WHILE EXTRACT(DOW FROM v_cursor) <> 2 LOOP
    v_cursor := v_cursor + 1;
    IF v_cursor > v_league.end_date THEN
      RETURN jsonb_build_object(
        'success', true,
        'status', 'no_future_tuesdays',
        'league_id', p_league_id,
        'managers', v_count
      );
    END IF;
  END LOOP;

  v_tuesdays := ARRAY[]::date[];
  WHILE v_cursor <= v_league.end_date LOOP
    IF v_cursor >= v_today THEN
      v_tuesdays := v_tuesdays || v_cursor;
    END IF;
    v_cursor := v_cursor + 7;
  END LOOP;

  IF COALESCE(cardinality(v_tuesdays), 0) = 0 THEN
    RETURN jsonb_build_object(
      'success', true,
      'status', 'no_future_tuesdays',
      'league_id', p_league_id,
      'managers', v_count
    );
  END IF;

  -- Circle: fix the first manager, rotate the rest. An odd count gets one bye
  -- per round, and that bye moves. Stop when this month's remaining Tuesdays run out.
  v_arr := v_roster;
  IF v_count % 2 = 1 THEN
    v_arr := v_arr || ARRAY[NULL]::uuid[];
  END IF;
  v_n := cardinality(v_arr);
  v_rounds := v_n - 1;

  FOR v_round IN 1..v_rounds LOOP
    IF v_round > cardinality(v_tuesdays) THEN
      EXIT;
    END IF;
    v_week := v_tuesdays[v_round];

    FOR v_i IN 1..(v_n / 2) LOOP
      v_a := v_arr[v_i];
      v_b := v_arr[v_n - v_i + 1];
      v_home := NULL;
      v_away := NULL;

      IF v_a IS NULL AND v_b IS NOT NULL THEN
        v_home := v_b;
      ELSIF v_b IS NULL AND v_a IS NOT NULL THEN
        v_home := v_a;
      ELSIF v_a IS NOT NULL AND v_b IS NOT NULL THEN
        IF v_a < v_b THEN
          v_home := v_a;
          v_away := v_b;
        ELSE
          v_home := v_b;
          v_away := v_a;
        END IF;
      END IF;

      IF v_home IS NOT NULL THEN
        INSERT INTO public.head_to_head_matches (
          league_id, week_date, round_number, home_id, away_id
        ) VALUES (
          p_league_id, v_week, v_round, v_home, v_away
        );
        v_inserted := v_inserted + 1;
      END IF;
    END LOOP;

    IF v_n > 2 THEN
      v_arr := v_arr[1:1] || v_arr[v_n:v_n] || v_arr[2:v_n - 1];
    END IF;
  END LOOP;

  RETURN jsonb_build_object(
    'success', true,
    'status', 'created',
    'league_id', p_league_id,
    'managers', v_count,
    'matches', v_inserted,
    'first_week', v_tuesdays[1],
    'last_week', v_tuesdays[cardinality(v_tuesdays)]
  );
END;
$$;

-- Scores the Tuesday from that week's lineup points and pays 20 coins once.
-- Refuses to pay while that Tuesday is still today or still ahead in New York,
-- so an early run cannot lock in a partial score. A second call after payment
-- does not pay again and does not change the result.
CREATE OR REPLACE FUNCTION public.award_head_to_head_coins(p_week_date date)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_today date;
  v_league uuid;
  v_median numeric;
  v_match public.head_to_head_matches%ROWTYPE;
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
    SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY s.points)
    INTO v_median
    FROM (
      SELECT m.home_points AS points
      FROM public.head_to_head_matches AS m
      WHERE m.league_id = v_league
        AND m.week_date = p_week_date
        AND m.away_id IS NOT NULL
      UNION ALL
      SELECT m.away_points
      FROM public.head_to_head_matches AS m
      WHERE m.league_id = v_league
        AND m.week_date = p_week_date
        AND m.away_id IS NOT NULL
    ) AS s;

    UPDATE public.head_to_head_matches AS m
    SET
      median_points = v_median,
      outcome = CASE
        WHEN v_median IS NULL THEN 'bye_draw'
        WHEN m.home_points > v_median THEN 'bye_win'
        WHEN m.home_points < v_median THEN 'bye_loss'
        ELSE 'bye_draw'
      END,
      winner_id = CASE
        WHEN v_median IS NOT NULL AND m.home_points > v_median THEN m.home_id
        ELSE NULL
      END
    WHERE m.league_id = v_league
      AND m.week_date = p_week_date
      AND m.away_id IS NULL
      AND m.coins_awarded_at IS NULL;

    UPDATE public.head_to_head_matches AS m
    SET
      outcome = CASE
        WHEN m.home_points > m.away_points THEN 'win_home'
        WHEN m.away_points > m.home_points THEN 'win_away'
        ELSE 'draw'
      END,
      winner_id = CASE
        WHEN m.home_points > m.away_points THEN m.home_id
        WHEN m.away_points > m.home_points THEN m.away_id
        ELSE NULL
      END
    WHERE m.league_id = v_league
      AND m.week_date = p_week_date
      AND m.away_id IS NOT NULL
      AND m.coins_awarded_at IS NULL;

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

REVOKE ALL ON FUNCTION public.generate_head_to_head_card(uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.generate_head_to_head_card(uuid) TO service_role;

REVOKE ALL ON FUNCTION public.award_head_to_head_coins(date)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.award_head_to_head_coins(date) TO service_role;
