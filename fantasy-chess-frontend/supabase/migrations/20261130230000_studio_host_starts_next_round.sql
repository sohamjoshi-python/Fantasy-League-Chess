-- After a 30s bidding round is revealed, wait for the host to start the next
-- round. Remainder awards still play out on their own timer.

CREATE OR REPLACE FUNCTION public.studio_resolve_round(p_game public.studio_games)
RETURNS public.studio_games
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_host_bid integer := 0;
  v_guest_bid integer := 0;
  v_host_n integer := COALESCE(pg_catalog.cardinality(p_game.host_player_ids), 0);
  v_guest_n integer := COALESCE(pg_catalog.cardinality(p_game.guest_player_ids), 0);
  v_player uuid;
  v_winner uuid;
BEGIN
  v_player := p_game.player_order[p_game.round_index + 1];
  IF v_player IS NULL THEN
    RAISE EXCEPTION 'This round is missing a player.';
  END IF;

  SELECT amount INTO v_host_bid
  FROM public.studio_bids
  WHERE game_id = p_game.id AND user_id = p_game.host_id AND round_index = p_game.round_index;
  v_host_bid := COALESCE(v_host_bid, 0);

  SELECT amount INTO v_guest_bid
  FROM public.studio_bids
  WHERE game_id = p_game.id AND user_id = p_game.guest_id AND round_index = p_game.round_index;
  v_guest_bid := COALESCE(v_guest_bid, 0);

  IF v_host_n >= 5 AND v_guest_n >= 5 THEN
    p_game.phase := 'done';
    p_game.phase_ends_at := NULL;
    p_game.scores := public.studio_score_lineups(p_game);
    RETURN p_game;
  END IF;

  IF v_host_n >= 5 THEN
    v_winner := p_game.guest_id;
  ELSIF v_guest_n >= 5 THEN
    v_winner := p_game.host_id;
  ELSIF v_host_bid > v_guest_bid THEN
    v_winner := p_game.host_id;
  ELSIF v_guest_bid > v_host_bid THEN
    v_winner := p_game.guest_id;
  ELSIF random() < 0.5 THEN
    v_winner := p_game.host_id;
  ELSE
    v_winner := p_game.guest_id;
  END IF;

  IF v_winner = p_game.host_id AND v_host_n < 5 THEN
    p_game.host_player_ids := COALESCE(p_game.host_player_ids, ARRAY[]::uuid[]) || v_player;
    p_game.host_budget := p_game.host_budget - v_host_bid;
  ELSIF v_guest_n < 5 THEN
    p_game.guest_player_ids := COALESCE(p_game.guest_player_ids, ARRAY[]::uuid[]) || v_player;
    p_game.guest_budget := p_game.guest_budget - v_guest_bid;
    v_winner := p_game.guest_id;
  ELSE
    p_game.host_player_ids := COALESCE(p_game.host_player_ids, ARRAY[]::uuid[]) || v_player;
    p_game.host_budget := p_game.host_budget - v_host_bid;
    v_winner := p_game.host_id;
  END IF;

  p_game.reveal_host_bid := v_host_bid;
  p_game.reveal_guest_bid := v_guest_bid;
  p_game.reveal_winner_id := v_winner;
  p_game.phase := 'revealed';
  p_game.phase_ends_at := NULL;
  RETURN p_game;
END;
$$;

CREATE OR REPLACE FUNCTION public.studio_advance_after_reveal(p_game public.studio_games)
RETURNS public.studio_games
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_host_n integer := COALESCE(pg_catalog.cardinality(p_game.host_player_ids), 0);
  v_guest_n integer := COALESCE(pg_catalog.cardinality(p_game.guest_player_ids), 0);
  v_fill_rest boolean := (v_host_n >= 5 OR v_guest_n >= 5) AND (v_host_n + v_guest_n) < 10;
BEGIN
  IF v_host_n >= 5 AND v_guest_n >= 5 THEN
    p_game.phase := 'done';
    p_game.phase_ends_at := NULL;
    p_game.scores := public.studio_score_lineups(p_game);
    RETURN p_game;
  END IF;

  IF v_fill_rest THEN
    p_game.round_index := p_game.round_index + 1;
    RETURN public.studio_award_next(p_game);
  END IF;

  IF p_game.round_index >= 9 THEN
    p_game.phase := 'done';
    p_game.phase_ends_at := NULL;
    p_game.scores := public.studio_score_lineups(p_game);
    RETURN p_game;
  END IF;

  p_game.round_index := p_game.round_index + 1;
  p_game.phase := 'bidding';
  p_game.phase_ends_at := pg_catalog.now() + interval '30 seconds';
  p_game.host_has_bid := false;
  p_game.guest_has_bid := false;
  p_game.reveal_host_bid := NULL;
  p_game.reveal_guest_bid := NULL;
  p_game.reveal_winner_id := NULL;
  RETURN p_game;
END;
$$;

CREATE OR REPLACE FUNCTION public.studio_start_next_round(p_game_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_caller uuid := auth.uid();
  v_game public.studio_games;
BEGIN
  IF v_caller IS NULL THEN
    RAISE EXCEPTION 'Please sign in again';
  END IF;

  SELECT * INTO v_game FROM public.studio_games WHERE id = p_game_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Match not found.';
  END IF;
  IF v_game.host_id IS DISTINCT FROM v_caller THEN
    RAISE EXCEPTION 'Only the host can start the next round.';
  END IF;
  IF NOT public.studio_is_host(v_caller) THEN
    RAISE EXCEPTION 'Only the host can start the next round.';
  END IF;
  IF v_game.phase <> 'revealed' THEN
    RETURN public.studio_game_json(v_game, v_caller);
  END IF;

  v_game := public.studio_advance_after_reveal(v_game);

  UPDATE public.studio_games
  SET
    round_index = v_game.round_index,
    host_player_ids = v_game.host_player_ids,
    guest_player_ids = v_game.guest_player_ids,
    host_budget = v_game.host_budget,
    guest_budget = v_game.guest_budget,
    reveal_host_bid = v_game.reveal_host_bid,
    reveal_guest_bid = v_game.reveal_guest_bid,
    reveal_winner_id = v_game.reveal_winner_id,
    host_has_bid = v_game.host_has_bid,
    guest_has_bid = v_game.guest_has_bid,
    phase = v_game.phase,
    phase_ends_at = v_game.phase_ends_at,
    scores = v_game.scores
  WHERE id = v_game.id
  RETURNING * INTO v_game;

  RETURN public.studio_game_json(v_game, v_caller);
END;
$$;

CREATE OR REPLACE FUNCTION public.studio_tick(p_game_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_caller uuid := auth.uid();
  v_game public.studio_games;
  v_bidding_done boolean;
BEGIN
  IF v_caller IS NULL THEN
    RAISE EXCEPTION 'Please sign in again';
  END IF;

  SELECT * INTO v_game FROM public.studio_games WHERE id = p_game_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Match not found.';
  END IF;
  IF v_game.host_id IS DISTINCT FROM v_caller AND v_game.guest_id IS DISTINCT FROM v_caller THEN
    RAISE EXCEPTION 'You are not in this match.';
  END IF;

  v_bidding_done := v_game.phase = 'bidding'
    AND (
      (v_game.host_has_bid AND v_game.guest_has_bid)
      OR (v_game.phase_ends_at IS NOT NULL AND pg_catalog.now() >= v_game.phase_ends_at)
    );

  IF v_bidding_done THEN
    v_game := public.studio_resolve_round(v_game);
    UPDATE public.studio_games
    SET
      host_player_ids = v_game.host_player_ids,
      guest_player_ids = v_game.guest_player_ids,
      host_budget = v_game.host_budget,
      guest_budget = v_game.guest_budget,
      reveal_host_bid = v_game.reveal_host_bid,
      reveal_guest_bid = v_game.reveal_guest_bid,
      reveal_winner_id = v_game.reveal_winner_id,
      host_has_bid = v_game.host_has_bid,
      guest_has_bid = v_game.guest_has_bid,
      phase = v_game.phase,
      phase_ends_at = v_game.phase_ends_at,
      scores = v_game.scores
    WHERE id = v_game.id
    RETURNING * INTO v_game;
  ELSIF v_game.phase = 'awarding'
     AND v_game.phase_ends_at IS NOT NULL
     AND pg_catalog.now() >= v_game.phase_ends_at THEN
    v_game := public.studio_advance_after_reveal(v_game);
    UPDATE public.studio_games
    SET
      round_index = v_game.round_index,
      host_player_ids = v_game.host_player_ids,
      guest_player_ids = v_game.guest_player_ids,
      reveal_host_bid = v_game.reveal_host_bid,
      reveal_guest_bid = v_game.reveal_guest_bid,
      reveal_winner_id = v_game.reveal_winner_id,
      host_has_bid = v_game.host_has_bid,
      guest_has_bid = v_game.guest_has_bid,
      phase = v_game.phase,
      phase_ends_at = v_game.phase_ends_at,
      scores = v_game.scores
    WHERE id = v_game.id
    RETURNING * INTO v_game;
  END IF;

  RETURN public.studio_game_json(v_game, v_caller);
END;
$$;

REVOKE ALL ON FUNCTION public.studio_advance_after_reveal(public.studio_games) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.studio_advance_after_reveal(public.studio_games) TO service_role;

REVOKE ALL ON FUNCTION public.studio_resolve_round(public.studio_games) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.studio_resolve_round(public.studio_games) TO service_role;

REVOKE ALL ON FUNCTION public.studio_start_next_round(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.studio_start_next_round(uuid) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.studio_tick(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.studio_tick(uuid) TO authenticated, service_role;
