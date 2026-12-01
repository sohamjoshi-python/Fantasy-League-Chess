-- Hidden 1v1 Titled Tuesday blind auction. Host-only create, invite join, 30s
-- simultaneous bids, then last-four-Tuesday scoring. Bids stay off the game
-- row until reveal so realtime cannot leak the opponent's number.

CREATE TABLE public.studio_games (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  invite_code text NOT NULL UNIQUE,
  host_id uuid NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  guest_id uuid REFERENCES auth.users (id) ON DELETE SET NULL,
  phase text NOT NULL DEFAULT 'lobby'
    CHECK (phase IN ('lobby', 'bidding', 'revealed', 'done')),
  phase_ends_at timestamptz,
  round_index integer NOT NULL DEFAULT 0 CHECK (round_index >= 0 AND round_index <= 10),
  player_order uuid[] NOT NULL DEFAULT ARRAY[]::uuid[],
  host_player_ids uuid[] NOT NULL DEFAULT ARRAY[]::uuid[],
  guest_player_ids uuid[] NOT NULL DEFAULT ARRAY[]::uuid[],
  host_budget integer NOT NULL DEFAULT 10,
  guest_budget integer NOT NULL DEFAULT 10,
  host_has_bid boolean NOT NULL DEFAULT false,
  guest_has_bid boolean NOT NULL DEFAULT false,
  reveal_host_bid integer,
  reveal_guest_bid integer,
  reveal_winner_id uuid,
  scores jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.studio_bids (
  game_id uuid NOT NULL REFERENCES public.studio_games (id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  round_index integer NOT NULL,
  amount integer NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (game_id, user_id, round_index)
);

CREATE INDEX studio_games_host_idx ON public.studio_games (host_id, created_at DESC);
CREATE INDEX studio_games_guest_idx ON public.studio_games (guest_id);

ALTER TABLE public.studio_games ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.studio_bids ENABLE ROW LEVEL SECURITY;

CREATE POLICY studio_games_participants_read
  ON public.studio_games
  FOR SELECT
  TO authenticated
  USING (host_id = (SELECT auth.uid()) OR guest_id = (SELECT auth.uid()));

CREATE POLICY studio_bids_own_read
  ON public.studio_bids
  FOR SELECT
  TO authenticated
  USING (user_id = (SELECT auth.uid()));

GRANT SELECT ON public.studio_games TO authenticated;
GRANT SELECT ON public.studio_bids TO authenticated;
REVOKE INSERT, UPDATE, DELETE ON public.studio_games FROM PUBLIC, anon, authenticated;
REVOKE INSERT, UPDATE, DELETE ON public.studio_bids FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.studio_touch_updated_at()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  NEW.updated_at := pg_catalog.now();
  RETURN NEW;
END;
$$;

CREATE TRIGGER studio_games_touch
  BEFORE UPDATE ON public.studio_games
  FOR EACH ROW
  EXECUTE FUNCTION public.studio_touch_updated_at();

CREATE TRIGGER studio_bids_touch
  BEFORE UPDATE ON public.studio_bids
  FOR EACH ROW
  EXECUTE FUNCTION public.studio_touch_updated_at();

CREATE OR REPLACE FUNCTION public.studio_is_host(p_user_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.users AS u
    WHERE u.id = p_user_id
      AND lower(u.username) = 'sacrificethequeen3'
  );
$$;

CREATE OR REPLACE FUNCTION public.studio_new_invite_code()
RETURNS text
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_code text;
  v_n integer := 0;
BEGIN
  LOOP
    v_code := upper(substr(md5(random()::text || clock_timestamp()::text), 1, 8));
    EXIT WHEN NOT EXISTS (SELECT 1 FROM public.studio_games WHERE invite_code = v_code);
    v_n := v_n + 1;
    IF v_n > 20 THEN
      RAISE EXCEPTION 'Could not start a match. Try again.';
    END IF;
  END LOOP;
  RETURN v_code;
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
    'guest_username', (SELECT u.username FROM public.users AS u WHERE u.id = p_game.guest_id),
    'host_budget', p_game.host_budget,
    'guest_budget', p_game.guest_budget,
    'host_player_ids', to_jsonb(COALESCE(p_game.host_player_ids, ARRAY[]::uuid[])),
    'guest_player_ids', to_jsonb(COALESCE(p_game.guest_player_ids, ARRAY[]::uuid[])),
    'player_order', to_jsonb(COALESCE(p_game.player_order, ARRAY[]::uuid[])),
    'current_player_id', CASE
      WHEN p_game.phase IN ('bidding', 'revealed') AND p_game.round_index BETWEEN 0 AND 9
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
      WHEN p_game.phase IN ('revealed', 'done') THEN p_game.reveal_winner_id
      ELSE NULL
    END,
    'scores', p_game.scores,
    'created_at', p_game.created_at
  );
$$;

CREATE OR REPLACE FUNCTION public.studio_score_lineups(p_game public.studio_games)
RETURNS jsonb
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_weeks jsonb := '[]'::jsonb;
  v_date text;
  v_host_total numeric := 0;
  v_guest_total numeric := 0;
  v_host_week numeric;
  v_guest_week numeric;
  v_host_players jsonb;
  v_guest_players jsonb;
BEGIN
  FOR v_date IN
    SELECT date
    FROM (
      SELECT g.date
      FROM public.games AS g
      GROUP BY g.date
      ORDER BY g.date DESC
      LIMIT 4
    ) AS recent
    ORDER BY date
  LOOP
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
             'id', p.id,
             'name', p.name,
             'points', p.pts
           ) ORDER BY p.pts DESC, p.name), '[]'::jsonb),
           COALESCE(SUM(p.pts), 0)
    INTO v_host_players, v_host_week
    FROM (
      SELECT cp.id, cp.name, COALESCE(SUM(
        CASE
          WHEN lower(g.white) = lower(cp.name) THEN COALESCE(g.white_points, 0)
          WHEN lower(g.black) = lower(cp.name) THEN COALESCE(g.black_points, 0)
          ELSE 0
        END
      ), 0) AS pts
      FROM public.chess_players AS cp
      LEFT JOIN public.games AS g
        ON g.date = v_date
       AND (lower(g.white) = lower(cp.name) OR lower(g.black) = lower(cp.name))
      WHERE cp.id = ANY (COALESCE(p_game.host_player_ids, ARRAY[]::uuid[]))
      GROUP BY cp.id, cp.name
    ) AS p;

    SELECT COALESCE(jsonb_agg(jsonb_build_object(
             'id', p.id,
             'name', p.name,
             'points', p.pts
           ) ORDER BY p.pts DESC, p.name), '[]'::jsonb),
           COALESCE(SUM(p.pts), 0)
    INTO v_guest_players, v_guest_week
    FROM (
      SELECT cp.id, cp.name, COALESCE(SUM(
        CASE
          WHEN lower(g.white) = lower(cp.name) THEN COALESCE(g.white_points, 0)
          WHEN lower(g.black) = lower(cp.name) THEN COALESCE(g.black_points, 0)
          ELSE 0
        END
      ), 0) AS pts
      FROM public.chess_players AS cp
      LEFT JOIN public.games AS g
        ON g.date = v_date
       AND (lower(g.white) = lower(cp.name) OR lower(g.black) = lower(cp.name))
      WHERE cp.id = ANY (COALESCE(p_game.guest_player_ids, ARRAY[]::uuid[]))
      GROUP BY cp.id, cp.name
    ) AS p;

    v_host_total := v_host_total + v_host_week;
    v_guest_total := v_guest_total + v_guest_week;
    v_weeks := v_weeks || jsonb_build_array(jsonb_build_object(
      'date', v_date,
      'host', v_host_week,
      'guest', v_guest_week,
      'host_players', COALESCE(v_host_players, '[]'::jsonb),
      'guest_players', COALESCE(v_guest_players, '[]'::jsonb)
    ));
  END LOOP;

  RETURN jsonb_build_object(
    'weeks', v_weeks,
    'host_total', v_host_total,
    'guest_total', v_guest_total
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.studio_resolve_round(p_game public.studio_games)
RETURNS public.studio_games
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_host_bid integer := 0;
  v_guest_bid integer := 0;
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

  IF v_host_bid > v_guest_bid THEN
    v_winner := p_game.host_id;
  ELSIF v_guest_bid > v_host_bid THEN
    v_winner := p_game.guest_id;
  ELSIF random() < 0.5 THEN
    v_winner := p_game.host_id;
  ELSE
    v_winner := p_game.guest_id;
  END IF;

  IF v_winner = p_game.host_id THEN
    p_game.host_player_ids := COALESCE(p_game.host_player_ids, ARRAY[]::uuid[]) || v_player;
    p_game.host_budget := p_game.host_budget - v_host_bid;
  ELSE
    p_game.guest_player_ids := COALESCE(p_game.guest_player_ids, ARRAY[]::uuid[]) || v_player;
    p_game.guest_budget := p_game.guest_budget - v_guest_bid;
  END IF;

  p_game.reveal_host_bid := v_host_bid;
  p_game.reveal_guest_bid := v_guest_bid;
  p_game.reveal_winner_id := v_winner;
  p_game.phase := 'revealed';
  p_game.phase_ends_at := pg_catalog.now() + interval '5 seconds';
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
      AND phase IN ('lobby', 'bidding', 'revealed')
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

CREATE OR REPLACE FUNCTION public.studio_join_game(p_code text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_caller uuid := auth.uid();
  v_game public.studio_games;
  v_code text := upper(btrim(COALESCE(p_code, '')));
BEGIN
  IF v_caller IS NULL THEN
    RAISE EXCEPTION 'Please sign in again';
  END IF;
  IF v_code !~ '^[A-Z0-9]{8}$' THEN
    RAISE EXCEPTION 'This invite is no longer open.';
  END IF;

  SELECT * INTO v_game FROM public.studio_games WHERE invite_code = v_code FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'This invite is no longer open.';
  END IF;

  IF v_game.host_id = v_caller OR v_game.guest_id = v_caller THEN
    RETURN public.studio_game_json(v_game, v_caller);
  END IF;

  IF v_game.phase <> 'lobby' OR v_game.guest_id IS NOT NULL THEN
    RAISE EXCEPTION 'This match already has a player.';
  END IF;
  IF public.studio_is_host(v_caller) THEN
    RAISE EXCEPTION 'Open your lobby to host a new match.';
  END IF;

  UPDATE public.studio_games
  SET guest_id = v_caller
  WHERE id = v_game.id
  RETURNING * INTO v_game;

  RETURN public.studio_game_json(v_game, v_caller);
END;
$$;

CREATE OR REPLACE FUNCTION public.studio_start_game(p_game_id uuid)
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
    RAISE EXCEPTION 'Only the host can start.';
  END IF;
  IF v_game.phase <> 'lobby' THEN
    RETURN public.studio_game_json(v_game, v_caller);
  END IF;
  IF v_game.guest_id IS NULL THEN
    RAISE EXCEPTION 'Invite a player before starting.';
  END IF;

  UPDATE public.studio_games
  SET
    phase = 'bidding',
    round_index = 0,
    phase_ends_at = pg_catalog.now() + interval '30 seconds',
    host_has_bid = false,
    guest_has_bid = false,
    reveal_host_bid = NULL,
    reveal_guest_bid = NULL,
    reveal_winner_id = NULL
  WHERE id = v_game.id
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

CREATE OR REPLACE FUNCTION public.studio_cancel_lobby(p_game_id uuid)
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
    RAISE EXCEPTION 'Only the host can cancel.';
  END IF;
  IF v_game.phase <> 'lobby' THEN
    RAISE EXCEPTION 'This match has already started.';
  END IF;

  DELETE FROM public.studio_games WHERE id = v_game.id;
  RETURN jsonb_build_object('ok', true);
END;
$$;

CREATE OR REPLACE FUNCTION public.studio_list_games()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_caller uuid := auth.uid();
BEGIN
  IF v_caller IS NULL THEN
    RAISE EXCEPTION 'Please sign in again';
  END IF;
  IF NOT public.studio_is_host(v_caller) THEN
    RAISE EXCEPTION 'You cannot create a match.';
  END IF;

  RETURN COALESCE((
    SELECT jsonb_agg(public.studio_game_json(g, v_caller) ORDER BY g.created_at DESC)
    FROM public.studio_games AS g
    WHERE g.host_id = v_caller
  ), '[]'::jsonb);
END;
$$;

REVOKE ALL ON FUNCTION public.studio_is_host(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.studio_is_host(uuid) TO service_role;

REVOKE ALL ON FUNCTION public.studio_new_invite_code() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.studio_new_invite_code() TO service_role;

REVOKE ALL ON FUNCTION public.studio_game_json(public.studio_games, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.studio_game_json(public.studio_games, uuid) TO service_role;

REVOKE ALL ON FUNCTION public.studio_score_lineups(public.studio_games) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.studio_score_lineups(public.studio_games) TO service_role;

REVOKE ALL ON FUNCTION public.studio_resolve_round(public.studio_games) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.studio_resolve_round(public.studio_games) TO service_role;

REVOKE ALL ON FUNCTION public.studio_create_game() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.studio_create_game() TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.studio_join_game(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.studio_join_game(text) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.studio_start_game(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.studio_start_game(uuid) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.studio_place_bid(uuid, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.studio_place_bid(uuid, integer) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.studio_tick(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.studio_tick(uuid) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.studio_cancel_lobby(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.studio_cancel_lobby(uuid) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.studio_list_games() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.studio_list_games() TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.studio_touch_updated_at() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.studio_touch_updated_at() TO postgres, service_role;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime')
     AND NOT EXISTS (
       SELECT 1
       FROM pg_publication_tables
       WHERE pubname = 'supabase_realtime'
         AND schemaname = 'public'
         AND tablename = 'studio_games'
     ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.studio_games;
  END IF;
END $$;
