-- End a bidding round as soon as both players have locked a bid.

CREATE OR REPLACE FUNCTION public.studio_place_bid(p_game_id uuid, p_amount integer)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_caller uuid := auth.uid();
  v_game public.studio_games;
  v_budget integer;
  v_is_host boolean;
BEGIN
  IF v_caller IS NULL THEN
    RAISE EXCEPTION 'Please sign in again';
  END IF;
  IF p_amount IS NULL OR p_amount < -1000 OR p_amount > 1000 THEN
    RAISE EXCEPTION 'Bids must be whole dollars from -1000 to 1000.';
  END IF;

  SELECT * INTO v_game FROM public.studio_games WHERE id = p_game_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Match not found.';
  END IF;
  IF v_game.host_id IS DISTINCT FROM v_caller AND v_game.guest_id IS DISTINCT FROM v_caller THEN
    RAISE EXCEPTION 'You are not in this match.';
  END IF;
  IF v_game.phase <> 'bidding' THEN
    RAISE EXCEPTION 'Bidding is closed for this player.';
  END IF;
  IF v_game.phase_ends_at IS NOT NULL AND pg_catalog.now() >= v_game.phase_ends_at THEN
    RAISE EXCEPTION 'Time is up for this player.';
  END IF;

  v_is_host := v_game.host_id = v_caller;
  v_budget := CASE WHEN v_is_host THEN v_game.host_budget ELSE v_game.guest_budget END;
  IF p_amount > v_budget THEN
    RAISE EXCEPTION 'You only have $% left.', v_budget;
  END IF;

  INSERT INTO public.studio_bids (game_id, user_id, round_index, amount)
  VALUES (p_game_id, v_caller, v_game.round_index, p_amount)
  ON CONFLICT (game_id, user_id, round_index)
  DO UPDATE SET amount = EXCLUDED.amount;

  IF v_is_host THEN
    v_game.host_has_bid := true;
  ELSE
    v_game.guest_has_bid := true;
  END IF;

  IF v_game.host_has_bid AND v_game.guest_has_bid THEN
    v_game := public.studio_resolve_round(v_game);
  END IF;

  UPDATE public.studio_games
  SET
    host_has_bid = v_game.host_has_bid,
    guest_has_bid = v_game.guest_has_bid,
    host_player_ids = v_game.host_player_ids,
    guest_player_ids = v_game.guest_player_ids,
    host_budget = v_game.host_budget,
    guest_budget = v_game.guest_budget,
    reveal_host_bid = v_game.reveal_host_bid,
    reveal_guest_bid = v_game.reveal_guest_bid,
    reveal_winner_id = v_game.reveal_winner_id,
    phase = v_game.phase,
    phase_ends_at = v_game.phase_ends_at
  WHERE id = p_game_id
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
      phase_ends_at = v_game.phase_ends_at
    WHERE id = v_game.id
    RETURNING * INTO v_game;
  ELSIF v_game.phase = 'revealed'
     AND v_game.phase_ends_at IS NOT NULL
     AND pg_catalog.now() >= v_game.phase_ends_at THEN
    IF v_game.round_index >= 9 THEN
      UPDATE public.studio_games
      SET
        phase = 'done',
        phase_ends_at = NULL,
        scores = public.studio_score_lineups(v_game)
      WHERE id = v_game.id
      RETURNING * INTO v_game;
    ELSE
      UPDATE public.studio_games
      SET
        round_index = round_index + 1,
        phase = 'bidding',
        phase_ends_at = pg_catalog.now() + interval '30 seconds',
        host_has_bid = false,
        guest_has_bid = false,
        reveal_host_bid = NULL,
        reveal_guest_bid = NULL,
        reveal_winner_id = NULL
      WHERE id = v_game.id
      RETURNING * INTO v_game;
    END IF;
  END IF;

  RETURN public.studio_game_json(v_game, v_caller);
END;
$$;

REVOKE ALL ON FUNCTION public.studio_place_bid(uuid, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.studio_place_bid(uuid, integer) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.studio_tick(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.studio_tick(uuid) TO authenticated, service_role;
