-- 049 — a backend records experiment exposures and goal events through rconfig_api, with the
-- `events` permission only, for app kinds it may not send refused. Runs in a transaction and ROLLBACKs.
BEGIN;

INSERT INTO auth.users (id, email) VALUES ('00000000-0000-0000-0000-000000049a01', 'server-events@test.local');
INSERT INTO public.app (id, owner_id, slug, display_name) VALUES
  ('00000000-0000-0000-0000-000000049b01', '00000000-0000-0000-0000-000000049a01', 'srv-events-a', 'Events A'),
  ('00000000-0000-0000-0000-000000049b02', '00000000-0000-0000-0000-000000049a01', 'srv-events-b', 'Events B');
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000049a01","role":"authenticated"}', true);

DO $$
DECLARE
  a uuid := '00000000-0000-0000-0000-000000049b01';
  t_read text; t_events text; t_scoped text; o jsonb; e uuid; v_b uuid;
  ev jsonb;
BEGIN
  SELECT token INTO t_read   FROM public.access_token_create('00000000-0000-0000-0000-000000049a01','r',30,NULL,ARRAY['read']);
  SELECT token INTO t_events FROM public.access_token_create('00000000-0000-0000-0000-000000049a01','e',30,NULL,ARRAY['read','events']);
  SELECT token INTO t_scoped FROM public.access_token_create('00000000-0000-0000-0000-000000049a01','b',30,ARRAY['00000000-0000-0000-0000-000000049b02']::uuid[],ARRAY['events']);
  BEGIN PERFORM public.access_token_create('00000000-0000-0000-0000-000000049a01','x',30,NULL,ARRAY['bogus']); RAISE EXCEPTION 'FAIL: unknown permission accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;

  INSERT INTO public.parameter (app_id, key, type, default_value) VALUES (a, 'cta_copy', 'string', '"Buy"');
  INSERT INTO public.experiment (app_id, name, goal_event, traffic_percent) VALUES (a, 'CTA', 'purchase', 100) RETURNING id INTO e;
  INSERT INTO public.experiment_variant (experiment_id, name, is_control, weight, "values") VALUES (e, 'control', true, 5000, '{"cta_copy":"Buy"}');
  INSERT INTO public.experiment_variant (experiment_id, name, is_control, weight, "values") VALUES (e, 'b', false, 5000, '{"cta_copy":"Get it"}') RETURNING id INTO v_b;
  PERFORM public.experiment_start(e);

  ev := jsonb_build_array(jsonb_build_object('event_id', 'srv-1', 'type', 'param_exposure', 'param_key', 'cta_copy',
                                             'experiment_id', e, 'variant_id', v_b));

  -- Permission: read alone cannot report.
  o := public.rconfig_api(t_read, 'record_events', jsonb_build_object('app_id', a, 'device_id', 'user-42', 'events', ev));
  IF o ->> 'error' NOT LIKE '%''events'' permission%' THEN RAISE EXCEPTION 'FAIL: a read token recorded events: %', o; END IF;
  -- Scope: a token for app B cannot report into A.
  o := public.rconfig_api(t_scoped, 'record_events', jsonb_build_object('app_id', a, 'device_id', 'user-42', 'events', ev));
  IF NOT o ? 'error' THEN RAISE EXCEPTION 'FAIL: an out-of-scope token recorded events'; END IF;
  -- Kinds: app surface events are refused.
  o := public.rconfig_api(t_events, 'record_events', jsonb_build_object('app_id', a, 'device_id', 'user-42',
         'events', jsonb_build_array(jsonb_build_object('event_id', 'srv-x', 'type', 'impression'))));
  IF NOT o ? 'error' THEN RAISE EXCEPTION 'FAIL: a UI event kind was accepted'; END IF;
  o := public.rconfig_api(t_events, 'record_events', jsonb_build_object('app_id', a, 'events', ev));
  IF NOT o ? 'error' THEN RAISE EXCEPTION 'FAIL: a batch without device_id was accepted'; END IF;

  -- Exposure, then the goal event converts that device.
  o := public.rconfig_api(t_events, 'record_events', jsonb_build_object('app_id', a, 'device_id', 'user-42', 'events', ev));
  IF o ? 'error' OR (o #>> '{data,recorded}')::int <> 1 THEN RAISE EXCEPTION 'FAIL: exposure not recorded %', o; END IF;
  IF (SELECT variant_id FROM public.experiment_exposure WHERE experiment_id = e AND device_id = 'user-42') IS DISTINCT FROM v_b THEN
    RAISE EXCEPTION 'FAIL: no exposure row for the server-reported device';
  END IF;
  IF (SELECT platform FROM public.event WHERE app_id = a AND event_id = 'srv-1') <> 'server' THEN RAISE EXCEPTION 'FAIL: platform dimension'; END IF;
  o := public.rconfig_api(t_events, 'record_events', jsonb_build_object('app_id', a, 'device_id', 'user-42',
         'events', jsonb_build_array(jsonb_build_object('event_id', 'srv-2', 'type', 'custom', 'name', 'purchase', 'params', '{}'::jsonb))));
  IF (SELECT converted_at FROM public.experiment_exposure WHERE experiment_id = e AND device_id = 'user-42') IS NULL THEN
    RAISE EXCEPTION 'FAIL: the goal event did not convert %', o;
  END IF;
  -- A retried batch is deduplicated per event id.
  o := public.rconfig_api(t_events, 'record_events', jsonb_build_object('app_id', a, 'device_id', 'user-42', 'events', ev));
  IF (o #>> '{data,recorded}')::int <> 0 THEN RAISE EXCEPTION 'FAIL: a retried event was recorded twice'; END IF;

  RAISE NOTICE 'PASS: backends record exposures and conversions with the events permission; read, scope and UI kinds refused; retries dedupe';
END $$;
ROLLBACK;
