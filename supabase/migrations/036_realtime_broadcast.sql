-- ============================================================
-- 036 — real-time config updates (rconfig-firebase-parity / 04).
--
-- Every publish and rollback broadcasts ONE message on the app's Realtime topic
-- `rc:<realtime_topic>:<environment>`: `{version, changed_keys}` — never a value. Devices listening
-- refetch through /v1-configs, which keeps keys, attestation, targeting and rate limits in force;
-- the socket only says "something changed". One publish = one message whatever the fleet size,
-- which is what keeps this inside the free tier (2 M messages / month, 200 connections).
--
-- Sent through Realtime's REST broadcast endpoint via pg_net, NOT `realtime.send`: on this project
-- the Realtime server has never created a `realtime.messages` partition, so `realtime.send` drops
-- every row with only a WARNING (found against prod 2026-11-28). pg_net also sends only after
-- COMMIT, so a rolled-back publish never announces itself. URL + apikey come from Supabase Vault
-- (`rconfig-realtime-url`, `rconfig-realtime-apikey`); without them the trigger is silent.
--
-- The channel is public (Supabase anon key + topic). The topic is a 128-bit random token per app,
-- served only to holders of a valid publishable key, and the payload carries nothing a device
-- could not learn by fetching. Realtime is best-effort: the SDK keeps polling when the socket is
-- refused or dropped.
-- ============================================================

ALTER TABLE public.app ADD COLUMN IF NOT EXISTS realtime_topic text NOT NULL
    DEFAULT encode(extensions.gen_random_bytes(16), 'hex');
ALTER TABLE public.app_settings ADD COLUMN IF NOT EXISTS realtime_enabled boolean NOT NULL DEFAULT true;

-- What a version changed against the previous one in its environment: parameter keys and config ids,
-- sorted. Shared by the webhook payload (033) and the broadcast.
CREATE OR REPLACE FUNCTION public.version_changed_keys(p_new public.config_version) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  WITH prev AS (
    SELECT parameters, content FROM public.config_version
     WHERE app_id = p_new.app_id AND environment = p_new.environment AND version < p_new.version
     ORDER BY version DESC LIMIT 1
  ), a AS (
    SELECT p->>'key' k, p - 'description' - 'group' d FROM jsonb_array_elements(p_new.parameters) p
    UNION ALL
    SELECT c->>'id', c FROM jsonb_array_elements(p_new.content) c
  ), b AS (
    SELECT p->>'key' k, p - 'description' - 'group' d FROM prev, jsonb_array_elements(COALESCE(prev.parameters, '[]')) p
    UNION ALL
    SELECT c->>'id', c FROM prev, jsonb_array_elements(COALESCE(prev.content, '[]')) c
  )
  SELECT COALESCE(jsonb_agg(k ORDER BY k), '[]'::jsonb)
    FROM (SELECT COALESCE(a.k, b.k) k FROM a FULL JOIN b ON a.k = b.k WHERE a.d IS DISTINCT FROM b.d) x
$$;

CREATE OR REPLACE FUNCTION public.webhook_enqueue_version() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions, pg_temp AS $$
DECLARE v_event text := CASE WHEN NEW.rolled_back_from IS NOT NULL THEN 'rollback' ELSE 'publish' END;
BEGIN
    INSERT INTO public.webhook_delivery (webhook_id, event, payload)
    SELECT w.id, v_event, jsonb_build_object(
             'event', v_event, 'app_id', NEW.app_id, 'environment', NEW.environment, 'version', NEW.version,
             'rolled_back_from', NEW.rolled_back_from, 'description', NEW.description,
             'changed_keys', public.version_changed_keys(NEW), 'configs', jsonb_array_length(NEW.content),
             'actor', NEW.published_by, 'at', NEW.published_at)
      FROM public.webhook w
     WHERE w.app_id = NEW.app_id AND w.environment = NEW.environment AND w.active AND v_event = ANY (w.events);
    RETURN NULL;
END $$;

CREATE OR REPLACE FUNCTION public.config_version_broadcast() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions, pg_temp AS $$
DECLARE v_topic text; v_url text; v_key text;
BEGIN
    -- Kill switch or realtime off → stay silent; devices keep their polling interval. No settings
    -- row means defaults (both on), the same reading v1-configs gives a device.
    IF NOT COALESCE((SELECT s.enabled AND s.realtime_enabled FROM public.app_settings s
                      WHERE s.app_id = NEW.app_id AND s.environment = NEW.environment), true) THEN
        RETURN NULL;
    END IF;
    SELECT decrypted_secret INTO v_url FROM vault.decrypted_secrets WHERE name = 'rconfig-realtime-url';
    SELECT decrypted_secret INTO v_key FROM vault.decrypted_secrets WHERE name = 'rconfig-realtime-apikey';
    IF v_url IS NULL OR v_key IS NULL THEN RETURN NULL; END IF;
    SELECT realtime_topic INTO v_topic FROM public.app WHERE id = NEW.app_id;
    PERFORM net.http_post(
        url := v_url || '/realtime/v1/api/broadcast',
        body := jsonb_build_object('messages', jsonb_build_array(jsonb_build_object(
            'topic', 'rc:' || v_topic || ':' || NEW.environment,
            'event', 'update',
            'private', false,
            'payload', jsonb_build_object('version', NEW.version, 'changed_keys', public.version_changed_keys(NEW))))),
        headers := jsonb_build_object('Content-Type', 'application/json', 'apikey', v_key));
    RETURN NULL;
END $$;

DROP TRIGGER IF EXISTS trg_config_version_broadcast ON public.config_version;
CREATE TRIGGER trg_config_version_broadcast AFTER INSERT ON public.config_version
    FOR EACH ROW EXECUTE FUNCTION public.config_version_broadcast();

REVOKE EXECUTE ON FUNCTION public.version_changed_keys(public.config_version) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.config_version_broadcast()                   FROM PUBLIC, anon, authenticated;

NOTIFY pgrst, 'reload schema';
