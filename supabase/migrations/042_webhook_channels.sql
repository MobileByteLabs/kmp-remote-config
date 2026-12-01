-- ============================================================
-- 042 — chat destinations for webhooks (rconfig-firebase-parity / 12 T5).
--
-- A webhook is now a `kind`: the signed JSON POST it always was (`generic`), or a chat channel —
-- Slack, Discord, Microsoft Teams, Google Chat (incoming-webhook URLs), Telegram (bot token +
-- chat id) or WhatsApp Cloud API (access token + phone-number id + recipient). Chat kinds get a
-- readable message instead of the raw payload. Bot/access tokens live in Vault next to the signing
-- secret and are never readable after save, same as the secret.
-- ============================================================

ALTER TABLE public.webhook ADD COLUMN IF NOT EXISTS kind text NOT NULL DEFAULT 'generic';
ALTER TABLE public.webhook DROP CONSTRAINT IF EXISTS webhook_kind_known;
ALTER TABLE public.webhook ADD CONSTRAINT webhook_kind_known
    CHECK (kind IN ('generic','slack','discord','teams','google_chat','telegram','whatsapp'));
-- Telegram: chat id. WhatsApp: "<phone_number_id>:<recipient E.164 digits>".
ALTER TABLE public.webhook ADD COLUMN IF NOT EXISTS target text;
ALTER TABLE public.webhook ADD COLUMN IF NOT EXISTS token_id uuid;
ALTER TABLE public.webhook ADD COLUMN IF NOT EXISTS label text;

-- The text every chat kind posts. Names, versions and counts only — never a value.
CREATE OR REPLACE FUNCTION public.webhook_message(p_payload jsonb, p_app_name text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = public, pg_temp AS $$
    SELECT CASE p_payload->>'event'
        WHEN 'test' THEN '✅ rconfig · ' || p_app_name || ' — test message. This channel will be told when a config version is published or rolled back.'
        ELSE
            (CASE p_payload->>'event' WHEN 'rollback' THEN '↩️ ' ELSE '🚀 ' END) || 'rconfig · ' || p_app_name
            || ' (' || COALESCE(p_payload->>'environment', 'prod') || ') — v' || COALESCE(p_payload->>'version', '?')
            || CASE p_payload->>'event' WHEN 'rollback' THEN ' rolled back to v' || COALESCE(p_payload->>'rolled_back_from', '?') ELSE ' published' END
            || COALESCE(': ' || NULLIF(p_payload->>'description', ''), '')
            || CASE WHEN jsonb_array_length(COALESCE(p_payload->'changed_keys', '[]')) > 0
                    THEN E'\nChanged: ' || (SELECT string_agg(k, ', ') FROM jsonb_array_elements_text(p_payload->'changed_keys') k)
                    ELSE '' END
            || COALESCE(E'\nConfigs live: ' || (p_payload->>'configs'), '')
    END
$$;

-- URL, body and headers for one delivery of one webhook.
CREATE OR REPLACE FUNCTION public.webhook_request(p_kind text, p_url text, p_target text, p_token text,
                                                  p_payload jsonb, p_app_name text, p_secret text, p_event text,
                                                  p_delivery uuid)
RETURNS TABLE (url text, body jsonb, headers jsonb)
LANGUAGE plpgsql SET search_path = public, extensions, pg_temp AS $$
DECLARE msg text := public.webhook_message(p_payload, p_app_name); ts bigint := extract(epoch FROM now())::bigint;
        ct jsonb := jsonb_build_object('Content-Type', 'application/json', 'User-Agent', 'rconfig-webhooks/1');
BEGIN
    CASE p_kind
    WHEN 'slack', 'google_chat' THEN RETURN QUERY SELECT p_url, jsonb_build_object('text', msg), ct;
    WHEN 'discord' THEN RETURN QUERY SELECT p_url, jsonb_build_object('content', msg), ct;
    WHEN 'teams' THEN
        -- Teams "Workflows" webhooks take an Adaptive Card message.
        RETURN QUERY SELECT p_url, jsonb_build_object('type', 'message', 'attachments', jsonb_build_array(jsonb_build_object(
            'contentType', 'application/vnd.microsoft.card.adaptive',
            'content', jsonb_build_object('type', 'AdaptiveCard', 'version', '1.4', '$schema', 'http://adaptivecards.io/schemas/adaptive-card.json',
                'body', jsonb_build_array(jsonb_build_object('type', 'TextBlock', 'text', msg, 'wrap', true)))))), ct;
    WHEN 'telegram' THEN
        RETURN QUERY SELECT 'https://api.telegram.org/bot' || p_token || '/sendMessage',
                            jsonb_build_object('chat_id', p_target, 'text', msg, 'disable_web_page_preview', true), ct;
    WHEN 'whatsapp' THEN
        RETURN QUERY SELECT 'https://graph.facebook.com/v21.0/' || split_part(p_target, ':', 1) || '/messages',
                            jsonb_build_object('messaging_product', 'whatsapp', 'to', split_part(p_target, ':', 2), 'type', 'text',
                                               'text', jsonb_build_object('body', msg)),
                            ct || jsonb_build_object('Authorization', 'Bearer ' || p_token);
    ELSE
        RETURN QUERY SELECT p_url, p_payload, ct || jsonb_build_object(
            'X-RC-Event', p_event, 'X-RC-Delivery', p_delivery::text,
            'X-RC-Signature', 't=' || ts || ',v1=' || public.webhook_signature(p_secret, ts, p_payload::text));
    END CASE;
END $$;

-- Creates a webhook of any kind. Returns the signing secret for `generic` (the only time it is
-- readable); chat kinds return null — their token was supplied by the operator and is not echoed.
CREATE OR REPLACE FUNCTION public.webhook_create_channel(p_app uuid, p_kind text, p_url text, p_events text[],
                                                         p_token text DEFAULT NULL, p_target text DEFAULT NULL,
                                                         p_label text DEFAULT NULL, p_environment text DEFAULT 'prod')
RETURNS TABLE (id uuid, secret text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions, pg_temp AS $$
DECLARE v_secret text := public.webhook_new_secret(); v_sid uuid; v_tid uuid; v_id uuid; v_url text := trim(COALESCE(p_url, ''));
BEGIN
    IF auth.role() IS DISTINCT FROM 'service_role' AND NOT public.has_app_role(p_app, ARRAY['owner','editor']) THEN
        RAISE EXCEPTION 'not authorised to manage webhooks for app %', p_app USING ERRCODE = '42501';
    END IF;
    IF p_kind IN ('telegram','whatsapp') THEN
        IF COALESCE(trim(p_token), '') = '' OR COALESCE(trim(p_target), '') = '' THEN
            RAISE EXCEPTION '% needs a token and a target', p_kind USING ERRCODE = 'check_violation';
        END IF;
        IF p_kind = 'whatsapp' AND p_target !~ '^[0-9]+:[0-9]{6,15}$' THEN
            RAISE EXCEPTION 'WhatsApp target must be "<phone number id>:<recipient digits>"' USING ERRCODE = 'check_violation';
        END IF;
        v_url := CASE p_kind WHEN 'telegram' THEN 'https://api.telegram.org' ELSE 'https://graph.facebook.com' END;
        v_tid := vault.create_secret(trim(p_token), 'rconfig-webhook-token-' || gen_random_uuid()::text, 'rconfig ' || p_kind || ' token');
    ELSIF p_kind = 'slack' AND v_url !~ '^https://hooks\.slack\.com/' THEN
        RAISE EXCEPTION 'a Slack webhook URL starts with https://hooks.slack.com/' USING ERRCODE = 'check_violation';
    ELSIF p_kind = 'discord' AND v_url !~ '^https://(discord|discordapp)\.com/api/webhooks/' THEN
        RAISE EXCEPTION 'a Discord webhook URL starts with https://discord.com/api/webhooks/' USING ERRCODE = 'check_violation';
    ELSIF p_kind = 'google_chat' AND v_url !~ '^https://chat\.googleapis\.com/' THEN
        RAISE EXCEPTION 'a Google Chat webhook URL starts with https://chat.googleapis.com/' USING ERRCODE = 'check_violation';
    END IF;
    v_sid := vault.create_secret(v_secret, 'rconfig-webhook-' || gen_random_uuid()::text, 'rconfig webhook signing secret');
    INSERT INTO public.webhook (app_id, url, events, secret_id, created_by, kind, target, token_id, label, environment)
    VALUES (p_app, v_url, p_events, v_sid, auth.uid(), p_kind, NULLIF(trim(p_target), ''), v_tid, NULLIF(trim(p_label), ''), p_environment)
    RETURNING webhook.id INTO v_id;
    RETURN QUERY SELECT v_id, CASE WHEN p_kind = 'generic' THEN v_secret END;
END $$;

-- The token must go with the webhook.
CREATE OR REPLACE FUNCTION public.webhook_delete(p_webhook uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions, pg_temp AS $$
DECLARE w public.webhook%ROWTYPE;
BEGIN
    SELECT * INTO w FROM public.webhook WHERE id = p_webhook;
    IF NOT FOUND OR (auth.role() IS DISTINCT FROM 'service_role' AND NOT public.has_app_role(w.app_id, ARRAY['owner','editor'])) THEN
        RAISE EXCEPTION 'not authorised to manage webhook %', p_webhook USING ERRCODE = '42501';
    END IF;
    DELETE FROM vault.secrets WHERE id IN (w.secret_id, w.token_id);
    DELETE FROM public.webhook WHERE id = p_webhook;
END $$;

CREATE OR REPLACE FUNCTION public.webhook_dispatch() RETURNS int
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions, pg_temp AS $$
DECLARE d record; v_secret text; v_token text; v_req bigint; n int := 0; r record; q record;
BEGIN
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

    FOR d IN
        SELECT wd.*, w.url, w.secret_id, w.token_id, w.kind, w.target, a.display_name AS app_name
          FROM public.webhook_delivery wd
          JOIN public.webhook w ON w.id = wd.webhook_id
          JOIN public.app a ON a.id = w.app_id
         WHERE wd.status = 'pending' AND wd.next_attempt_at <= now() AND w.active
         ORDER BY wd.next_attempt_at
         LIMIT 50
         FOR UPDATE OF wd SKIP LOCKED
    LOOP
        SELECT decrypted_secret INTO v_secret FROM vault.decrypted_secrets WHERE id = d.secret_id;
        v_token := NULL;
        IF d.token_id IS NOT NULL THEN
            SELECT decrypted_secret INTO v_token FROM vault.decrypted_secrets WHERE id = d.token_id;
        END IF;
        SELECT * INTO q FROM public.webhook_request(d.kind, d.url, d.target, v_token, d.payload, d.app_name, v_secret, d.event, d.id);
        v_req := net.http_post(url := q.url, body := q.body, headers := q.headers, timeout_milliseconds := 10000);
        UPDATE public.webhook_delivery
           SET status = 'sending', attempt = attempt + 1, net_request_id = v_req, updated_at = now()
         WHERE id = d.id;
        n := n + 1;
    END LOOP;
    RETURN n;
END $$;

REVOKE EXECUTE ON FUNCTION public.webhook_message(jsonb, text) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.webhook_request(text, text, text, text, jsonb, text, text, text, uuid) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.webhook_dispatch() FROM PUBLIC, anon, authenticated;
GRANT  EXECUTE ON FUNCTION public.webhook_dispatch() TO service_role;
REVOKE EXECUTE ON FUNCTION public.webhook_delete(uuid) FROM PUBLIC, anon;
GRANT  EXECUTE ON FUNCTION public.webhook_delete(uuid) TO authenticated, service_role;
REVOKE EXECUTE ON FUNCTION public.webhook_create_channel(uuid, text, text, text[], text, text, text, text) FROM PUBLIC, anon;
GRANT  EXECUTE ON FUNCTION public.webhook_create_channel(uuid, text, text, text[], text, text, text, text) TO authenticated, service_role;
NOTIFY pgrst, 'reload schema';
