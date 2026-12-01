-- 034 — environments: isolated dev / staging / prod drafts, versions, settings and keys
-- (rconfig-firebase-parity / 08 T5). Runs in a transaction and ROLLBACKs.
BEGIN;

INSERT INTO auth.users (id, email) VALUES ('11111111-1111-1111-1111-11111111bb01','env@env.test');
INSERT INTO public.app (id, owner_id, slug, display_name)
VALUES ('aaaaaaaa-0000-0000-0000-00000000bb01','11111111-1111-1111-1111-11111111bb01','app-env','App Env');

DO $$
DECLARE
  app uuid := 'aaaaaaaa-0000-0000-0000-00000000bb01';
  p_dev uuid; p_prod uuid; c_dev uuid; c_prod uuid; v int; n int; res jsonb;
BEGIN
  PERFORM set_config('request.jwt.claims', '{"role":"service_role"}', true);

  -- Every new app gets settings for all three environments, each enabled.
  SELECT count(*) INTO n FROM public.app_settings WHERE app_id = app AND enabled;
  IF n <> 3 THEN RAISE EXCEPTION 'FAIL: expected 3 settings rows, got %', n; END IF;

  -- The same key and condition name may exist once per environment.
  INSERT INTO public.parameter (app_id, environment, key, type, default_value) VALUES (app, 'dev',  'theme', 'string', '"dev-dark"')  RETURNING id INTO p_dev;
  INSERT INTO public.parameter (app_id, environment, key, type, default_value) VALUES (app, 'prod', 'theme', 'string', '"prod-light"') RETURNING id INTO p_prod;
  INSERT INTO public.condition (app_id, environment, name, predicate, priority) VALUES (app, 'dev',  'Android', '{"platforms":["android"]}', 1) RETURNING id INTO c_dev;
  INSERT INTO public.condition (app_id, environment, name, predicate, priority) VALUES (app, 'prod', 'Android', '{"platforms":["android"]}', 1) RETURNING id INTO c_prod;
  BEGIN
    INSERT INTO public.parameter (app_id, environment, key, type, default_value) VALUES (app, 'dev', 'theme', 'string', '"x"');
    RAISE EXCEPTION 'FAIL: a duplicate key within one environment was accepted';
  EXCEPTION WHEN unique_violation THEN NULL;
  END;

  -- An override cannot join a parameter and a condition from different environments.
  BEGIN
    INSERT INTO public.parameter_value (parameter_id, condition_id, value, priority) VALUES (p_prod, c_dev, '"x"', 1);
    RAISE EXCEPTION 'FAIL: a cross-environment override was accepted';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  INSERT INTO public.parameter_value (parameter_id, condition_id, value, priority) VALUES (p_dev, c_dev, '"dev-android"', 1);

  -- Publishing dev does not touch prod; versions number per environment.
  v := public.publish(app, 'dev first', 'dev');
  IF v <> 1 THEN RAISE EXCEPTION 'FAIL: first dev version is %', v; END IF;
  IF EXISTS (SELECT 1 FROM public.config_version WHERE app_id = app AND environment = 'prod') THEN
    RAISE EXCEPTION 'FAIL: publishing dev created a prod version';
  END IF;
  res := public.resolve_parameters(app, '{"platform":"android"}', 'prod');
  IF res <> '{}'::jsonb THEN RAISE EXCEPTION 'FAIL: prod served dev content: %', res; END IF;
  res := public.resolve_parameters(app, '{"platform":"android"}', 'dev');
  IF res->>'theme' <> 'dev-android' THEN RAISE EXCEPTION 'FAIL: dev resolution %', res; END IF;

  v := public.publish(app, 'prod first', 'prod');
  IF v <> 1 THEN RAISE EXCEPTION 'FAIL: first prod version is % (numbering is not per environment)', v; END IF;
  res := public.resolve_parameters(app, '{"platform":"android"}');           -- default = prod
  IF res->>'theme' <> 'prod-light' THEN RAISE EXCEPTION 'FAIL: default environment is not prod: %', res; END IF;

  -- Promotion copies drafts and publishes nothing.
  PERFORM public.promote_environment(app, 'dev', 'staging');
  SELECT count(*) INTO n FROM public.parameter WHERE app_id = app AND environment = 'staging' AND key = 'theme' AND default_value = '"dev-dark"';
  IF n <> 1 THEN RAISE EXCEPTION 'FAIL: promote did not copy the parameter'; END IF;
  SELECT count(*) INTO n FROM public.parameter_value pv JOIN public.parameter p ON p.id = pv.parameter_id
    JOIN public.condition c ON c.id = pv.condition_id
   WHERE p.environment = 'staging' AND c.environment = 'staging' AND p.app_id = app;
  IF n <> 1 THEN RAISE EXCEPTION 'FAIL: promote did not re-point the override at staging''s condition (%)', n; END IF;
  IF EXISTS (SELECT 1 FROM public.config_version WHERE app_id = app AND environment = 'staging') THEN
    RAISE EXCEPTION 'FAIL: promote published';
  END IF;
  -- Promoting again replaces rather than duplicates.
  PERFORM public.promote_environment(app, 'dev', 'staging');
  SELECT count(*) INTO n FROM public.parameter WHERE app_id = app AND environment = 'staging';
  IF n <> 1 THEN RAISE EXCEPTION 'FAIL: a second promote duplicated drafts (%)', n; END IF;

  -- Rollback is per environment.
  PERFORM public.publish(app, 'dev second', 'dev');
  v := public.rollback_to(app, 1, 'dev');
  IF v <> 3 OR NOT EXISTS (SELECT 1 FROM public.config_version WHERE app_id = app AND environment = 'dev' AND version = 3 AND rolled_back_from = 1) THEN
    RAISE EXCEPTION 'FAIL: dev rollback produced %', v;
  END IF;
  IF (SELECT max(version) FROM public.config_version WHERE app_id = app AND environment = 'prod') <> 1 THEN
    RAISE EXCEPTION 'FAIL: a dev rollback touched prod';
  END IF;

  -- Keys target prod unless told otherwise.
  INSERT INTO public.app_key (app_id, key, environment) VALUES (app, 'rck_test_ENVTEST000000000000000000000', 'test');
  IF (SELECT target_environment FROM public.app_key WHERE key = 'rck_test_ENVTEST000000000000000000000') <> 'prod' THEN
    RAISE EXCEPTION 'FAIL: a new key does not default to prod';
  END IF;

  RAISE NOTICE 'PASS: per-environment drafts, versions, resolution, settings, promotion, rollback and key targeting';
END $$;
ROLLBACK;
