-- 035 — analytics: raw events, dedupe, daily rollups, DAU, retention (rconfig-firebase-parity / 06).
-- Runs in a transaction and ROLLBACKs.
BEGIN;

INSERT INTO auth.users (id, email) VALUES
  ('11111111-1111-1111-1111-11111111cc01','owner@metrics.test'),
  ('11111111-1111-1111-1111-11111111cc02','stranger@metrics.test');
INSERT INTO public.app (id, owner_id, slug, display_name)
VALUES ('aaaaaaaa-0000-0000-0000-00000000cc01','11111111-1111-1111-1111-11111111cc01','app-metrics','App Metrics');

DO $$
DECLARE
  app uuid := 'aaaaaaaa-0000-0000-0000-00000000cc01';
  n int; d record;
BEGIN
  PERFORM set_config('request.jwt.claims', '{"role":"service_role"}', true);

  -- Device A on android: fetch ok, fetch failed, activate, an exposure, a custom event, an impression.
  n := public.record_events(app, 'prod', 'dev-a', '{"platform":"android","app_version":"2.1.0","country":"IN","os_version":"14"}',
    '[{"event_id":"a1","type":"fetch","status":"success"},
      {"event_id":"a2","type":"fetch","status":"failure"},
      {"event_id":"a3","type":"activate"},
      {"event_id":"a4","type":"param_exposure","param_key":"theme"},
      {"event_id":"a5","type":"custom","name":"checkout_started","params":{"cart":3}},
      {"event_id":"a6","type":"impression","config_id":"00000000-0000-0000-0000-0000000000c1"}]');
  IF n <> 6 THEN RAISE EXCEPTION 'FAIL: recorded % of 6', n; END IF;

  -- A retried batch is deduplicated per event id.
  n := public.record_events(app, 'prod', 'dev-a', '{"platform":"android"}', '[{"event_id":"a1","type":"fetch","status":"success"}]');
  IF n <> 0 THEN RAISE EXCEPTION 'FAIL: a retried event was recorded twice'; END IF;

  -- The SAME device also on ios (multi-platform user), and device B on ios.
  PERFORM public.record_events(app, 'prod', 'dev-a', '{"platform":"ios","app_version":"2.1.0","country":"IN"}', '[{"event_id":"a7","type":"fetch","status":"success"}]');
  PERFORM public.record_events(app, 'prod', 'dev-b', '{"platform":"ios","app_version":"2.0.0","country":"US"}',
    '[{"event_id":"b1","type":"fetch","status":"throttled"},{"event_id":"b2","type":"kill_switch"},{"event_id":"b3","type":"dismiss","config_id":"00000000-0000-0000-0000-0000000000c1"}]');
  -- A dev-environment event never mixes into prod metrics.
  PERFORM public.record_events(app, 'dev', 'dev-z', '{"platform":"android"}', '[{"event_id":"z1","type":"fetch","status":"success"}]');

  PERFORM public.rollup_metrics(current_date);

  SELECT * INTO d FROM public.metrics_daily_app WHERE app_id = app AND environment = 'prod' AND day = current_date;
  IF d.dau <> 2 THEN RAISE EXCEPTION 'FAIL: DAU % (a device on two platforms must count once)', d.dau; END IF;

  SELECT sum(fetches) f, sum(fetch_failures) ff, sum(activations) ac, sum(exposures) ex, sum(custom_events) cu,
         sum(kill_switches) ks, sum(impressions) im, sum(dismisses) di
    INTO d FROM public.metrics_daily WHERE app_id = app AND environment = 'prod' AND day = current_date;
  IF (d.f, d.ff, d.ac, d.ex, d.cu, d.ks, d.im, d.di) <> (4::bigint, 1::bigint, 1::bigint, 1::bigint, 1::bigint, 1::bigint, 1::bigint, 1::bigint) THEN
    RAISE EXCEPTION 'FAIL: prod totals %', d;
  END IF;
  SELECT count(*) INTO n FROM public.metrics_daily WHERE app_id = app AND environment = 'prod' AND day = current_date AND platform = 'ios';
  IF n <> 2 THEN RAISE EXCEPTION 'FAIL: expected 2 ios dimension rows (2.1.0/IN and 2.0.0/US), got %', n; END IF;
  IF (SELECT dau FROM public.metrics_daily_app WHERE app_id = app AND environment = 'dev' AND day = current_date) <> 1 THEN
    RAISE EXCEPTION 'FAIL: dev DAU not separate';
  END IF;

  -- Re-running a rollup replaces, never doubles.
  PERFORM public.rollup_metrics(current_date);
  SELECT sum(fetches) INTO n FROM public.metrics_daily WHERE app_id = app AND environment = 'prod' AND day = current_date;
  IF n <> 4 THEN RAISE EXCEPTION 'FAIL: rollup is not idempotent (% fetches)', n; END IF;

  -- Retention: raw events older than 90 days are purged; younger ones and the rollups stay.
  UPDATE public.event SET received_at = now() - interval '91 days', at = now() - interval '91 days' WHERE app_id = app AND event_id = 'a1';
  PERFORM public.purge_events();
  IF EXISTS (SELECT 1 FROM public.event WHERE app_id = app AND event_id = 'a1') THEN RAISE EXCEPTION 'FAIL: old event not purged'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.event WHERE app_id = app AND event_id = 'a2') THEN RAISE EXCEPTION 'FAIL: a recent event was purged'; END IF;
END $$;

-- Members read their app's metrics; nobody reads raw events from a client.
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"11111111-1111-1111-1111-11111111cc01","role":"authenticated"}', true);
DO $$
DECLARE n int;
BEGIN
  SELECT count(*) INTO n FROM public.metrics_daily_app WHERE app_id = 'aaaaaaaa-0000-0000-0000-00000000cc01';
  IF n < 2 THEN RAISE EXCEPTION 'FAIL: the owner cannot read metrics (%)', n; END IF;
  BEGIN
    PERFORM 1 FROM public.event LIMIT 1;
    RAISE EXCEPTION 'FAIL: a client read raw events';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END $$;
SELECT set_config('request.jwt.claims', '{"sub":"11111111-1111-1111-1111-11111111cc02","role":"authenticated"}', true);
DO $$
DECLARE n int;
BEGIN
  SELECT count(*) INTO n FROM public.metrics_daily WHERE app_id = 'aaaaaaaa-0000-0000-0000-00000000cc01';
  IF n <> 0 THEN RAISE EXCEPTION 'FAIL: a non-member read % metric rows', n; END IF;
  RAISE NOTICE 'PASS: events dedupe; rollups count every kind per dimension; DAU distinct across platforms; environments separate; idempotent; 90-day purge; members-only metrics; raw events closed';
END $$;
ROLLBACK;
