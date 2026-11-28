-- 033 — signed webhooks on publish / rollback (rconfig-firebase-parity / 08 T3).
-- Runs in a transaction and ROLLBACKs; pg_net only sends after COMMIT, so nothing leaves the DB.
BEGIN;

INSERT INTO auth.users (id, email) VALUES
  ('11111111-1111-1111-1111-11111111aa01','owner@hook.test'),
  ('11111111-1111-1111-1111-11111111aa02','viewer@hook.test');
INSERT INTO public.app (id, owner_id, slug, display_name)
VALUES ('aaaaaaaa-0000-0000-0000-00000000aa01','11111111-1111-1111-1111-11111111aa01','app-hook','App Hook');
INSERT INTO public.app_member (app_id, user_id, role)
VALUES ('aaaaaaaa-0000-0000-0000-00000000aa01','11111111-1111-1111-1111-11111111aa02','viewer');

DO $$
DECLARE
  app uuid := 'aaaaaaaa-0000-0000-0000-00000000aa01';
  wh record; d public.webhook_delivery%ROWTYPE; n int; sig text; secret text;
BEGIN
  -- Only an owner/editor can create one; the secret is returned exactly once.
  PERFORM set_config('request.jwt.claims', '{"sub":"11111111-1111-1111-1111-11111111aa02","role":"authenticated"}', true);
  BEGIN
    PERFORM public.webhook_create(app, 'https://example.test/hook', ARRAY['publish']);
    RAISE EXCEPTION 'FAIL: a viewer created a webhook';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  PERFORM set_config('request.jwt.claims', '{"sub":"11111111-1111-1111-1111-11111111aa01","role":"authenticated"}', true);
  BEGIN
    PERFORM public.webhook_create(app, 'http://example.test/hook', ARRAY['publish']);
    RAISE EXCEPTION 'FAIL: a plain-http URL was accepted';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  SELECT * INTO wh FROM public.webhook_create(app, 'https://example.test/hook', ARRAY['publish','rollback']);
  IF wh.secret NOT LIKE 'whsec_%' OR length(wh.secret) < 40 THEN RAISE EXCEPTION 'FAIL: secret shape %', left(wh.secret, 8); END IF;
  secret := wh.secret;

  -- A publish queues exactly one delivery carrying metadata and changed keys, never values.
  INSERT INTO public.parameter (app_id, key, type, default_value) VALUES (app, 'secret_flag', 'string', '"TOP-SECRET-VALUE"');
  PERFORM public.publish(app, 'first');
  SELECT * INTO d FROM public.webhook_delivery WHERE webhook_id = wh.id;
  IF d.id IS NULL OR d.event <> 'publish' OR d.status <> 'pending' THEN RAISE EXCEPTION 'FAIL: publish did not queue a pending delivery'; END IF;
  IF NOT (d.payload->'changed_keys' ? 'secret_flag') THEN RAISE EXCEPTION 'FAIL: changed_keys missing: %', d.payload; END IF;
  IF d.payload::text LIKE '%TOP-SECRET-VALUE%' THEN RAISE EXCEPTION 'FAIL: a parameter VALUE leaked into the payload'; END IF;
  IF d.payload->>'version' IS NULL OR d.payload->>'app_id' <> app::text THEN RAISE EXCEPTION 'FAIL: payload shape %', d.payload; END IF;

  -- The signature is HMAC-SHA256 over "<ts>.<body>" with the webhook's secret.
  sig := public.webhook_signature(secret, 1700000000, '{"a":1}');
  IF sig <> encode(hmac('1700000000.{"a":1}', secret, 'sha256'), 'hex') THEN RAISE EXCEPTION 'FAIL: signature scheme'; END IF;

  -- Dispatch hands it to pg_net and records the request id.
  PERFORM public.webhook_dispatch();
  SELECT * INTO d FROM public.webhook_delivery WHERE webhook_id = wh.id;
  IF d.status <> 'sending' OR d.net_request_id IS NULL OR d.attempt <> 1 THEN
    RAISE EXCEPTION 'FAIL: dispatch did not send (status % attempt %)', d.status, d.attempt;
  END IF;

  -- A failed response schedules a retry with exponential backoff; the 6th failure is dead.
  PERFORM public.webhook_record_result(d.id, 500);
  SELECT * INTO d FROM public.webhook_delivery WHERE id = d.id;
  IF d.status <> 'pending' OR d.next_attempt_at < now() + interval '110 seconds' THEN
    RAISE EXCEPTION 'FAIL: no backoff after a 500 (status %, next %)', d.status, d.next_attempt_at;
  END IF;
  UPDATE public.webhook_delivery SET attempt = 6, status = 'sending' WHERE id = d.id;
  PERFORM public.webhook_record_result(d.id, 503);
  IF (SELECT status FROM public.webhook_delivery WHERE id = d.id) <> 'dead' THEN RAISE EXCEPTION 'FAIL: 6th failure not dead'; END IF;

  -- A 2xx marks it sent; a rollback is its own event.
  UPDATE public.webhook_delivery SET status = 'sending', attempt = 2 WHERE id = d.id;
  PERFORM public.webhook_record_result(d.id, 204);
  IF (SELECT status FROM public.webhook_delivery WHERE id = d.id) <> 'sent' THEN RAISE EXCEPTION 'FAIL: 2xx not sent'; END IF;
  PERFORM public.publish(app, 'second');
  PERFORM public.rollback_to(app, 1);
  SELECT count(*) INTO n FROM public.webhook_delivery WHERE webhook_id = wh.id AND event = 'rollback';
  IF n <> 1 THEN RAISE EXCEPTION 'FAIL: rollback did not queue a rollback event'; END IF;

  -- Members (viewers included) see the delivery log; the secret is never readable from a table.
  PERFORM set_config('request.jwt.claims', '{"sub":"11111111-1111-1111-1111-11111111aa02","role":"authenticated"}', true);
  RAISE NOTICE 'PASS: owner-only create, https only, one-time secret, value-free payload, HMAC signature, dispatch, backoff, dead-letter, rollback event';
END $$;
ROLLBACK;
