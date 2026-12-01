-- Cap each lineup at 5. When one side fills, leftover pool players
-- are awarded to the other one at a time instead of going back to bid.

DO $$
DECLARE
  v_name text;
BEGIN
  SELECT con.conname INTO v_name
  FROM pg_catalog.pg_constraint AS con
  WHERE con.conrelid = 'public.studio_games'::regclass
    AND con.contype = 'c'
    AND pg_catalog.pg_get_constraintdef(con.oid) ILIKE '%phase%lobby%';
  IF v_name IS NOT NULL THEN
    EXECUTE format('ALTER TABLE public.studio_games DROP CONSTRAINT %I', v_name);
  END IF;
END $$;

ALTER TABLE public.studio_games
  DROP CONSTRAINT IF EXISTS studio_games_phase_check;

ALTER TABLE public.studio_games
  ADD CONSTRAINT studio_games_phase_check
  CHECK (phase IN ('lobby', 'bidding', 'revealed', 'awarding', 'done'));

UPDATE public.studio_games
SET host_player_ids = host_player_ids[1:5]
WHERE pg_catalog.cardinality(host_player_ids) > 5;

UPDATE public.studio_games
SET guest_player_ids = guest_player_ids[1:5]
WHERE pg_catalog.cardinality(guest_player_ids) > 5;

ALTER TABLE public.studio_games
  DROP CONSTRAINT IF EXISTS studio_games_host_lineup_max,
  DROP CONSTRAINT IF EXISTS studio_games_guest_lineup_max;

ALTER TABLE public.studio_games
  ADD CONSTRAINT studio_games_host_lineup_max CHECK (pg_catalog.cardinality(host_player_ids) <= 5),
  ADD CONSTRAINT studio_games_guest_lineup_max CHECK (pg_catalog.cardinality(guest_player_ids) <= 5);

CREATE OR REPLACE FUNCTION public.studio_game_json(p_game public.studio_games, p_viewer uuid)
RETURNS jsonb
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
  SELECT jsonb_build_object(
    'id', p_game.id,
    'code', p_game.invite_code,
    'phase', p_game.phase,
    'phase_ends_at', p_game.phase_ends_at,
    'round_index', p_game.round_index,
    'round_total', 10,
    'host_id', p_game.host_id,
    'guest_id', p_game.guest_id,
    'is_host', p_game.host_id = p_viewer,
    'host_username', (SELECT u.username FROM public.users AS u WHERE u.id = p_game.host_id),
    'guest_username', (SELECT u.username FROM public.users AS u WHERE u.id = p_game.guest_id),
    'host_budget', p_game.host_budget,
    'guest_budget', p_game.guest_budget,
    'host_player_ids', to_jsonb(COALESCE(p_game.host_player_ids, ARRAY[]::uuid[])),
    'guest_player_ids', to_jsonb(COALESCE(p_game.guest_player_ids, ARRAY[]::uuid[])),
    'player_order', to_jsonb(COALESCE(p_game.player_order, ARRAY[]::uuid[])),
    'current_player_id', CASE
      WHEN p_game.phase IN ('bidding', 'revealed', 'awarding') AND p_game.round_index BETWEEN 0 AND 9
        THEN p_game.player_order[p_game.round_index + 1]
      ELSE NULL
    END,
    'host_has_bid', p_game.host_has_bid,
    'guest_has_bid', p_game.guest_has_bid,
    'my_bid', (
      SELECT b.amount
      FROM public.studio_bids AS b
      WHERE b.game_id = p_game.id
        AND b.user_id = p_viewer
        AND b.round_index = p_game.round_index
    ),
    'reveal_host_bid', CASE
      WHEN p_game.phase IN ('revealed', 'done') THEN p_game.reveal_host_bid
      ELSE NULL
    END,
    'reveal_guest_bid', CASE
      WHEN p_game.phase IN ('revealed', 'done') THEN p_game.reveal_guest_bid
      ELSE NULL
    END,
    'reveal_winner_id', CASE
      WHEN p_game.phase IN ('revealed', 'awarding', 'done') THEN p_game.reveal_winner_id
      ELSE NULL
    END,
    'scores', p_game.scores,
    'created_at', p_game.created_at
  );
$$;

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
  p_game.phase_ends_at := pg_catalog.now() + interval '5 seconds';
  RETURN p_game;
END;
$$;

CREATE OR REPLACE FUNCTION public.studio_award_next(p_game public.studio_games)
RETURNS public.studio_games
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_host_n integer := COALESCE(pg_catalog.cardinality(p_game.host_player_ids), 0);
  v_guest_n integer := COALESCE(pg_catalog.cardinality(p_game.guest_player_ids), 0);
  v_player uuid;
  v_to_host boolean;
BEGIN
  IF v_host_n >= 5 AND v_guest_n >= 5 THEN
    p_game.phase := 'done';
    p_game.phase_ends_at := NULL;
    p_game.scores := public.studio_score_lineups(p_game);
    RETURN p_game;
  END IF;

  v_player := p_game.player_order[p_game.round_index + 1];
  IF v_player IS NULL THEN
    p_game.phase := 'done';
    p_game.phase_ends_at := NULL;
    p_game.scores := public.studio_score_lineups(p_game);
    RETURN p_game;
  END IF;

  IF v_host_n >= 5 THEN
    v_to_host := false;
  ELSIF v_guest_n >= 5 THEN
    v_to_host := true;
  ELSE
    p_game.phase := 'bidding';
    p_game.phase_ends_at := pg_catalog.now() + interval '30 seconds';
    p_game.host_has_bid := false;
    p_game.guest_has_bid := false;
    p_game.reveal_host_bid := NULL;
    p_game.reveal_guest_bid := NULL;
    p_game.reveal_winner_id := NULL;
    RETURN p_game;
  END IF;

  IF v_to_host THEN
    IF v_host_n >= 5 THEN
      p_game.phase := 'done';
      p_game.phase_ends_at := NULL;
      p_game.scores := public.studio_score_lineups(p_game);
      RETURN p_game;
    END IF;
    p_game.host_player_ids := COALESCE(p_game.host_player_ids, ARRAY[]::uuid[]) || v_player;
    p_game.reveal_winner_id := p_game.host_id;
  ELSE
    IF v_guest_n >= 5 THEN
      p_game.phase := 'done';
      p_game.phase_ends_at := NULL;
      p_game.scores := public.studio_score_lineups(p_game);
      RETURN p_game;
    END IF;
    p_game.guest_player_ids := COALESCE(p_game.guest_player_ids, ARRAY[]::uuid[]) || v_player;
    p_game.reveal_winner_id := p_game.guest_id;
  END IF;

  p_game.reveal_host_bid := NULL;
  p_game.reveal_guest_bid := NULL;
  p_game.host_has_bid := false;
  p_game.guest_has_bid := false;
  p_game.phase := 'awarding';
  p_game.phase_ends_at := pg_catalog.now() + interval '4 seconds';
  RETURN p_game;
END;
$$;

CREATE OR REPLACE FUNCTION public.studio_create_game()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_caller uuid := auth.uid();
  v_names text[] := ARRAY[
    'Hikaru',
    'Firouzja2003',
    'MagnusCarlsen',
    'HansOnTwitch',
    'jefferyx',
    'GothamChess',
    'IMRosen',
    'nicholas_ilic',
    'annacramling',
    'chessgirl_leyla'
  ];
  v_order uuid[];
  v_game public.studio_games;
BEGIN
  IF v_caller IS NULL THEN
    RAISE EXCEPTION 'Please sign in again';
  END IF;
  IF NOT public.studio_is_host(v_caller) THEN
    RAISE EXCEPTION 'You cannot create a match.';
  END IF;
  IF EXISTS (
    SELECT 1
    FROM public.studio_games
    WHERE host_id = v_caller
      AND phase IN ('lobby', 'bidding', 'revealed', 'awarding')
  ) THEN
    RAISE EXCEPTION 'Finish or cancel your current match first.';
  END IF;

  SELECT COALESCE(array_agg(s.id ORDER BY s.ord), ARRAY[]::uuid[])
  INTO v_order
  FROM (
    SELECT cp.id, random() AS ord
    FROM public.chess_players AS cp
    WHERE cp.name = ANY (v_names)
  ) AS s;

  IF COALESCE(array_length(v_order, 1), 0) <> 10 THEN
    RAISE EXCEPTION 'A featured player is missing. Try again later.';
  END IF;

  INSERT INTO public.studio_games (invite_code, host_id, player_order)
  VALUES (public.studio_new_invite_code(), v_caller, v_order)
  RETURNING * INTO v_game;

  RETURN public.studio_game_json(v_game, v_caller);
END;
$$;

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
  v_count integer;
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
  v_count := CASE
    WHEN v_is_host THEN COALESCE(pg_catalog.cardinality(v_game.host_player_ids), 0)
    ELSE COALESCE(pg_catalog.cardinality(v_game.guest_player_ids), 0)
  END;
  IF v_count >= 5 THEN
    RAISE EXCEPTION 'Your lineup is full.';
  END IF;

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
  v_host_n integer;
  v_guest_n integer;
  v_fill_rest boolean;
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
  ELSIF (
      (v_game.phase = 'revealed' OR v_game.phase = 'awarding')
      AND v_game.phase_ends_at IS NOT NULL
      AND pg_catalog.now() >= v_game.phase_ends_at
    ) THEN
    v_host_n := COALESCE(pg_catalog.cardinality(v_game.host_player_ids), 0);
    v_guest_n := COALESCE(pg_catalog.cardinality(v_game.guest_player_ids), 0);
    v_fill_rest := (v_host_n >= 5 OR v_guest_n >= 5) AND (v_host_n + v_guest_n) < 10;

    IF v_host_n >= 5 AND v_guest_n >= 5 THEN
      UPDATE public.studio_games
      SET
        phase = 'done',
        phase_ends_at = NULL,
        scores = public.studio_score_lineups(v_game)
      WHERE id = v_game.id
      RETURNING * INTO v_game;
    ELSIF v_fill_rest THEN
      v_game.round_index := v_game.round_index + 1;
      v_game := public.studio_award_next(v_game);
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
    ELSIF v_game.round_index >= 9 THEN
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

REVOKE ALL ON FUNCTION public.studio_award_next(public.studio_games) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.studio_award_next(public.studio_games) TO service_role;

REVOKE ALL ON FUNCTION public.studio_game_json(public.studio_games, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.studio_game_json(public.studio_games, uuid) TO service_role;

REVOKE ALL ON FUNCTION public.studio_resolve_round(public.studio_games) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.studio_resolve_round(public.studio_games) TO service_role;

REVOKE ALL ON FUNCTION public.studio_create_game() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.studio_create_game() TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.studio_place_bid(uuid, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.studio_place_bid(uuid, integer) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.studio_tick(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.studio_tick(uuid) TO authenticated, service_role;
