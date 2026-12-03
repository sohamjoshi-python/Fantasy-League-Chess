-- Draft starting allotment is 100 coins. Weekly distribution stays 50.
-- Existing balances in leagues that already started a draft are left alone.

ALTER TABLE public.league_coin_balances
  ALTER COLUMN coin_balance SET DEFAULT 100;

CREATE OR REPLACE FUNCTION app_private.create_league_data_for_user(
  user_id_input uuid,
  league_id_input uuid
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  app_today date;
  week_start date;
BEGIN
  app_today := (NOW() AT TIME ZONE 'America/Los_Angeles')::date;
  week_start := app_today - (((EXTRACT(DOW FROM app_today)::int + 6) % 7)::int);

  INSERT INTO public.teams (user_id, league_id, player_ids)
  VALUES (user_id_input, league_id_input, ARRAY[]::uuid[])
  ON CONFLICT (user_id, league_id) DO NOTHING;

  INSERT INTO public.league_coin_balances (user_id, league_id, coin_balance)
  VALUES (user_id_input, league_id_input, 100)
  ON CONFLICT (user_id, league_id) DO NOTHING;

  INSERT INTO public.lineups (user_id, league_id, week_start_date, player_ids, total_points)
  VALUES (user_id_input, league_id_input, week_start, ARRAY[]::uuid[], 0.00)
  ON CONFLICT (user_id, league_id, week_start_date) DO NOTHING;
END;
$$;

CREATE OR REPLACE FUNCTION app_private.initialize_league_coin_balance(
  p_user_id uuid DEFAULT NULL,
  p_bot_id uuid DEFAULT NULL,
  p_league_id uuid DEFAULT NULL
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM public.league_coin_balances
    WHERE (user_id = p_user_id OR bot_id = p_bot_id)
      AND league_id = p_league_id
  ) THEN
    RETURN TRUE;
  END IF;

  INSERT INTO public.league_coin_balances (user_id, bot_id, league_id, coin_balance)
  VALUES (p_user_id, p_bot_id, p_league_id, 100);

  INSERT INTO public.coin_transactions (
    user_id, bot_id, league_id, transaction_type, amount, balance_after, description
  ) VALUES (
    p_user_id, p_bot_id, p_league_id, 'join_bonus', 100, 100, 'Initial coin balance for joining league'
  );

  RETURN TRUE;
EXCEPTION
  WHEN OTHERS THEN
    RETURN FALSE;
END;
$$;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'league_coin_balances'
      AND policyname = 'league_coin_balances_creator_adds_bot'
  ) THEN
    EXECUTE $policy$
      ALTER POLICY league_coin_balances_creator_adds_bot
        ON public.league_coin_balances
        WITH CHECK (
          user_id IS NULL
          AND bot_id IS NOT NULL
          AND coin_balance = 100
          AND EXISTS (
            SELECT 1
            FROM public.bots
            JOIN public.leagues ON leagues.id = bots.league_id
            WHERE bots.id = league_coin_balances.bot_id
              AND bots.league_id = league_coin_balances.league_id
              AND leagues.creator_id = (SELECT auth.uid())
          )
        )
    $policy$;
  END IF;
END $$;

-- Leagues that have not opened a draft yet should get the new allotment.
UPDATE public.league_coin_balances AS balance
SET coin_balance = 100,
    updated_at = now()
FROM public.leagues AS league
WHERE league.id = balance.league_id
  AND COALESCE(league.marketplace_started, false) = false
  AND COALESCE(league.draft_started, false) = false
  AND COALESCE(league.marketplace_completed, false) = false
  AND COALESCE(league.draft_completed, false) = false
  AND balance.coin_balance = 50;
