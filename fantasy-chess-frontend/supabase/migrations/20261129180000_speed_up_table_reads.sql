-- Speed up the small reads the dashboard and league pages make on every visit.
-- games.date is the Tuesday key (YYYY.MM.DD); without these indexes a COUNT or
-- per-player lookup scans the whole Titled Tuesday archive.

CREATE INDEX IF NOT EXISTS games_date_idx ON public.games (date);
CREATE INDEX IF NOT EXISTS games_date_white_idx ON public.games (date, white);
CREATE INDEX IF NOT EXISTS games_date_black_idx ON public.games (date, black);

CREATE INDEX IF NOT EXISTS leagues_member_ids_gin_idx ON public.leagues USING GIN (member_ids);

CREATE INDEX IF NOT EXISTS lineups_user_league_week_idx
  ON public.lineups (user_id, league_id, week_start_date);

CREATE INDEX IF NOT EXISTS lineups_bot_league_week_idx
  ON public.lineups (bot_id, league_id, week_start_date);

CREATE INDEX IF NOT EXISTS teams_user_league_idx
  ON public.teams (user_id, league_id);
