-- Publishes the circle once a season has started. Joining is already closed by then.
-- A league over 20 still gets no card. A card that already exists is left as it is.
-- The Tuesday job calls ensure_head_to_head_cards before it pays, so a league
-- is paid even if nobody opened the page. Members can call the one-league
-- function when they open the league.

CREATE OR REPLACE FUNCTION public.ensure_head_to_head_card(p_league_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_start date;
  v_end date;
  v_today date;
BEGIN
  IF p_league_id IS NULL OR NOT public.user_is_league_participant(p_league_id) THEN
    RETURN jsonb_build_object('success', false, 'status', 'not_a_member');
  END IF;

  SELECT start_date, end_date
  INTO v_start, v_end
  FROM public.leagues
  WHERE id = p_league_id;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'status', 'league_not_found');
  END IF;

  v_today := (pg_catalog.timezone('America/New_York', pg_catalog.now()))::date;
  IF v_start IS NULL OR v_today < v_start THEN
    RETURN jsonb_build_object('success', true, 'status', 'not_started', 'league_id', p_league_id);
  END IF;
  IF v_end IS NOT NULL AND v_today > v_end THEN
    RETURN jsonb_build_object('success', true, 'status', 'season_ended', 'league_id', p_league_id);
  END IF;

  RETURN public.generate_head_to_head_card(p_league_id);
END;
$$;

CREATE OR REPLACE FUNCTION public.ensure_head_to_head_cards()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_today date;
  v_league uuid;
  v_results jsonb := '[]'::jsonb;
BEGIN
  v_today := (pg_catalog.timezone('America/New_York', pg_catalog.now()))::date;

  FOR v_league IN
    SELECT id
    FROM public.leagues
    WHERE start_date IS NOT NULL
      AND start_date <= v_today
      AND (end_date IS NULL OR end_date >= v_today)
  LOOP
    v_results := v_results || jsonb_build_array(public.generate_head_to_head_card(v_league));
  END LOOP;

  RETURN jsonb_build_object('success', true, 'leagues', v_results);
END;
$$;

REVOKE ALL ON FUNCTION public.ensure_head_to_head_card(uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ensure_head_to_head_card(uuid) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.ensure_head_to_head_cards()
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ensure_head_to_head_cards() TO service_role;
