-- Inbox rows were never reaching the PWA: pg_net posted to send-inbox-push
-- without the gateway apikey, so every scoring / draft / trade / lineup
-- insert was rejected before the function ran.
--
-- The publishable/anon key is NOT stored in git. Load it once in the
-- dashboard (Vault secret name supabase_anon_key) or:
--   alter database postgres set app.settings.anon_key = '<publishable key>';

CREATE OR REPLACE FUNCTION public.supabase_gateway_key()
RETURNS text
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_key text;
BEGIN
  BEGIN
    SELECT ds.decrypted_secret
    INTO v_key
    FROM vault.decrypted_secrets AS ds
    WHERE ds.name IN ('supabase_anon_key', 'anon_key', 'SB_PUBLISHABLE_KEY')
    ORDER BY CASE ds.name
      WHEN 'supabase_anon_key' THEN 0
      WHEN 'SB_PUBLISHABLE_KEY' THEN 1
      ELSE 2
    END
    LIMIT 1;
  EXCEPTION
    WHEN undefined_table THEN
      v_key := NULL;
    WHEN undefined_object THEN
      v_key := NULL;
    WHEN insufficient_privilege THEN
      v_key := NULL;
  END;

  IF v_key IS NULL OR btrim(v_key) = '' THEN
    v_key := NULLIF(current_setting('app.settings.anon_key', true), '');
  END IF;

  RETURN NULLIF(btrim(COALESCE(v_key, '')), '');
END;
$$;

REVOKE ALL ON FUNCTION public.supabase_gateway_key() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.supabase_gateway_key() TO postgres, service_role;

CREATE OR REPLACE FUNCTION public.dispatch_inbox_push()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, net, extensions
AS $$
DECLARE
  anon_key text := public.supabase_gateway_key();
BEGIN
  IF anon_key IS NULL THEN
    RAISE WARNING 'inbox push skipped: supabase_anon_key is not in Vault';
    RETURN NEW;
  END IF;

  PERFORM net.http_post(
    url := 'https://wdbwzvnkfbyzazodfhsw.supabase.co/functions/v1/send-inbox-push',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || anon_key,
      'apikey', anon_key
    ),
    body := jsonb_build_object('notificationId', NEW.id),
    timeout_milliseconds := 5000
  );
  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'inbox push dispatch failed: %', SQLERRM;
  RETURN NEW;
END;
$$;

-- Strip any leftover hardcoded gateway JWT from live function bodies so the
-- key is not sitting in pg_proc after this migration runs.
-- pg_get_functiondef() errors on aggregates, so only inspect named
-- functions and decompile them inside the loop.
DO $$
DECLARE
  rec record;
  src text;
BEGIN
  FOR rec IN
    SELECT p.oid
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.prokind = 'f'
      AND p.proname IN (
        'dispatch_inbox_push',
        'dispatch_marketplace_turn_emails'
      )
  LOOP
    src := pg_get_functiondef(rec.oid);
    IF src NOT LIKE '%anon_key constant text := ''eyJ%' THEN
      CONTINUE;
    END IF;
    src := regexp_replace(src, '^CREATE FUNCTION', 'CREATE OR REPLACE FUNCTION');
    src := regexp_replace(
      src,
      'anon_key constant text := ''eyJ[^'']+'';',
      'anon_key text := public.supabase_gateway_key();'
    );
    EXECUTE src;
  END LOOP;
END;
$$;
