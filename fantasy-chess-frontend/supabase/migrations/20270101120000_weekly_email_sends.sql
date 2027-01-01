-- One row per person, week and kind of weekly email. process-weekly-results adds the
-- row before it sends, so the Tuesday run, the Wednesday backup and any manual rerun
-- can only email someone once. It used to look in public.emails, which does not exist.

CREATE TABLE IF NOT EXISTS public.weekly_email_sends (
  week_date date NOT NULL,
  kind text NOT NULL CHECK (kind IN ('results', 'roster')),
  user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  claimed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (week_date, kind, user_id)
);

ALTER TABLE public.weekly_email_sends ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.weekly_email_sends FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, DELETE ON public.weekly_email_sends TO service_role;

-- Everyone already emailed in earlier weeks, so a rerun for those weeks stays quiet.
INSERT INTO public.weekly_email_sends (week_date, kind, user_id, claimed_at)
SELECT
  (n.data->>'weekDate')::date,
  CASE WHEN n.data->>'source' = 'process_weekly_results_roster' THEN 'roster' ELSE 'results' END,
  n.user_id,
  min(n.created_at)
FROM public.notifications AS n
JOIN public.users AS u ON u.id = n.user_id
WHERE n.data->>'source' IN ('process_weekly_results', 'process_weekly_results_roster')
  AND n.data->>'weekDate' ~ '^\d{4}-\d{2}-\d{2}$'
GROUP BY 1, 2, 3
ON CONFLICT DO NOTHING;
