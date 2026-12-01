-- 038 — A/B experiments: validation, the publish gate, immutability while running, exposures,
-- conversions, results and rolling out a winner (rconfig-firebase-parity / 05). ROLLBACKs.
BEGIN;

INSERT INTO auth.users (id, email) VALUES
  ('11111111-1111-1111-1111-11111111ee01','owner@exp.test'),
  ('11111111-1111-1111-1111-11111111ee02','viewer@exp.test'),
  ('11111111-1111-1111-1111-11111111ee03','stranger@exp.test');
INSERT INTO public.app (id, owner_id, slug, display_name)
VALUES ('aaaaaaaa-0000-0000-0000-00000000ee01','11111111-1111-1111-1111-11111111ee01','app-exp','App Exp');
INSERT INTO public.app_member (app_id, user_id, role)
VALUES ('aaaaaaaa-0000-0000-0000-00000000ee01','11111111-1111-1111-1111-11111111ee02','viewer');

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"11111111-1111-1111-1111-11111111ee01","role":"authenticated"}', true);

DO $$
DECLARE
  app uuid := 'aaaaaaaa-0000-0000-0000-00000000ee01';
  e uuid; v_ctl uuid; v_b uuid; snap jsonb; n int; r jsonb;
BEGIN
  INSERT INTO public.parameter (app_id, key, type, default_value) VALUES (app, 'cta_copy', 'string', '"Buy"');
  INSERT INTO public.experiment (app_id, name, goal_event, traffic_percent) VALUES (app, 'CTA copy', 'purchase', 50) RETURNING id INTO e;
  INSERT INTO public.experiment_variant (experiment_id, name, is_control, weight, "values") VALUES (e, 'control', true, 5000, '{"cta_copy":"Buy"}') RETURNING id INTO v_ctl;
  INSERT INTO public.experiment_variant (experiment_id, name, is_control, weight, "values") VALUES (e, 'b', false, 4000, '{"cta_copy":"Get it now"}') RETURNING id INTO v_b;

  -- Start refuses invalid setups.
  BEGIN PERFORM public.experiment_start(e); RAISE EXCEPTION 'FAIL: weights summing to 9000 were accepted';
  EXCEPTION WHEN check_violation THEN NULL; END;
  UPDATE public.experiment_variant SET weight = 5000 WHERE id = v_b;
  UPDATE public.experiment_variant SET is_control = true WHERE id = v_b;
  BEGIN PERFORM public.experiment_start(e); RAISE EXCEPTION 'FAIL: two controls were accepted';
  EXCEPTION WHEN check_violation THEN NULL; END;
  UPDATE public.experiment_variant SET is_control = false WHERE id = v_b;
  UPDATE public.experiment_variant SET "values" = '{"no_such_param":"x"}' WHERE id = v_b;
  BEGIN PERFORM public.experiment_start(e); RAISE EXCEPTION 'FAIL: a variant naming an unknown parameter was accepted';
  EXCEPTION WHEN check_violation THEN NULL; END;
  UPDATE public.experiment_variant SET "values" = '{"cta_copy":5}' WHERE id = v_b;
  BEGIN PERFORM public.experiment_start(e); RAISE EXCEPTION 'FAIL: a value of the wrong type was accepted';
  EXCEPTION WHEN check_violation THEN NULL; END;
  UPDATE public.experiment_variant SET "values" = '{"cta_copy":"Get it now"}' WHERE id = v_b;

  -- Status changes only through the functions.
  BEGIN UPDATE public.experiment SET status = 'running' WHERE id = e; RAISE EXCEPTION 'FAIL: status changed directly';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;

  -- Start publishes: the new version carries the running experiment.
  n := public.experiment_start(e);
  SELECT experiments INTO snap FROM public.config_version WHERE app_id = app AND environment = 'prod' AND version = n;
  IF jsonb_array_length(snap) <> 1 OR snap #>> '{0,id}' <> e::text OR jsonb_array_length(snap #> '{0,variants}') <> 2 THEN
    RAISE EXCEPTION 'FAIL: published snapshot %', snap;
  END IF;
  IF (SELECT status FROM public.experiment WHERE id = e) <> 'running' THEN RAISE EXCEPTION 'FAIL: not running'; END IF;

  -- A running experiment is frozen.
  BEGIN UPDATE public.experiment_variant SET weight = 6000 WHERE id = v_b; RAISE EXCEPTION 'FAIL: weights changed while running';
  EXCEPTION WHEN object_not_in_prerequisite_state THEN NULL; END;
  BEGIN UPDATE public.experiment_variant SET "values" = '{"cta_copy":"x"}' WHERE id = v_ctl; RAISE EXCEPTION 'FAIL: values changed while running';
  EXCEPTION WHEN object_not_in_prerequisite_state THEN NULL; END;
  BEGIN UPDATE public.experiment SET traffic_percent = 90 WHERE id = e; RAISE EXCEPTION 'FAIL: traffic changed while running';
  EXCEPTION WHEN object_not_in_prerequisite_state THEN NULL; END;

  -- Exposures (first wins, validated) and conversions (exposed devices only), via the event ingest.
  PERFORM set_config('request.jwt.claims', '{"role":"service_role"}', true);
  EXECUTE 'SET LOCAL ROLE service_role';
  PERFORM public.record_events(app, 'prod', 'dev-1', '{"platform":"android"}', jsonb_build_array(
    jsonb_build_object('event_id','x1','type','param_exposure','param_key','cta_copy','experiment_id',e,'variant_id',v_b)));
  PERFORM public.record_events(app, 'prod', 'dev-1', '{"platform":"android"}', jsonb_build_array(
    jsonb_build_object('event_id','x2','type','param_exposure','param_key','cta_copy','experiment_id',e,'variant_id',v_ctl)));
  IF (SELECT variant_id FROM public.experiment_exposure WHERE experiment_id = e AND device_id = 'dev-1') <> v_b THEN
    RAISE EXCEPTION 'FAIL: a second exposure changed the variant';
  END IF;
  PERFORM public.record_events(app, 'prod', 'dev-2', '{}', jsonb_build_array(
    jsonb_build_object('event_id','x3','type','param_exposure','param_key','cta_copy','experiment_id',e,'variant_id','00000000-0000-0000-0000-000000000000')));
  IF EXISTS (SELECT 1 FROM public.experiment_exposure WHERE device_id = 'dev-2') THEN RAISE EXCEPTION 'FAIL: a foreign variant was recorded'; END IF;
  PERFORM public.record_events(app, 'prod', 'dev-3', '{}', '[{"event_id":"x4","type":"custom","name":"purchase"}]');
  PERFORM public.record_events(app, 'prod', 'dev-1', '{}', '[{"event_id":"x5","type":"custom","name":"purchase"}]');
  PERFORM public.record_events(app, 'prod', 'dev-4', '{}', jsonb_build_array(
    jsonb_build_object('event_id','x6','type','param_exposure','param_key','cta_copy','experiment_id',e,'variant_id',v_ctl)));
  IF (SELECT count(*) FROM public.experiment_exposure WHERE experiment_id = e AND converted_at IS NOT NULL) <> 1 THEN
    RAISE EXCEPTION 'FAIL: conversions %', (SELECT jsonb_agg(to_jsonb(x)) FROM public.experiment_exposure x);
  END IF;
  EXECUTE 'RESET ROLE';
  EXECUTE 'SET LOCAL ROLE authenticated';
  PERFORM set_config('request.jwt.claims', '{"sub":"11111111-1111-1111-1111-11111111ee02","role":"authenticated"}', true);

  -- Results are readable by a member (viewer).
  r := public.experiment_results(e);
  IF (SELECT (v->>'exposed')::int FROM jsonb_array_elements(r) v WHERE v->>'variant_id' = v_b::text) <> 1
     OR (SELECT (v->>'converted')::int FROM jsonb_array_elements(r) v WHERE v->>'variant_id' = v_b::text) <> 1
     OR (SELECT (v->>'exposed')::int FROM jsonb_array_elements(r) v WHERE v->>'variant_id' = v_ctl::text) <> 1 THEN
    RAISE EXCEPTION 'FAIL: results %', r;
  END IF;
  BEGIN PERFORM public.experiment_stop(e); RAISE EXCEPTION 'FAIL: a viewer stopped an experiment';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;

  -- Roll out the winner: its values become the defaults, published, experiment closed.
  PERFORM set_config('request.jwt.claims', '{"sub":"11111111-1111-1111-1111-11111111ee01","role":"authenticated"}', true);
  n := public.experiment_rollout_winner(e, v_b);
  IF (SELECT default_value #>> '{}' FROM public.parameter WHERE app_id = app AND key = 'cta_copy') <> 'Get it now' THEN RAISE EXCEPTION 'FAIL: winner not applied'; END IF;
  SELECT parameters, experiments INTO snap, r FROM public.config_version WHERE app_id = app AND environment = 'prod' AND version = n;
  IF jsonb_array_length(r) <> 0 OR snap #>> '{0,default_value}' <> 'Get it now' THEN RAISE EXCEPTION 'FAIL: roll-out publish %, %', snap, r; END IF;
  IF (SELECT status FROM public.experiment WHERE id = e) <> 'rolled_out' THEN RAISE EXCEPTION 'FAIL: status after roll-out'; END IF;
END $$;

-- A stranger sees nothing.
SELECT set_config('request.jwt.claims', '{"sub":"11111111-1111-1111-1111-11111111ee03","role":"authenticated"}', true);
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM public.experiment) OR EXISTS (SELECT 1 FROM public.experiment_variant) THEN RAISE EXCEPTION 'FAIL: a stranger read experiments'; END IF;
  BEGIN PERFORM 1 FROM public.experiment_exposure; RAISE EXCEPTION 'FAIL: a client read exposures';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  RAISE NOTICE 'PASS: experiments validate on start, publish through the gate, freeze while running, record first exposure + exposed-only conversions, report results to members, roll out a winner via publish; strangers and clients see nothing';
END $$;
ROLLBACK;
