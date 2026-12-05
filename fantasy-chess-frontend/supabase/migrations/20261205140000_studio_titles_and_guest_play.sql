-- Studio player titles (no more GM fallback) and unsigned invite play.
-- Host create/lobby stay locked to sacrificethequeen3. Invite guests sit
-- with a guest_token instead of an auth.users row.

ALTER TABLE public.chess_players
  ADD COLUMN IF NOT EXISTS title text;

UPDATE public.chess_players AS cp
SET title = v.title
FROM (
  VALUES
    ('hikaru', 'GM'),
    ('firouzja2003', 'GM'),
    ('magnuscarlsen', 'GM'),
    ('hansontwitch', 'GM'),
    ('jefferyx', 'GM'),
    ('gothamchess', 'IM'),
    ('imrosen', 'IM'),
    ('nicholas_ilic', 'FM'),
    ('annacramling', 'WFM'),
    ('chessgirl_leyla', 'WCM')
) AS v(name, title)
WHERE lower(cp.name) = v.name;

ALTER TABLE public.studio_games
  ADD COLUMN IF NOT EXISTS guest_token text;

CREATE UNIQUE INDEX IF NOT EXISTS studio_games_guest_token_uidx
  ON public.studio_games (guest_token)
  WHERE guest_token IS NOT NULL;

DO $$
DECLARE
  v_name text;
BEGIN
  FOR v_name IN
    SELECT con.conname
    FROM pg_catalog.pg_constraint AS con
    WHERE con.conrelid = 'public.studio_games'::regclass
      AND con.contype = 'f'
      AND pg_catalog.pg_get_constraintdef(con.oid) ILIKE '%guest_id%auth.users%'
  LOOP
    EXECUTE format('ALTER TABLE public.studio_games DROP CONSTRAINT %I', v_name);
  END LOOP;

  FOR v_name IN
    SELECT con.conname
    FROM pg_catalog.pg_constraint AS con
    WHERE con.conrelid = 'public.studio_bids'::regclass
      AND con.contype = 'f'
      AND pg_catalog.pg_get_constraintdef(con.oid) ILIKE '%user_id%auth.users%'
  LOOP
    EXECUTE format('ALTER TABLE public.studio_bids DROP CONSTRAINT %I', v_name);
  END LOOP;
END $$;

CREATE OR REPLACE FUNCTION public.studio_viewer_id(p_game public.studio_games, p_guest_token text)
RETURNS uuid
LANGUAGE plpgsql
STABLE
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  IF v_uid IS NOT NULL THEN
    RETURN v_uid;
  END IF;
  IF p_guest_token IS NOT NULL
     AND p_game.guest_token IS NOT NULL
     AND p_game.guest_id IS NOT NULL
     AND p_game.guest_token = p_guest_token THEN
    RETURN p_game.guest_id;
  END IF;
  RETURN NULL;
END;
$$;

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
    'guest_username', COALESCE(
      (SELECT u.username FROM public.users AS u WHERE u.id = p_game.guest_id),
      CASE WHEN p_game.guest_id IS NOT NULL THEN 'Guest' ELSE NULL END
    ),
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
    'guest_token', CASE
      WHEN p_viewer IS NOT NULL
        AND p_game.guest_id IS NOT NULL
        AND p_viewer = p_game.guest_id
        AND p_game.host_id IS DISTINCT FROM p_viewer
        THEN p_game.guest_token
      ELSE NULL
    END,
    'created_at', p_game.created_at
  );
$$;

DROP FUNCTION IF EXISTS public.studio_join_game(text);
DROP FUNCTION IF EXISTS public.studio_join_game(text, text);
DROP FUNCTION IF EXISTS public.studio_place_bid(uuid, integer);
DROP FUNCTION IF EXISTS public.studio_place_bid(uuid, integer, text);
DROP FUNCTION IF EXISTS public.studio_tick(uuid);
DROP FUNCTION IF EXISTS public.studio_tick(uuid, text);

CREATE FUNCTION public.studio_join_game(p_code text, p_guest_token text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_game public.studio_games;
  v_code text := upper(btrim(COALESCE(p_code, '')));
  v_token text;
  v_guest_id uuid;
BEGIN
  IF v_code !~ '^[A-Z0-9]{8}$' THEN
    RAISE EXCEPTION 'This invite is no longer open.';
  END IF;

  SELECT * INTO v_game FROM public.studio_games WHERE invite_code = v_code FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'This invite is no longer open.';
  END IF;

  IF v_uid IS NOT NULL THEN
    IF v_game.host_id = v_uid OR v_game.guest_id = v_uid THEN
      RETURN public.studio_game_json(v_game, v_uid);
    END IF;
    IF v_game.phase <> 'lobby' OR v_game.guest_id IS NOT NULL THEN
      RAISE EXCEPTION 'This match already has a player.';
    END IF;
    IF public.studio_is_host(v_uid) THEN
      RAISE EXCEPTION 'Open your lobby to host a new match.';
    END IF;

    UPDATE public.studio_games
    SET guest_id = v_uid
    WHERE id = v_game.id
    RETURNING * INTO v_game;

    RETURN public.studio_game_json(v_game, v_uid);
  END IF;

  IF p_guest_token IS NOT NULL
     AND v_game.guest_token IS NOT NULL
     AND v_game.guest_token = p_guest_token
     AND v_game.guest_id IS NOT NULL THEN
    RETURN public.studio_game_json(v_game, v_game.guest_id);
  END IF;

  IF v_game.phase <> 'lobby' OR v_game.guest_id IS NOT NULL THEN
    RAISE EXCEPTION 'This match already has a player.';
  END IF;

  v_guest_id := gen_random_uuid();
  v_token := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');

  UPDATE public.studio_games
  SET guest_id = v_guest_id, guest_token = v_token
  WHERE id = v_game.id
  RETURNING * INTO v_game;

  RETURN public.studio_game_json(v_game, v_guest_id);
END;
$$;

CREATE FUNCTION public.studio_place_bid(p_game_id uuid, p_amount integer, p_guest_token text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_caller uuid;
  v_game public.studio_games;
  v_budget integer;
  v_is_host boolean;
  v_count integer;
BEGIN
  IF p_amount IS NULL OR p_amount < -1000 OR p_amount > 1000 THEN
    RAISE EXCEPTION 'Bids must be whole dollars from -1000 to 1000.';
  END IF;

  SELECT * INTO v_game FROM public.studio_games WHERE id = p_game_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Match not found.';
  END IF;

  v_caller := public.studio_viewer_id(v_game, p_guest_token);
  IF v_caller IS NULL THEN
    RAISE EXCEPTION 'This invite is no longer open.';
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

CREATE FUNCTION public.studio_tick(p_game_id uuid, p_guest_token text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_caller uuid;
  v_game public.studio_games;
  v_bidding_done boolean;
BEGIN
  SELECT * INTO v_game FROM public.studio_games WHERE id = p_game_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Match not found.';
  END IF;

  v_caller := public.studio_viewer_id(v_game, p_guest_token);
  IF v_caller IS NULL THEN
    RAISE EXCEPTION 'This invite is no longer open.';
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

REVOKE ALL ON FUNCTION public.studio_viewer_id(public.studio_games, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.studio_viewer_id(public.studio_games, text) TO service_role;

REVOKE ALL ON FUNCTION public.studio_game_json(public.studio_games, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.studio_game_json(public.studio_games, uuid) TO service_role;

REVOKE ALL ON FUNCTION public.studio_join_game(text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.studio_join_game(text, text) TO anon, authenticated, service_role;

REVOKE ALL ON FUNCTION public.studio_place_bid(uuid, integer, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.studio_place_bid(uuid, integer, text) TO anon, authenticated, service_role;

REVOKE ALL ON FUNCTION public.studio_tick(uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.studio_tick(uuid, text) TO anon, authenticated, service_role;
