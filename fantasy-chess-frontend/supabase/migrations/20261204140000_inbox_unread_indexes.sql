-- Speed inbox badge queries: unread rows per user, newest first.

CREATE INDEX IF NOT EXISTS notifications_user_unread_idx
  ON public.notifications (user_id, created_at DESC)
  WHERE is_read = false;

CREATE INDEX IF NOT EXISTS trade_notifications_user_unseen_idx
  ON public.trade_notifications (user_id, created_at DESC)
  WHERE seen IS NOT TRUE;
