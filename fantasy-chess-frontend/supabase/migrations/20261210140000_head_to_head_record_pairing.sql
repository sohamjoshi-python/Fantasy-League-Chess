-- Leagues over 20 are paired by the closest record not yet played.
-- The upcoming Tuesday is kept, and the Tuesday after it is shown as well
-- so managers can trade for the next round. That later week is rewritten
-- until the upcoming Tuesday's date has passed. 20 or fewer still get the
-- circle, once. Same battles and the same 20 coins. The month is still
-- ranked by lineup points.

CREATE OR REPLACE FUNCTION public.schedule_record_pairing(
  p_league_id uuid,
  p_roster uuid[],
  p_week date
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_order uuid[];
  v_pool uuid[];
  v_bye uuid;
  v_a uuid;
  v_b uuid;
  v_partner uuid;
  v_home uuid;
  v_away uuid;
  v_i integer;
  v_played boolean;
  v_inserted integer := 0;
  v_round integer;
  v_existing integer;
  v_count integer;
BEGIN
  v_count := COALESCE(pg_catalog.cardinality(p_roster), 0);

  SELECT count(*) INTO v_existing
  FROM public.head_to_head_matches
  WHERE league_id = p_league_id
    AND week_date = p_week;

  IF v_existing > 0 THEN
    RETURN jsonb_build_object(
      'success', true,
      'status', 'already_exists',
      'league_id', p_league_id,
      'managers', v_count,
      'matches', v_existing,
      'first_week', p_week,
      'last_week', p_week
    );
  END IF;

  SELECT COALESCE(array_agg(s.id ORDER BY s.record DESC, s.points DESC, s.byes ASC, s.id ASC), ARRAY[]::uuid[])
  INTO v_order
  FROM (
    SELECT
      r.id,
      COALESCE(SUM(
        CASE
          WHEN m.winner_id = r.id THEN 1
          WHEN m.outcome IN ('draw', 'bye_draw') THEN 0.5
          ELSE 0
        END
      ), 0) AS record,
      COALESCE(SUM(
        CASE
          WHEN m.home_id = r.id THEN COALESCE(m.home_points, 0)
          WHEN m.away_id = r.id THEN COALESCE(m.away_points, 0)
          ELSE 0
        END
      ), 0) AS points,
      COALESCE(SUM(
        CASE
          WHEN m.away_id IS NULL AND m.home_id = r.id THEN 1
          ELSE 0
        END
      ), 0) AS byes
    FROM unnest(p_roster) AS r(id)
    LEFT JOIN public.head_to_head_matches AS m
      ON m.league_id = p_league_id
      AND m.outcome IS NOT NULL
      AND (m.home_id = r.id OR m.away_id = r.id)
    GROUP BY r.id
  ) AS s;

  v_bye := NULL;
  IF v_count % 2 = 1 THEN
    SELECT o.id INTO v_bye
    FROM unnest(v_order) WITH ORDINALITY AS o(id, ord)
    ORDER BY (
      SELECT count(*)
      FROM public.head_to_head_matches AS m
      WHERE m.league_id = p_league_id
        AND m.away_id IS NULL
        AND m.home_id = o.id
    ) ASC, o.ord DESC
    LIMIT 1;
  END IF;

  v_pool := v_order;
  IF v_bye IS NOT NULL THEN
    v_pool := pg_catalog.array_remove(v_pool, v_bye);
  END IF;

  SELECT COALESCE(MAX(round_number), 0) + 1
  INTO v_round
  FROM public.head_to_head_matches
  WHERE league_id = p_league_id;

  IF v_bye IS NOT NULL THEN
    INSERT INTO public.head_to_head_matches (
      league_id, week_date, round_number, home_id, away_id
    ) VALUES (
      p_league_id, p_week, v_round, v_bye, NULL
    );
    v_inserted := v_inserted + 1;
  END IF;

  WHILE COALESCE(pg_catalog.cardinality(v_pool), 0) >= 2 LOOP
    v_a := v_pool[1];
    v_partner := NULL;

    FOR v_i IN 2..pg_catalog.cardinality(v_pool) LOOP
      v_b := v_pool[v_i];
      SELECT EXISTS (
        SELECT 1
        FROM public.head_to_head_matches AS m
        WHERE m.league_id = p_league_id
          AND m.away_id IS NOT NULL
          AND (
            (m.home_id = v_a AND m.away_id = v_b)
            OR (m.home_id = v_b AND m.away_id = v_a)
          )
      ) INTO v_played;
      IF NOT v_played THEN
        v_partner := v_b;
        EXIT;
      END IF;
    END LOOP;

    IF v_partner IS NULL THEN
      v_partner := v_pool[2];
    END IF;

    IF v_a < v_partner THEN
      v_home := v_a;
      v_away := v_partner;
    ELSE
      v_home := v_partner;
      v_away := v_a;
    END IF;

    INSERT INTO public.head_to_head_matches (
      league_id, week_date, round_number, home_id, away_id
    ) VALUES (
      p_league_id, p_week, v_round, v_home, v_away
    );
    v_inserted := v_inserted + 1;

    v_pool := pg_catalog.array_remove(v_pool, v_a);
    v_pool := pg_catalog.array_remove(v_pool, v_partner);
  END LOOP;

  RETURN jsonb_build_object(
    'success', true,
    'status', 'created',
    'league_id', p_league_id,
    'managers', v_count,
    'matches', v_inserted,
    'first_week', p_week,
    'last_week', p_week,
    'pairing', 'record'
  );
END;
$$;

REVOKE ALL ON FUNCTION public.schedule_record_pairing(uuid, uuid[], date)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.schedule_record_pairing(uuid, uuid[], date) TO service_role;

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

  v_members := COALESCE(v_league.member_ids, ARRAY[]::uuid[]);
  v_roster := ARRAY[]::uuid[];
  FOREACH v_id IN ARRAY v_members LOOP
    IF v_id IS NULL OR v_id = ANY (v_roster) THEN
      CONTINUE;
    END IF;
    v_roster := v_roster || v_id;
  END LOOP;

  v_count := COALESCE(pg_catalog.cardinality(v_roster), 0);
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

  IF COALESCE(pg_catalog.cardinality(v_tuesdays), 0) = 0 THEN
    RETURN jsonb_build_object(
      'success', true,
      'status', 'no_future_tuesdays',
      'league_id', p_league_id,
      'managers', v_count
    );
  END IF;

  -- Over 20: the upcoming Tuesday, plus the Tuesday after it. The later
  -- week is rewritten until that upcoming date has passed, so a manager
  -- can see the next opponent and trade before the round.
  IF v_count > 20 THEN
    PERFORM public.schedule_record_pairing(p_league_id, v_roster, v_tuesdays[1]);

    IF COALESCE(pg_catalog.cardinality(v_tuesdays), 0) >= 2
       AND NOT EXISTS (
         SELECT 1
         FROM public.head_to_head_matches
         WHERE league_id = p_league_id
           AND week_date = v_tuesdays[2]
           AND outcome IS NOT NULL
       ) THEN
      DELETE FROM public.head_to_head_matches
      WHERE league_id = p_league_id
        AND week_date = v_tuesdays[2]
        AND outcome IS NULL;

      PERFORM public.schedule_record_pairing(p_league_id, v_roster, v_tuesdays[2]);
    END IF;

    RETURN jsonb_build_object(
      'success', true,
      'status', 'created',
      'league_id', p_league_id,
      'managers', v_count,
      'pairing', 'record',
      'first_week', v_tuesdays[1],
      'last_week', v_tuesdays[LEAST(2, COALESCE(pg_catalog.cardinality(v_tuesdays), 1))]
    );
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

  v_arr := v_roster;
  IF v_count % 2 = 1 THEN
    v_arr := v_arr || ARRAY[NULL]::uuid[];
  END IF;
  v_n := pg_catalog.cardinality(v_arr);
  v_rounds := v_n - 1;

  FOR v_round IN 1..v_rounds LOOP
    IF v_round > pg_catalog.cardinality(v_tuesdays) THEN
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
    'last_week', v_tuesdays[pg_catalog.cardinality(v_tuesdays)]
  );
END;
$$;

REVOKE ALL ON FUNCTION public.generate_head_to_head_card(uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.generate_head_to_head_card(uuid) TO service_role;
