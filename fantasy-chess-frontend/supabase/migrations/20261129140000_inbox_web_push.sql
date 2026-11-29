-- Home-screen push for the same rows the bell icon shows.
-- A new inbox row claims a one-shot dispatch flag, then asks send-inbox-push
-- to deliver it. The function uses the service key internally; this trigger
-- only posts the notification id.

ALTER TABLE public.notifications
  ADD COLUMN IF NOT EXISTS push_dispatched boolean NOT NULL DEFAULT false;

CREATE INDEX IF NOT EXISTS notifications_push_pending_idx
  ON public.notifications (created_at)
  WHERE push_dispatched = false;

CREATE OR REPLACE FUNCTION public.dispatch_inbox_push()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, net, extensions
AS $$
BEGIN
  PERFORM net.http_post(
    url := 'https://wdbwzvnkfbyzazodfhsw.supabase.co/functions/v1/send-inbox-push',
    headers := jsonb_build_object('Content-Type', 'application/json'),
    body := jsonb_build_object('notificationId', NEW.id),
    timeout_milliseconds := 5000
  );
  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'inbox push dispatch failed: %', SQLERRM;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_dispatch_inbox_push ON public.notifications;

CREATE TRIGGER trg_dispatch_inbox_push
  AFTER INSERT ON public.notifications
  FOR EACH ROW
  EXECUTE PROCEDURE public.dispatch_inbox_push();
