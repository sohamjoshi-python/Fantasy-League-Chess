-- End-of-league rank bonuses were skipped for good when a league's prizes were
-- paid more than a week after it ended, because the Monday job only looked back
-- 7 days and prizes were only paid when someone opened an ended league's page.
--
-- The job now pays any outstanding prizes first, then every ended league that
-- has no bonus recorded, however late. standings_bonus_distributions still
-- limits each league to one bonus.

CREATE OR REPLACE FUNCTION public.award_standings_bonus_for_league(p_league_id uuid)
RETURNS json
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_league public.leagues%ROWTYPE;
  v_finisher RECORD;
  v_bonus integer;
  v_total integer := 0;
  v_count integer := 0;
BEGIN
  -- The lock stops two runs from paying the same league at once.
  SELECT * INTO v_league FROM public.leagues WHERE id = p_league_id FOR UPDATE;

  IF NOT FOUND THEN
    RETURN pg_catalog.json_build_object(
      'success', false, 'error', 'League not found', 'league_id', p_league_id);
  END IF;

  -- Same rule as process_league_payouts: the last day has to be over.
  IF v_league.end_date >= CURRENT_DATE THEN
    RETURN pg_catalog.json_build_object(
      'success', false, 'error', 'League has not ended yet',
      'league_id', p_league_id, 'end_date', v_league.end_date);
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.standings_bonus_distributions AS d WHERE d.league_id = p_league_id
  ) THEN
    RETURN pg_catalog.json_build_object(
      'success', false, 'error', 'Standings bonus already awarded for this league',
      'league_id', p_league_id);
  END IF;

  -- Members, points and tie-break match process_league_payouts, so a player's
  -- bonus place is always the same as their prize place.
  FOR v_finisher IN
    SELECT
      humans.user_id,
      row_number() OVER (ORDER BY humans.points DESC, humans.user_id)::integer AS place
    FROM (
      SELECT u.id AS user_id, COALESCE(SUM(l.total_points), 0) AS points
      FROM (
        SELECT DISTINCT m.id
        FROM unnest(COALESCE(v_league.member_ids, ARRAY[]::uuid[])) AS m(id)
      ) AS member
      JOIN public.users AS u ON u.id = member.id
      LEFT JOIN public.lineups AS l ON l.league_id = p_league_id AND l.user_id = u.id
      WHERE NOT EXISTS (SELECT 1 FROM public.bots AS b WHERE b.id = member.id)
      GROUP BY u.id
    ) AS humans
    ORDER BY place
  LOOP
    v_bonus := public.calculate_standings_bonus(v_finisher.place);

    UPDATE public.users
    SET coins = COALESCE(coins, 0) + v_bonus, updated_at = pg_catalog.now()
    WHERE id = v_finisher.user_id;

    INSERT INTO public.coin_transactions (
      user_id, league_id, transaction_type, amount, description
    ) VALUES (
      v_finisher.user_id,
      p_league_id,
      'standings_bonus',
      v_bonus,
      pg_catalog.format('Standings bonus for rank %s', v_finisher.place)
    );

    v_total := v_total + v_bonus;
    v_count := v_count + 1;
  END LOOP;

  INSERT INTO public.standings_bonus_distributions (
    league_id, distribution_date, total_bonus_points_awarded, participants_count
  ) VALUES (p_league_id, CURRENT_DATE, v_total, v_count);

  RETURN pg_catalog.json_build_object(
    'success', true,
    'message', 'Standings bonus awarded successfully',
    'league_id', p_league_id,
    'league_name', v_league.name,
    'participants_count', v_count,
    'total_bonus_awarded', v_total,
    'timestamp', pg_catalog.now());
END;
$$;

CREATE OR REPLACE FUNCTION public.award_standings_bonus_points()
RETURNS json
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_league_id uuid;
  v_result json;
  v_results json[] := '{}';
  v_leagues integer := 0;
  v_total integer := 0;
  v_participants integer := 0;
BEGIN
  PERFORM app_private.process_league_payouts();

  FOR v_league_id IN
    SELECT l.id
    FROM public.leagues AS l
    WHERE l.end_date < CURRENT_DATE
      AND l.payout_processed = true
      AND NOT EXISTS (
        SELECT 1 FROM public.standings_bonus_distributions AS d WHERE d.league_id = l.id
      )
    ORDER BY l.end_date, l.id
  LOOP
    v_result := public.award_standings_bonus_for_league(v_league_id);
    v_results := v_results || v_result;
    v_leagues := v_leagues + 1;

    IF (v_result->>'success')::boolean THEN
      v_total := v_total + (v_result->>'total_bonus_awarded')::integer;
      v_participants := v_participants + (v_result->>'participants_count')::integer;
    END IF;
  END LOOP;

  RETURN pg_catalog.json_build_object(
    'success', true,
    'message', 'Standings bonus distribution completed',
    'leagues_processed', v_leagues,
    'total_bonus_awarded', v_total,
    'total_participants', v_participants,
    'league_results', v_results,
    'timestamp', pg_catalog.now());
END;
$$;

-- Only the scheduled job may run these.
REVOKE ALL ON FUNCTION public.award_standings_bonus_for_league(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.award_standings_bonus_points() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.award_standings_bonus_for_league(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.award_standings_bonus_points() TO service_role;
