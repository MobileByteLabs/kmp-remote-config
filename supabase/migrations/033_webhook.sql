-- ============================================================
-- 033 — signed webhooks on publish / rollback (rconfig-firebase-parity / 08 T3).
--
-- Firebase fires a Cloud Functions trigger when a template is published; rconfig's equivalent is a
-- plain HTTPS webhook so any backend (Slack bot, CI, cache purge) can react, on the free tier.
--
--   * webhook_create() returns the signing secret ONCE; it lives in Supabase Vault, never a table.
--   * An AFTER INSERT trigger on config_version queues one delivery per matching active webhook.
--     The payload is metadata + changed parameter keys — never a value, so a webhook URL that
--     leaks cannot leak configuration.
--   * webhook_dispatch() runs every minute (pg_cron) and hands due deliveries to pg_net (async).
--     The next run reconciles pg_net's responses: 2xx → sent; anything else → retry after
--     2^attempt minutes; the 6th failure → dead.
--   * Requests carry  X-RC-Signature: t=<unix ts>,v1=<hex hmac_sha256(secret, "<ts>.<body>")>,
--     X-RC-Event and X-RC-Delivery. Receivers verify the HMAC and reject stale timestamps.
-- ============================================================

CREATE EXTENSION IF NOT EXISTS pg_net WITH SCHEMA extensions;
CREATE EXTENSION IF NOT EXISTS pg_cron;

CREATE TABLE IF NOT EXISTS public.webhook (
    id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    app_id      uuid NOT NULL REFERENCES public.app(id) ON DELETE CASCADE,
    url         text NOT NULL CONSTRAINT webhook_url_https CHECK (url ~ '^https://[^\s]+$' AND length(url) <= 2048),
    events      text[] NOT NULL CONSTRAINT webhook_events_known
                    CHECK (array_length(events, 1) >= 1 AND events <@ ARRAY['publish','rollback']),
    secret_id   uuid NOT NULL,
    active      boolean NOT NULL DEFAULT true,
    created_by  uuid REFERENCES auth.users(id) ON DELETE SET NULL,
    created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS webhook_app ON public.webhook (app_id);

CREATE TABLE IF NOT EXISTS public.webhook_delivery (
    id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    webhook_id       uuid NOT NULL REFERENCES public.webhook(id) ON DELETE CASCADE,
    event            text NOT NULL,
    payload          jsonb NOT NULL,
    attempt          int NOT NULL DEFAULT 0,
    status           text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','sending','sent','dead')),
    net_request_id   bigint,
    response_status  int,
    next_attempt_at  timestamptz NOT NULL DEFAULT now(),
    created_at       timestamptz NOT NULL DEFAULT now(),
    updated_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS webhook_delivery_due ON public.webhook_delivery (status, next_attempt_at);
CREATE INDEX IF NOT EXISTS webhook_delivery_hook ON public.webhook_delivery (webhook_id, created_at DESC);

ALTER TABLE public.webhook ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.webhook_delivery ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS webhook_select ON public.webhook;
CREATE POLICY webhook_select ON public.webhook FOR SELECT TO authenticated USING (public.is_app_member(app_id));
DROP POLICY IF EXISTS webhook_delivery_select ON public.webhook_delivery;
CREATE POLICY webhook_delivery_select ON public.webhook_delivery FOR SELECT TO authenticated
    USING (EXISTS (SELECT 1 FROM public.webhook w WHERE w.id = webhook_id AND public.is_app_member(w.app_id)));
REVOKE ALL ON public.webhook, public.webhook_delivery FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.webhook, public.webhook_delivery TO authenticated;
GRANT ALL ON public.webhook, public.webhook_delivery TO service_role;

-- ── signing ──────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.webhook_signature(p_secret text, p_ts bigint, p_body text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = public, extensions, pg_temp AS $$
  SELECT encode(hmac(p_ts::text || '.' || p_body, p_secret, 'sha256'), 'hex');
$$;

CREATE OR REPLACE FUNCTION public.webhook_new_secret() RETURNS text
LANGUAGE sql VOLATILE SET search_path = public, extensions, pg_temp AS $$
  SELECT 'whsec_' || encode(gen_random_bytes(32), 'hex');
$$;

-- ── operator routines (dashboard / API) ──────────────────────────────────────
CREATE OR REPLACE FUNCTION public.webhook_create(p_app uuid, p_url text, p_events text[])
RETURNS TABLE (id uuid, secret text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions, pg_temp AS $$
DECLARE v_secret text := public.webhook_new_secret(); v_sid uuid; v_id uuid;
BEGIN
    IF auth.role() IS DISTINCT FROM 'service_role' AND NOT public.has_app_role(p_app, ARRAY['owner','editor']) THEN
        RAISE EXCEPTION 'not authorised to manage webhooks for app %', p_app USING ERRCODE = '42501';
    END IF;
    v_sid := vault.create_secret(v_secret, 'rconfig-webhook-' || gen_random_uuid()::text, 'rconfig webhook signing secret');
    INSERT INTO public.webhook (app_id, url, events, secret_id, created_by)
    VALUES (p_app, trim(p_url), p_events, v_sid, auth.uid()) RETURNING webhook.id INTO v_id;
    RETURN QUERY SELECT v_id, v_secret;
END $$;

CREATE OR REPLACE FUNCTION public.webhook_rotate_secret(p_webhook uuid) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions, pg_temp AS $$
DECLARE w public.webhook%ROWTYPE; v_secret text := public.webhook_new_secret();
BEGIN
    SELECT * INTO w FROM public.webhook WHERE id = p_webhook;
    IF NOT FOUND OR (auth.role() IS DISTINCT FROM 'service_role' AND NOT public.has_app_role(w.app_id, ARRAY['owner','editor'])) THEN
        RAISE EXCEPTION 'not authorised to manage webhook %', p_webhook USING ERRCODE = '42501';
    END IF;
    PERFORM vault.update_secret(w.secret_id, v_secret);
    RETURN v_secret;
END $$;

CREATE OR REPLACE FUNCTION public.webhook_delete(p_webhook uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions, pg_temp AS $$
DECLARE w public.webhook%ROWTYPE;
BEGIN
    SELECT * INTO w FROM public.webhook WHERE id = p_webhook;
    IF NOT FOUND OR (auth.role() IS DISTINCT FROM 'service_role' AND NOT public.has_app_role(w.app_id, ARRAY['owner','editor'])) THEN
        RAISE EXCEPTION 'not authorised to manage webhook %', p_webhook USING ERRCODE = '42501';
    END IF;
    DELETE FROM vault.secrets WHERE id = w.secret_id;
    DELETE FROM public.webhook WHERE id = p_webhook;
END $$;

-- Queues a `test` delivery so an operator can check their receiver without publishing.
CREATE OR REPLACE FUNCTION public.webhook_send_test(p_webhook uuid) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions, pg_temp AS $$
DECLARE w public.webhook%ROWTYPE; v_id uuid;
BEGIN
    SELECT * INTO w FROM public.webhook WHERE id = p_webhook;
    IF NOT FOUND OR (auth.role() IS DISTINCT FROM 'service_role' AND NOT public.has_app_role(w.app_id, ARRAY['owner','editor'])) THEN
        RAISE EXCEPTION 'not authorised to manage webhook %', p_webhook USING ERRCODE = '42501';
    END IF;
    INSERT INTO public.webhook_delivery (webhook_id, event, payload)
    VALUES (w.id, 'test', jsonb_build_object('event', 'test', 'app_id', w.app_id, 'webhook_id', w.id, 'at', now()))
    RETURNING id INTO v_id;
    RETURN v_id;
END $$;

-- ── enqueue on publish / rollback ────────────────────────────────────────────
-- Changed parameter keys between this version and the previous one: added, removed, or with a
-- different served definition. Names only — the payload never carries a value.
CREATE OR REPLACE FUNCTION public.webhook_enqueue_version() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions, pg_temp AS $$
DECLARE v_event text := CASE WHEN NEW.rolled_back_from IS NOT NULL THEN 'rollback' ELSE 'publish' END;
        v_prev jsonb; v_changed jsonb;
BEGIN
    SELECT parameters INTO v_prev FROM public.config_version
     WHERE app_id = NEW.app_id AND version < NEW.version ORDER BY version DESC LIMIT 1;
    SELECT COALESCE(jsonb_agg(k ORDER BY k), '[]'::jsonb) INTO v_changed
      FROM (SELECT COALESCE(a.k, b.k) AS k
              FROM (SELECT p->>'key' k, p - 'description' - 'group' d FROM jsonb_array_elements(NEW.parameters) p) a
              FULL JOIN (SELECT p->>'key' k, p - 'description' - 'group' d FROM jsonb_array_elements(COALESCE(v_prev, '[]')) p) b
                ON a.k = b.k
             WHERE a.d IS DISTINCT FROM b.d) x;

    INSERT INTO public.webhook_delivery (webhook_id, event, payload)
    SELECT w.id, v_event, jsonb_build_object(
             'event', v_event, 'app_id', NEW.app_id, 'version', NEW.version,
             'rolled_back_from', NEW.rolled_back_from, 'description', NEW.description,
             'changed_keys', v_changed, 'configs', jsonb_array_length(NEW.content),
             'actor', NEW.published_by, 'at', NEW.published_at)
      FROM public.webhook w
     WHERE w.app_id = NEW.app_id AND w.active AND v_event = ANY (w.events);
    RETURN NULL;
END $$;

DROP TRIGGER IF EXISTS trg_webhook_enqueue ON public.config_version;
CREATE TRIGGER trg_webhook_enqueue AFTER INSERT ON public.config_version
    FOR EACH ROW EXECUTE FUNCTION public.webhook_enqueue_version();

-- ── delivery ─────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.webhook_record_result(p_delivery uuid, p_status int) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions, pg_temp AS $$
DECLARE d public.webhook_delivery%ROWTYPE;
BEGIN
    SELECT * INTO d FROM public.webhook_delivery WHERE id = p_delivery FOR UPDATE;
    IF NOT FOUND THEN RETURN; END IF;
    IF p_status BETWEEN 200 AND 299 THEN
        UPDATE public.webhook_delivery SET status = 'sent', response_status = p_status, updated_at = now() WHERE id = d.id;
    ELSIF d.attempt >= 6 THEN
        UPDATE public.webhook_delivery SET status = 'dead', response_status = p_status, updated_at = now() WHERE id = d.id;
    ELSE
        UPDATE public.webhook_delivery
           SET status = 'pending', response_status = p_status, updated_at = now(),
               next_attempt_at = now() + make_interval(mins => (2 ^ d.attempt)::int)
         WHERE id = d.id;
    END IF;
END $$;

CREATE OR REPLACE FUNCTION public.webhook_dispatch() RETURNS int
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions, pg_temp AS $$
DECLARE d record; v_ts bigint; v_body text; v_secret text; v_req bigint; n int := 0; r record;
BEGIN
    -- 1. Reconcile what pg_net finished since the last run. A request with no response row yet
    --    is still in flight; one older than 10 minutes with none is treated as a failure.
    FOR r IN
        SELECT wd.id, resp.status_code, resp.timed_out, wd.updated_at
          FROM public.webhook_delivery wd
          LEFT JOIN net._http_response resp ON resp.id = wd.net_request_id
         WHERE wd.status = 'sending'
    LOOP
        IF r.status_code IS NOT NULL THEN
            PERFORM public.webhook_record_result(r.id, r.status_code);
        ELSIF r.timed_out OR r.updated_at < now() - interval '10 minutes' THEN
            PERFORM public.webhook_record_result(r.id, 0);
        END IF;
    END LOOP;

    -- 2. Send what is due, oldest first, bounded so one backlog cannot monopolise a tick.
    FOR d IN
        SELECT wd.*, w.url, w.secret_id
          FROM public.webhook_delivery wd JOIN public.webhook w ON w.id = wd.webhook_id
         WHERE wd.status = 'pending' AND wd.next_attempt_at <= now() AND w.active
         ORDER BY wd.next_attempt_at
         LIMIT 50
         FOR UPDATE OF wd SKIP LOCKED
    LOOP
        SELECT decrypted_secret INTO v_secret FROM vault.decrypted_secrets WHERE id = d.secret_id;
        v_ts := extract(epoch FROM now())::bigint;
        -- Signed over the exact text pg_net sends: it serialises the jsonb body with the same
        -- output function as ::text.
        v_body := d.payload::text;
        v_req := net.http_post(
            url := d.url,
            body := d.payload,
            headers := jsonb_build_object(
                'Content-Type', 'application/json',
                'User-Agent', 'rconfig-webhooks/1',
                'X-RC-Event', d.event,
                'X-RC-Delivery', d.id::text,
                'X-RC-Signature', 't=' || v_ts || ',v1=' || public.webhook_signature(v_secret, v_ts, v_body)),
            timeout_milliseconds := 10000);
        UPDATE public.webhook_delivery
           SET status = 'sending', attempt = attempt + 1, net_request_id = v_req, updated_at = now()
         WHERE id = d.id;
        n := n + 1;
    END LOOP;
    RETURN n;
END $$;

-- ── grants (007/025: every routine carries its own pair) ─────────────────────
REVOKE EXECUTE ON FUNCTION public.webhook_signature(text, bigint, text)   FROM PUBLIC, anon, authenticated;
GRANT  EXECUTE ON FUNCTION public.webhook_signature(text, bigint, text)   TO service_role;
REVOKE EXECUTE ON FUNCTION public.webhook_new_secret()                    FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.webhook_enqueue_version()               FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.webhook_record_result(uuid, int)        FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.webhook_dispatch()                      FROM PUBLIC, anon, authenticated;
GRANT  EXECUTE ON FUNCTION public.webhook_dispatch()                      TO service_role;
REVOKE EXECUTE ON FUNCTION public.webhook_create(uuid, text, text[])      FROM PUBLIC, anon;
GRANT  EXECUTE ON FUNCTION public.webhook_create(uuid, text, text[])      TO authenticated, service_role;
REVOKE EXECUTE ON FUNCTION public.webhook_rotate_secret(uuid)             FROM PUBLIC, anon;
GRANT  EXECUTE ON FUNCTION public.webhook_rotate_secret(uuid)             TO authenticated, service_role;
REVOKE EXECUTE ON FUNCTION public.webhook_delete(uuid)                    FROM PUBLIC, anon;
GRANT  EXECUTE ON FUNCTION public.webhook_delete(uuid)                    TO authenticated, service_role;
REVOKE EXECUTE ON FUNCTION public.webhook_send_test(uuid)                 FROM PUBLIC, anon;
GRANT  EXECUTE ON FUNCTION public.webhook_send_test(uuid)                 TO authenticated, service_role;

-- Every minute. Idempotent: re-running the migration replaces the job rather than adding one.
SELECT cron.unschedule(jobid) FROM cron.job WHERE jobname = 'rconfig-webhook-dispatch';
SELECT cron.schedule('rconfig-webhook-dispatch', '* * * * *', 'SELECT public.webhook_dispatch()');
