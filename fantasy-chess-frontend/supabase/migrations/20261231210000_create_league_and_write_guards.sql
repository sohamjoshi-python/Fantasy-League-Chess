-- 1. create_league: the league, the buy-in and the creator's team are saved together
--    or not at all.
-- 2. Close direct-write paths that let a signed-in user mint gems, read private join
--    codes, or damage a league that is under way.
--
-- As elsewhere, guards only limit direct API writes (current_user = 'authenticated').
-- Game functions and service jobs run as their owner and are not affected.

-- ------------------------------------------------------------ new leagues
-- Runs for create_league and for older cached versions of the site that still insert
-- directly. Those then set coins to (balance - buy-in), which is already the balance.
CREATE OR REPLACE FUNCTION public.guard_league_new_row()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO ''
AS $function$
DECLARE
  caller uuid := auth.uid();
BEGIN
  IF current_user <> 'authenticated' THEN
    RETURN NEW;
  END IF;

  IF COALESCE(btrim(NEW.name), '') = '' THEN
    RAISE EXCEPTION 'Please enter a league name' USING ERRCODE = '22023';
  END IF;
  IF NEW.buy_in IS NULL OR NEW.buy_in < 1 THEN
    RAISE EXCEPTION 'Buy-in must be at least 1 gem' USING ERRCODE = '22023';
  END IF;
  NEW.max_members := COALESCE(NEW.max_members, 10);
  IF NEW.max_members < 2 OR NEW.max_members > 100 THEN
    RAISE EXCEPTION 'Max members must be between 2 and 100' USING ERRCODE = '22023';
  END IF;

  NEW.creator_id := caller;
  NEW.member_ids := ARRAY[caller];
  NEW.draft_order := ARRAY[caller];
  NEW.end_date := (NEW.start_date + interval '1 month')::date;
  NEW.created_at := now();
  NEW.updated_at := now();
  NEW.payout_processed := false;
  NEW.current_draft_turn := 0;
  NEW.draft_started := false;
  NEW.draft_start_time := NULL;
  NEW.draft_completed := false;
  NEW.marketplace_started := false;
  NEW.marketplace_start_time := NULL;
  NEW.marketplace_completed := false;
  NEW.marketplace_order := ARRAY[]::uuid[];
  NEW.current_marketplace_turn := 0;
  NEW.marketplace_withdrawn_ids := ARRAY[]::uuid[];
  NEW.max_players_per_team := 10;
  NEW.marketplace_turn_started_at := NULL;
  NEW.marketplace_turn_email_sent_for := NULL;
  NEW.marketplace_started_email_sent_at := NULL;
  NEW.league_started_email_sent_at := NULL;

  UPDATE public.users
  SET coins = coins - NEW.buy_in
  WHERE id = caller AND coins >= NEW.buy_in;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'You don''t have enough gems for this buy-in' USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS trg_guard_league_new_row ON public.leagues;
CREATE TRIGGER trg_guard_league_new_row
  BEFORE INSERT ON public.leagues
  FOR EACH ROW EXECUTE FUNCTION public.guard_league_new_row();

-- Runs as the caller, so row level security and every guard above still apply.
CREATE OR REPLACE FUNCTION public.create_league(
  p_name text,
  p_description text,
  p_is_public boolean,
  p_buy_in integer,
  p_max_members integer,
  p_start_date date
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path TO ''
AS $function$
DECLARE
  caller uuid := auth.uid();
  -- No 0/O or 1/I, so codes survive being read aloud or copied by hand.
  alphabet constant text := '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
  random_bytes bytea;
  new_code text;
  new_id uuid;
BEGIN
  IF caller IS NULL THEN
    RAISE EXCEPTION 'You must be signed in to create a league' USING ERRCODE = '42501';
  END IF;

  FOR attempt IN 1..5 LOOP
    random_bytes := uuid_send(gen_random_uuid());
    SELECT string_agg(substr(alphabet, 1 + get_byte(random_bytes, i) % 32, 1), '')
    INTO new_code
    FROM generate_series(0, 5) AS i;

    BEGIN
      INSERT INTO public.leagues (
        name, description, is_public, buy_in, max_members, start_date, end_date, join_code, creator_id
      )
      VALUES (
        btrim(p_name), NULLIF(btrim(p_description), ''), COALESCE(p_is_public, true),
        p_buy_in, p_max_members, p_start_date, p_start_date, new_code, caller
      )
      RETURNING id INTO new_id;
      EXIT;
    EXCEPTION WHEN unique_violation THEN
      new_id := NULL; -- that join code is taken, try another
    END;
  END LOOP;

  IF new_id IS NULL THEN
    RAISE EXCEPTION 'Could not create the league. Please try again.';
  END IF;

  PERFORM public.create_league_data_for_user(caller, new_id);
  RETURN new_id;
END;
$function$;

REVOKE ALL ON FUNCTION public.create_league(text, text, boolean, integer, integer, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_league(text, text, boolean, integer, integer, date) TO authenticated, service_role;

-- A negative buy-in would have paid people to join.
ALTER TABLE public.leagues DROP CONSTRAINT IF EXISTS leagues_buy_in_not_negative;
ALTER TABLE public.leagues ADD CONSTRAINT leagues_buy_in_not_negative CHECK (buy_in >= 0);

-- ------------------------------------------------------- existing leagues
-- Payouts are buy_in x members once end_date passes, so nobody, including the creator,
-- may change those by hand.
CREATE OR REPLACE FUNCTION public.guard_league_fixed_fields()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO ''
AS $function$
DECLARE
  old_members uuid[] := COALESCE(OLD.member_ids, ARRAY[]::uuid[]);
  new_members uuid[] := COALESCE(NEW.member_ids, ARRAY[]::uuid[]);
BEGIN
  IF current_user <> 'authenticated' THEN
    RETURN NEW;
  END IF;

  IF NEW.id IS DISTINCT FROM OLD.id
     OR NEW.creator_id IS DISTINCT FROM OLD.creator_id
     OR NEW.created_at IS DISTINCT FROM OLD.created_at
     OR NEW.buy_in IS DISTINCT FROM OLD.buy_in
     OR NEW.max_members IS DISTINCT FROM OLD.max_members
     OR NEW.start_date IS DISTINCT FROM OLD.start_date
     OR NEW.end_date IS DISTINCT FROM OLD.end_date
     OR NEW.join_code IS DISTINCT FROM OLD.join_code
     OR NEW.payout_processed IS DISTINCT FROM OLD.payout_processed
     OR NEW.max_players_per_team IS DISTINCT FROM OLD.max_players_per_team
     OR NEW.marketplace_withdrawn_ids IS DISTINCT FROM OLD.marketplace_withdrawn_ids
     OR NEW.league_started_email_sent_at IS DISTINCT FROM OLD.league_started_email_sent_at
     OR NEW.marketplace_started_email_sent_at IS DISTINCT FROM OLD.marketplace_started_email_sent_at
     OR NEW.marketplace_turn_email_sent_for IS DISTINCT FROM OLD.marketplace_turn_email_sent_for
  THEN
    RAISE EXCEPTION 'League settings cannot be changed after the league is created' USING ERRCODE = '42501';
  END IF;

  IF new_members IS DISTINCT FROM old_members THEN
    IF OLD.start_date <= (now() AT TIME ZONE 'America/Los_Angeles')::date THEN
      RAISE EXCEPTION 'Members cannot be changed after the league has started' USING ERRCODE = '42501';
    END IF;
    IF cardinality(new_members) <> (SELECT count(DISTINCT m.id) FROM unnest(new_members) AS m(id)) THEN
      RAISE EXCEPTION 'A member can only be listed once' USING ERRCODE = '23514';
    END IF;
    -- People join through join_league_atomic, which charges the buy-in.
    IF EXISTS (
      SELECT 1 FROM unnest(new_members) AS m(id)
      WHERE NOT (m.id = ANY (old_members))
        AND NOT EXISTS (SELECT 1 FROM public.bots b WHERE b.id = m.id AND b.league_id = OLD.id)
    ) THEN
      RAISE EXCEPTION 'Players have to join the league themselves' USING ERRCODE = '42501';
    END IF;
  END IF;

  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS trg_guard_league_fixed_fields ON public.leagues;
CREATE TRIGGER trg_guard_league_fixed_fields
  BEFORE UPDATE ON public.leagues
  FOR EACH ROW EXECUTE FUNCTION public.guard_league_fixed_fields();

-- Once a league starts, its creator can no longer delete it or other people's entries.
CREATE OR REPLACE FUNCTION app_private.delete_league_clean(league_uuid uuid)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'extensions'
AS $function$
DECLARE
  league_name text;
  league_creator uuid;
  league_start date;
  deleted_count integer;
BEGIN
  SELECT name, creator_id, start_date INTO league_name, league_creator, league_start
  FROM leagues WHERE id = league_uuid;

  IF league_name IS NULL THEN
    RETURN 'League not found';
  END IF;
  IF auth.uid() IS NULL OR auth.uid() IS DISTINCT FROM league_creator THEN
    RAISE EXCEPTION 'Only the league creator can delete this league' USING ERRCODE = '42501';
  END IF;
  IF league_start <= (now() AT TIME ZONE 'America/Los_Angeles')::date THEN
    RAISE EXCEPTION 'Leagues cannot be deleted after they have started' USING ERRCODE = '42501';
  END IF;

  DELETE FROM marketplace_turns WHERE league_id = league_uuid;
  DELETE FROM lineups WHERE league_id = league_uuid;
  DELETE FROM teams WHERE league_id = league_uuid;
  DELETE FROM bots WHERE league_id = league_uuid;
  DELETE FROM league_coin_balances WHERE league_id = league_uuid;
  DELETE FROM leagues WHERE id = league_uuid;
  GET DIAGNOSTICS deleted_count = ROW_COUNT;

  IF deleted_count > 0 THEN
    RETURN 'League "' || league_name || '" deleted successfully';
  END IF;
  RETURN 'Failed to delete league "' || league_name || '"';
END;
$function$;

DROP POLICY IF EXISTS flc_delete_1 ON public.leagues;
CREATE POLICY flc_delete_1 ON public.leagues FOR DELETE TO authenticated
  USING (
    creator_id = (SELECT auth.uid())
    AND start_date > (now() AT TIME ZONE 'America/Los_Angeles')::date
  );

DROP POLICY IF EXISTS teams_leave_or_creator_removes ON public.teams;
CREATE POLICY teams_leave_or_creator_removes ON public.teams FOR DELETE TO authenticated
  USING (
    user_id = (SELECT auth.uid())
    OR EXISTS (
      SELECT 1 FROM public.leagues l
      WHERE l.id = teams.league_id
        AND l.creator_id = (SELECT auth.uid())
        AND (teams.bot_id IS NOT NULL OR l.start_date > (now() AT TIME ZONE 'America/Los_Angeles')::date)
    )
  );

DROP POLICY IF EXISTS lineups_leave_or_creator_removes ON public.lineups;
CREATE POLICY lineups_leave_or_creator_removes ON public.lineups FOR DELETE TO authenticated
  USING (
    user_id = (SELECT auth.uid())
    OR EXISTS (
      SELECT 1 FROM public.leagues l
      WHERE l.id = lineups.league_id
        AND l.creator_id = (SELECT auth.uid())
        AND (lineups.bot_id IS NOT NULL OR l.start_date > (now() AT TIME ZONE 'America/Los_Angeles')::date)
    )
  );

-- A creator closing their account used to delete the whole league for everyone in it.
ALTER TABLE public.leagues DROP CONSTRAINT leagues_creator_id_fkey;
ALTER TABLE public.leagues ADD CONSTRAINT leagues_creator_id_fkey
  FOREIGN KEY (creator_id) REFERENCES public.users(id) ON DELETE SET NULL;

-- --------------------------------------------------------- private leagues
-- Every league, with its join code, was readable by anyone, signed in or not.
-- Public leagues and join codes still work through their own functions. The team check
-- keeps a league visible for the moment between leaving it and the team being removed.
CREATE OR REPLACE FUNCTION app_private.user_has_team_in_league(p_league_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO ''
AS $function$
  SELECT EXISTS (
    SELECT 1 FROM public.teams t
    WHERE t.league_id = p_league_id AND t.user_id = auth.uid()
  );
$function$;
REVOKE ALL ON FUNCTION app_private.user_has_team_in_league(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION app_private.user_has_team_in_league(uuid) TO authenticated, service_role;

DROP POLICY IF EXISTS flc_select_1 ON public.leagues;
CREATE POLICY flc_select_1 ON public.leagues FOR SELECT TO authenticated
  USING (
    is_public
    OR creator_id = (SELECT auth.uid())
    OR (SELECT auth.uid()) = ANY (COALESCE(member_ids, ARRAY[]::uuid[]))
    OR app_private.user_has_team_in_league(id)
  );

-- Leaving a league removes your membership first, and by then you could not see your own
-- team or lineups, so the site's cleanup deleted nothing.
DROP POLICY IF EXISTS league_members_can_view_teams ON public.teams;
CREATE POLICY league_members_can_view_teams ON public.teams FOR SELECT TO authenticated
  USING (user_id = (SELECT auth.uid()) OR app_private.user_is_league_participant(league_id));
DROP POLICY IF EXISTS league_members_can_view_lineups ON public.lineups;
CREATE POLICY league_members_can_view_lineups ON public.lineups FOR SELECT TO authenticated
  USING (user_id = (SELECT auth.uid()) OR app_private.user_is_league_participant(league_id));

-- ------------------------------------------------------------------- bots
-- Payouts skip any member whose id is also a bot id, so a bot may not choose its id.
CREATE OR REPLACE FUNCTION public.guard_bot_edits()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO ''
AS $function$
BEGIN
  IF current_user <> 'authenticated' THEN
    RETURN NEW;
  END IF;
  IF COALESCE(btrim(NEW.name), '') = '' OR length(NEW.name) > 40 THEN
    RAISE EXCEPTION 'Bot names must be 1 to 40 characters' USING ERRCODE = '22001';
  END IF;
  IF TG_OP = 'INSERT' THEN
    NEW.id := gen_random_uuid();
    NEW.created_at := now();
    IF EXISTS (SELECT 1 FROM public.bots b WHERE b.league_id = NEW.league_id) THEN
      RAISE EXCEPTION 'League already has a bot' USING ERRCODE = '23514';
    END IF;
  ELSIF NEW.id IS DISTINCT FROM OLD.id OR NEW.league_id IS DISTINCT FROM OLD.league_id THEN
    RAISE EXCEPTION 'A bot cannot be moved to another league' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS trg_guard_bot_edits ON public.bots;
CREATE TRIGGER trg_guard_bot_edits
  BEFORE INSERT OR UPDATE ON public.bots
  FOR EACH ROW EXECUTE FUNCTION public.guard_bot_edits();

-- The lineup guard waves bot rows through, so a row carrying both ids skipped the
-- roster and lock checks while still scoring for the player.
ALTER TABLE public.lineups DROP CONSTRAINT IF EXISTS lineups_user_or_bot;
ALTER TABLE public.lineups ADD CONSTRAINT lineups_user_or_bot CHECK (user_id IS NULL OR bot_id IS NULL);
ALTER TABLE public.teams DROP CONSTRAINT IF EXISTS teams_user_or_bot;
ALTER TABLE public.teams ADD CONSTRAINT teams_user_or_bot CHECK (user_id IS NULL OR bot_id IS NULL);
ALTER TABLE public.league_coin_balances DROP CONSTRAINT IF EXISTS league_coin_balances_user_or_bot;
ALTER TABLE public.league_coin_balances ADD CONSTRAINT league_coin_balances_user_or_bot CHECK (user_id IS NULL OR bot_id IS NULL);

-- --------------------------------------------------------------- accounts
-- Deleting and re-adding your own profile row reset it to 1,000 gems. Closing an
-- account goes through the delete-account function instead.
DROP POLICY IF EXISTS flc_delete_1 ON public.users;

-- The 40-character name limit now also covers the name given at signup.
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
    left(COALESCE(NULLIF(btrim(NEW.raw_user_meta_data->>'display_name'), ''), split_part(NEW.email, '@', 1)), 40),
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

-- Starting league coins are only for yourself, in a league you belong to.
CREATE OR REPLACE FUNCTION public.initialize_league_coin_balance(p_user_id uuid, p_league_id uuid)
RETURNS void
LANGUAGE plpgsql
SET search_path TO 'app_private', 'public', 'extensions'
AS $function$
BEGIN
  IF current_user = 'authenticated' AND (
    p_user_id IS DISTINCT FROM auth.uid() OR NOT app_private.user_is_league_participant(p_league_id)
  ) THEN
    RAISE EXCEPTION 'You are not a member of this league' USING ERRCODE = '42501';
  END IF;
  PERFORM app_private.initialize_league_coin_balance(p_user_id, p_league_id);
END;
$function$;

CREATE OR REPLACE FUNCTION public.initialize_league_coin_balance(
  p_user_id uuid DEFAULT NULL::uuid, p_bot_id uuid DEFAULT NULL::uuid, p_league_id uuid DEFAULT NULL::uuid
)
RETURNS boolean
LANGUAGE plpgsql
SET search_path TO 'app_private', 'public', 'extensions'
AS $function$
BEGIN
  IF current_user = 'authenticated' AND (
    p_user_id IS DISTINCT FROM auth.uid() OR p_bot_id IS NOT NULL
    OR NOT app_private.user_is_league_participant(p_league_id)
  ) THEN
    RAISE EXCEPTION 'You are not a member of this league' USING ERRCODE = '42501';
  END IF;
  RETURN app_private.initialize_league_coin_balance(p_user_id, p_bot_id, p_league_id);
END;
$function$;

-- ------------------------------------------------- unused write access
-- The site never writes these directly; the draft functions do.
REVOKE INSERT, UPDATE ON public.marketplace_turns FROM authenticated;
REVOKE EXECUTE ON FUNCTION public.update_league_discord_info(uuid, text, text, text) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.get_league_discord_info(uuid) FROM PUBLIC, anon, authenticated;

-- Signed-out visitors only ever write feedback.
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON ALL TABLES IN SCHEMA public FROM anon;
GRANT INSERT ON public.feedback_reports TO anon;
REVOKE TRUNCATE ON ALL TABLES IN SCHEMA public FROM authenticated;

NOTIFY pgrst, 'reload schema';
