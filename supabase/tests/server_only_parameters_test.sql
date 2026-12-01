-- 048 — server-side remote config: server-only parameters reach the published snapshot a backend
-- evaluates and never the device path; the snapshot carries experiments and bandit weights; the
-- flag survives the admin API, export → import and promote. Runs in a transaction and ROLLBACKs.
BEGIN;

INSERT INTO auth.users (id, email) VALUES ('00000000-0000-0000-0000-000000048a01', 'server-only@test.local');
INSERT INTO public.app (id, owner_id, slug, display_name) VALUES
  ('00000000-0000-0000-0000-000000048b01', '00000000-0000-0000-0000-000000048a01', 'srv-only-a', 'Server A'),
  ('00000000-0000-0000-0000-000000048b02', '00000000-0000-0000-0000-000000048a01', 'srv-only-b', 'Server B');
-- publish() checks the caller's role; the token's owner is the caller here.
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000048a01","role":"authenticated"}', true);

DO $$
DECLARE
  a uuid := '00000000-0000-0000-0000-000000048b01';
  b uuid := '00000000-0000-0000-0000-000000048b02';
  t_read text; t_pub text; o jsonb; snap jsonb; p_srv uuid; e uuid; v_ctl uuid; v_b uuid;
BEGIN
  SELECT token INTO t_read FROM public.access_token_create('00000000-0000-0000-0000-000000048a01','r',30,NULL,ARRAY['read']);
  SELECT token INTO t_pub  FROM public.access_token_create('00000000-0000-0000-0000-000000048a01','p',30,NULL,ARRAY['read','write','publish']);

  -- create_parameter takes server_only; absent means a normal (device) parameter.
  p_srv := (public.rconfig_api(t_pub, 'create_parameter', jsonb_build_object('app_id', a, 'key', 'llm_prompt', 'type', 'string',
            'default_value', 'secret prompt', 'server_only', true)) -> 'data' ->> 'id')::uuid;
  PERFORM public.rconfig_api(t_pub, 'create_parameter', jsonb_build_object('app_id', a, 'key', 'theme', 'type', 'string', 'default_value', 'light'));
  IF NOT (SELECT server_only FROM public.parameter WHERE id = p_srv) THEN RAISE EXCEPTION 'FAIL: create_parameter ignored server_only'; END IF;
  IF (SELECT server_only FROM public.parameter WHERE app_id = a AND key = 'theme') THEN RAISE EXCEPTION 'FAIL: server_only defaulted to true'; END IF;
  o := public.rconfig_api(t_read, 'list_parameters', jsonb_build_object('app_id', a)) -> 'data';
  IF NOT (SELECT (x ->> 'server_only')::boolean FROM jsonb_array_elements(o) x WHERE x ->> 'key' = 'llm_prompt') THEN
    RAISE EXCEPTION 'FAIL: list_parameters does not report server_only %', o;
  END IF;

  -- Published: the snapshot carries it; the device path does not serve it.
  o := public.rconfig_api(t_pub, 'publish', jsonb_build_object('app_id', a));
  IF o ? 'error' THEN RAISE EXCEPTION 'FAIL: publish %', o; END IF;
  snap := public.rconfig_api(t_read, 'get_published_snapshot', jsonb_build_object('app_id', a)) -> 'data';
  IF NOT (SELECT (x ->> 'server_only')::boolean FROM jsonb_array_elements(snap -> 'parameters') x WHERE x ->> 'key' = 'llm_prompt') THEN
    RAISE EXCEPTION 'FAIL: the snapshot lost server_only %', snap;
  END IF;
  IF (SELECT x ? 'server_only' FROM jsonb_array_elements(snap -> 'parameters') x WHERE x ->> 'key' = 'theme') THEN
    RAISE EXCEPTION 'FAIL: a normal parameter changed snapshot shape';
  END IF;
  o := public.resolve_parameters(a, '{"platform":"android"}'::jsonb, 'prod');
  IF o ? 'llm_prompt' OR o ->> 'theme' IS DISTINCT FROM 'light' THEN RAISE EXCEPTION 'FAIL: device path served %', o; END IF;
  o := public.rconfig_api(t_read, 'preview_for_device', jsonb_build_object('app_id', a, 'audience', '{"platform":"ios"}'::jsonb)) -> 'data';
  IF o ? 'llm_prompt' THEN RAISE EXCEPTION 'FAIL: preview_for_device showed a server-only value %', o; END IF;

  -- update_parameter can turn it off, and on.
  PERFORM public.rconfig_api(t_pub, 'update_parameter', jsonb_build_object('parameter_id', p_srv, 'server_only', false));
  IF (SELECT server_only FROM public.parameter WHERE id = p_srv) THEN RAISE EXCEPTION 'FAIL: update_parameter could not clear server_only'; END IF;
  PERFORM public.rconfig_api(t_pub, 'update_parameter', jsonb_build_object('parameter_id', p_srv, 'description', 'unchanged flag'));
  IF (SELECT server_only FROM public.parameter WHERE id = p_srv) THEN RAISE EXCEPTION 'FAIL: an unrelated update changed server_only'; END IF;
  PERFORM public.rconfig_api(t_pub, 'update_parameter', jsonb_build_object('parameter_id', p_srv, 'server_only', true));

  -- export → import keeps it.
  o := public.rconfig_api(t_read, 'export_template', jsonb_build_object('app_id', a)) -> 'data';
  PERFORM public.rconfig_api(t_pub, 'import_template', jsonb_build_object('app_id', b, 'template', o, 'mode', 'replace'));
  IF NOT (SELECT server_only FROM public.parameter WHERE app_id = b AND key = 'llm_prompt' AND environment = 'prod') THEN
    RAISE EXCEPTION 'FAIL: import dropped server_only';
  END IF;

  -- promote keeps it: losing it would hand a backend value to every device.
  PERFORM set_config('request.jwt.claims', '{"role":"service_role"}', true);
  INSERT INTO public.parameter (app_id, environment, key, type, default_value, server_only) VALUES (a, 'dev', 'partner_id', 'string', '"p-1"', true);
  PERFORM public.promote_environment(a, 'dev', 'staging');
  IF NOT (SELECT server_only FROM public.parameter WHERE app_id = a AND environment = 'staging' AND key = 'partner_id') THEN
    RAISE EXCEPTION 'FAIL: promote dropped server_only';
  END IF;

  -- The snapshot a backend evaluates carries running experiments and the live bandit weights.
  PERFORM set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000048a01","role":"authenticated"}', true);
  INSERT INTO public.experiment (app_id, name, goal_event, traffic_percent, mode) VALUES (a, 'Theme', 'purchase', 100, 'bandit') RETURNING id INTO e;
  INSERT INTO public.experiment_variant (experiment_id, name, is_control, weight, "values") VALUES (e, 'control', true, 5000, '{"theme":"light"}') RETURNING id INTO v_ctl;
  INSERT INTO public.experiment_variant (experiment_id, name, is_control, weight, "values") VALUES (e, 'dark', false, 5000, '{"theme":"dark"}') RETURNING id INTO v_b;
  PERFORM public.experiment_start(e);
  INSERT INTO public.experiment_allocation (variant_id, weight) VALUES (v_b, 9000) ON CONFLICT (variant_id) DO UPDATE SET weight = 9000;
  snap := public.rconfig_api(t_read, 'get_published_snapshot', jsonb_build_object('app_id', a)) -> 'data';
  IF jsonb_array_length(snap -> 'experiments') <> 1 OR snap #>> '{experiments,0,id}' <> e::text THEN RAISE EXCEPTION 'FAIL: snapshot experiments %', snap -> 'experiments'; END IF;
  IF (snap #>> ARRAY['allocations', v_b::text])::numeric <> 9000 THEN RAISE EXCEPTION 'FAIL: snapshot allocations %', snap -> 'allocations'; END IF;

  RAISE NOTICE 'PASS: server_only is published, never served to devices, kept by update/export/import/promote; the snapshot carries experiments and bandit weights';
END $$;
ROLLBACK;
