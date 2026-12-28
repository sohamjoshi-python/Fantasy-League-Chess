-- 1. New accounts start with 1,000 gems, as the site says. The signup trigger
--    created the row with 100 first, so the app's own 1,000 was always skipped.
-- 2. Daily bonus: 5 gems, once per Pacific calendar day, collected by the player.
--
-- Existing balances are not changed here.

ALTER TABLE public.users ALTER COLUMN coins SET DEFAULT 1000;

CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'extensions'
AS $function$
BEGIN
  INSERT INTO public.users (
    id, email, username, coins, star_points, selected_avatar_url, created_at, updated_at
  )
  VALUES (
    NEW.id,
    NEW.email,
    COALESCE(NEW.raw_user_meta_data->>'display_name', split_part(NEW.email, '@', 1)),
    1000, -- Starting gems
    50,   -- Starting star points
    NULL,
    NOW(),
    NOW()
  );
  RETURN NEW;
EXCEPTION
  WHEN unique_violation THEN
    RETURN NEW;
  WHEN OTHERS THEN
    -- Never block a signup because the profile row failed.
    RAISE WARNING 'Error in handle_new_user trigger: %', SQLERRM;
    RETURN NEW;
END;
$function$;

-- ---------------------------------------------------------------- daily bonus
-- The primary key is what limits a player to one bonus a day.
CREATE TABLE IF NOT EXISTS public.daily_gem_claims (
  user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  claim_date date NOT NULL,
  amount integer NOT NULL CHECK (amount > 0),
  claimed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, claim_date)
);

ALTER TABLE public.daily_gem_claims ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.daily_gem_claims FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.daily_gem_claims TO authenticated;
GRANT ALL ON public.daily_gem_claims TO service_role;

DROP POLICY IF EXISTS daily_gem_claims_select_own ON public.daily_gem_claims;
CREATE POLICY daily_gem_claims_select_own
  ON public.daily_gem_claims
  FOR SELECT
  TO authenticated
  USING (user_id = (SELECT auth.uid()));

-- Runs as the caller, so row level security limits it to their own claims.
CREATE OR REPLACE FUNCTION public.get_daily_gem_status()
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
  SELECT pg_catalog.jsonb_build_object(
    'available', auth.uid() IS NOT NULL AND NOT EXISTS (
      SELECT 1
      FROM public.daily_gem_claims c
      WHERE c.user_id = auth.uid()
        AND c.claim_date = today.d
    ),
    'amount', 5,
    'date', today.d,
    'resets_at', (today.d + 1)::timestamp AT TIME ZONE 'America/Los_Angeles'
  )
  FROM (SELECT (pg_catalog.now() AT TIME ZONE 'America/Los_Angeles')::date AS d) AS today;
$$;

CREATE OR REPLACE FUNCTION app_private.claim_daily_gems()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user uuid := auth.uid();
  v_today date := (pg_catalog.now() AT TIME ZONE 'America/Los_Angeles')::date;
  v_amount constant integer := 5;
  v_balance integer;
BEGIN
  IF v_user IS NULL THEN
    RAISE EXCEPTION 'Sign in to collect gems' USING ERRCODE = '42501';
  END IF;

  INSERT INTO public.daily_gem_claims (user_id, claim_date, amount)
  VALUES (v_user, v_today, v_amount)
  ON CONFLICT (user_id, claim_date) DO NOTHING;

  IF NOT FOUND THEN
    SELECT coins INTO v_balance FROM public.users WHERE id = v_user;
    RETURN pg_catalog.jsonb_build_object('claimed', false, 'amount', 0, 'balance', v_balance);
  END IF;

  UPDATE public.users
  SET coins = COALESCE(coins, 0) + v_amount,
      updated_at = pg_catalog.now()
  WHERE id = v_user
  RETURNING coins INTO v_balance;

  RETURN pg_catalog.jsonb_build_object('claimed', true, 'amount', v_amount, 'balance', v_balance);
END;
$$;

CREATE OR REPLACE FUNCTION public.claim_daily_gems()
RETURNS jsonb
LANGUAGE sql
SECURITY INVOKER
SET search_path = ''
AS $$
  SELECT app_private.claim_daily_gems();
$$;

REVOKE ALL ON FUNCTION public.get_daily_gem_status() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.claim_daily_gems() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION app_private.claim_daily_gems() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_daily_gem_status() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.claim_daily_gems() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION app_private.claim_daily_gems() TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';
