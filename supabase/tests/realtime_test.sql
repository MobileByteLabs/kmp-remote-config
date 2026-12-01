-- 036 — a publish or rollback broadcasts {version, changed_keys} on the app's realtime topic
-- (rconfig-firebase-parity / 04). Runs in a transaction and ROLLBACKs; pg_net only sends after
-- COMMIT, so the queued requests are inspected and nothing leaves the database.
BEGIN;

-- The broadcast is configured by two Vault secrets; the test supplies them when the project has not.
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM vault.secrets WHERE name = 'rconfig-realtime-url') THEN
    PERFORM vault.create_secret('https://example.test', 'rconfig-realtime-url');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM vault.secrets WHERE name = 'rconfig-realtime-apikey') THEN
    PERFORM vault.create_secret('test-apikey', 'rconfig-realtime-apikey');
  END IF;
END $$;

-- What was broadcast, newest first: one row per queued pg_net request to the broadcast endpoint.
CREATE TEMP VIEW broadcasts AS
  SELECT q.id, m->>'topic' AS topic, m->>'event' AS event, (m->>'private')::boolean AS private, m->'payload' AS payload
    FROM net.http_request_queue q, jsonb_array_elements(convert_from(q.body, 'utf8')::jsonb->'messages') m
   WHERE q.url LIKE '%/realtime/v1/api/broadcast';

INSERT INTO auth.users (id, email) VALUES ('11111111-1111-1111-1111-11111111dd01','owner@rt.test');
INSERT INTO public.app (id, owner_id, slug, display_name)
VALUES ('aaaaaaaa-0000-0000-0000-00000000dd01','11111111-1111-1111-1111-11111111dd01','app-rt','App RT');

DO $$
DECLARE
  a_id uuid := 'aaaaaaaa-0000-0000-0000-00000000dd01';
  tp text; m record; n int; v1 int; cfg uuid;
BEGIN
  PERFORM set_config('request.jwt.claims', '{"sub":"11111111-1111-1111-1111-11111111dd01","role":"authenticated"}', true);
  SELECT realtime_topic INTO tp FROM public.app WHERE id = a_id;
  IF tp IS NULL OR length(tp) < 32 THEN RAISE EXCEPTION 'FAIL: topic is not an unguessable random token: %', tp; END IF;

  INSERT INTO public.parameter (app_id, key, type, default_value) VALUES (a_id, 'theme', 'string', '"dark"');
  INSERT INTO public.parameter (app_id, key, type, default_value) VALUES (a_id, 'limit', 'number', '5');
  v1 := public.publish(a_id, 'first');

  SELECT * INTO m FROM broadcasts WHERE topic = 'rc:' || tp || ':prod' ORDER BY id DESC LIMIT 1;
  IF m.topic IS NULL THEN RAISE EXCEPTION 'FAIL: publish broadcast nothing'; END IF;
  IF m.event <> 'update' OR m.private THEN RAISE EXCEPTION 'FAIL: event % private %', m.event, m.private; END IF;
  IF (m.payload->>'version')::int <> v1 THEN RAISE EXCEPTION 'FAIL: version %', m.payload; END IF;
  IF m.payload->'changed_keys' <> '["limit","theme"]'::jsonb THEN RAISE EXCEPTION 'FAIL: changed_keys %', m.payload; END IF;
  -- realtime.send stamps its own envelope; what the a_id put in is version + changed_keys only.
  IF (m.payload - 'version' - 'changed_keys' - 'event' - 'type' - 'id') <> '{}'::jsonb THEN RAISE EXCEPTION 'FAIL: extra payload fields %', m.payload; END IF;
  IF m.payload::text LIKE '%dark%' THEN RAISE EXCEPTION 'FAIL: a VALUE leaked into the broadcast'; END IF;

  -- Only what changed is listed; a config change is listed by id.
  UPDATE public.parameter SET default_value = '"light"' WHERE app_id = a_id AND key = 'theme';
  INSERT INTO public.config (app_id, template_id, payload, display, is_enabled)
  VALUES (a_id, 'announcement', '{"title":"t","body":"b"}', 'dialog', true) RETURNING id INTO cfg;
  PERFORM public.publish(a_id, 'second');
  SELECT * INTO m FROM broadcasts WHERE topic = 'rc:' || tp || ':prod' ORDER BY id DESC LIMIT 1;
  IF m.payload->'changed_keys' <> jsonb_build_array(cfg::text, 'theme') THEN RAISE EXCEPTION 'FAIL: second changed_keys %', m.payload; END IF;

  -- A rollback broadcasts too.
  SELECT count(*) INTO n FROM broadcasts WHERE topic = 'rc:' || tp || ':prod';
  PERFORM public.rollback_to(a_id, v1);
  IF (SELECT count(*) FROM broadcasts WHERE topic = 'rc:' || tp || ':prod') <> n + 1 THEN RAISE EXCEPTION 'FAIL: rollback did not broadcast'; END IF;

  -- Environments get separate topics.
  INSERT INTO public.parameter (app_id, key, type, default_value, environment) VALUES (a_id, 'dev_only', 'string', '"x"', 'dev');
  PERFORM public.publish(a_id, 'dev', 'dev');
  IF NOT EXISTS (SELECT 1 FROM broadcasts WHERE topic = 'rc:' || tp || ':dev') THEN RAISE EXCEPTION 'FAIL: dev publish not on the dev topic'; END IF;

  -- realtime_enabled = false, or the kill switch, means no broadcast.
  UPDATE public.app_settings SET realtime_enabled = false WHERE app_id = a_id AND environment = 'prod';
  SELECT count(*) INTO n FROM broadcasts WHERE topic = 'rc:' || tp || ':prod';
  UPDATE public.parameter SET default_value = '6' WHERE app_id = a_id AND key = 'limit' AND environment = 'prod';
  PERFORM public.publish(a_id, 'quiet');
  IF (SELECT count(*) FROM broadcasts WHERE topic = 'rc:' || tp || ':prod') <> n THEN RAISE EXCEPTION 'FAIL: broadcast with realtime disabled'; END IF;
  UPDATE public.app_settings SET realtime_enabled = true, enabled = false WHERE app_id = a_id AND environment = 'prod';
  UPDATE public.parameter SET default_value = '7' WHERE app_id = a_id AND key = 'limit' AND environment = 'prod';
  PERFORM public.publish(a_id, 'killed');
  IF (SELECT count(*) FROM broadcasts WHERE topic = 'rc:' || tp || ':prod') <> n THEN RAISE EXCEPTION 'FAIL: broadcast with the kill switch on'; END IF;

  RAISE NOTICE 'PASS: publish + rollback broadcast {version, changed_keys} on a random per-app, per-environment topic; no values; silent when realtime is off or the kill switch is on';
END $$;
ROLLBACK;
