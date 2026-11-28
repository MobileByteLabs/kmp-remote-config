-- 037 — rconfig_api CRUD, export/import and published snapshot (rconfig-firebase-parity / 09 T1).
-- Every write lands as a DRAFT; scopes and permissions hold for every new op; environments are
-- separate. Runs in a transaction and ROLLBACKs.
BEGIN;

INSERT INTO auth.users (id, email) VALUES ('00000000-0000-0000-0000-0000000009d1', 'crud-owner@test.local');
INSERT INTO public.app (id, owner_id, slug, display_name) VALUES
  ('00000000-0000-0000-0000-0000000009e1', '00000000-0000-0000-0000-0000000009d1', 'crud-alpha', 'Alpha'),
  ('00000000-0000-0000-0000-0000000009e2', '00000000-0000-0000-0000-0000000009d1', 'crud-beta',  'Beta');

DO $$
DECLARE
  a uuid := '00000000-0000-0000-0000-0000000009e1';
  b uuid := '00000000-0000-0000-0000-0000000009e2';
  t_read text; t_write text; t_pub text; t_alpha text;
  o jsonb; p_id uuid; c_id uuid; c2_id uuid; tpl jsonb; n int;
BEGIN
  SELECT token INTO t_read  FROM public.access_token_create('00000000-0000-0000-0000-0000000009d1','r',30,NULL,ARRAY['read']);
  SELECT token INTO t_write FROM public.access_token_create('00000000-0000-0000-0000-0000000009d1','w',30,NULL,ARRAY['read','write']);
  SELECT token INTO t_pub   FROM public.access_token_create('00000000-0000-0000-0000-0000000009d1','p',30,NULL,ARRAY['read','write','publish']);
  SELECT token INTO t_alpha FROM public.access_token_create('00000000-0000-0000-0000-0000000009d1','a',30,ARRAY[a]::uuid[],ARRAY['read','write']);

  -- Seed: a parameter with an override on a condition.
  p_id := (public.rconfig_api(t_write, 'create_parameter', jsonb_build_object('app_id', a, 'key', 'theme', 'type', 'string', 'default_value', 'light')) -> 'data' ->> 'id')::uuid;
  c_id := (public.rconfig_api(t_write, 'create_condition', jsonb_build_object('app_id', a, 'name', 'ios', 'priority', 1, 'predicate', '{"platforms":["ios"]}'::jsonb)) -> 'data' ->> 'id')::uuid;
  o := public.rconfig_api(t_write, 'add_override', jsonb_build_object('parameter_id', p_id, 'condition_id', c_id, 'value', 'dark', 'priority', 1));
  IF o ? 'error' THEN RAISE EXCEPTION 'FAIL: seed override %', o; END IF;

  -- update_parameter / update_condition / update_override change drafts only.
  o := public.rconfig_api(t_write, 'update_parameter', jsonb_build_object('parameter_id', p_id, 'default_value', 'sepia', 'description', 'Theme', 'group', 'ui'));
  IF o ? 'error' OR (SELECT default_value #>> '{}' FROM public.parameter WHERE id = p_id) <> 'sepia'
     OR (SELECT group_name FROM public.parameter WHERE id = p_id) <> 'ui' THEN RAISE EXCEPTION 'FAIL: update_parameter %', o; END IF;
  o := public.rconfig_api(t_write, 'update_parameter', jsonb_build_object('parameter_id', p_id, 'default_value', 5));
  IF NOT o ? 'error' THEN RAISE EXCEPTION 'FAIL: a number default was accepted for a string parameter'; END IF;
  o := public.rconfig_api(t_write, 'update_condition', jsonb_build_object('condition_id', c_id, 'predicate', '{"platforms":["ios","android"]}'::jsonb));
  IF o ? 'error' OR (SELECT predicate FROM public.condition WHERE id = c_id) <> '{"platforms":["ios","android"]}'::jsonb THEN RAISE EXCEPTION 'FAIL: update_condition %', o; END IF;
  o := public.rconfig_api(t_write, 'update_override', jsonb_build_object('parameter_id', p_id, 'condition_id', c_id, 'value', 'midnight'));
  IF o ? 'error' OR (SELECT value #>> '{}' FROM public.parameter_value WHERE parameter_id = p_id) <> 'midnight' THEN RAISE EXCEPTION 'FAIL: update_override %', o; END IF;
  IF EXISTS (SELECT 1 FROM public.config_version WHERE app_id = a) THEN RAISE EXCEPTION 'FAIL: a write published a version'; END IF;

  -- Permissions and scope hold for every new op.
  o := public.rconfig_api(t_read, 'update_parameter', jsonb_build_object('parameter_id', p_id, 'description', 'x'));
  IF NOT o ? 'error' THEN RAISE EXCEPTION 'FAIL: a read token wrote'; END IF;
  PERFORM public.rconfig_api(t_write, 'create_parameter', jsonb_build_object('app_id', b, 'key', 'beta_flag', 'type', 'boolean', 'default_value', true));
  o := public.rconfig_api(t_alpha, 'delete_parameter', jsonb_build_object('parameter_id', (SELECT id FROM public.parameter WHERE app_id = b AND key = 'beta_flag')));
  IF o ->> 'error' IS DISTINCT FROM 'no such parameter' THEN RAISE EXCEPTION 'FAIL: an alpha-scoped token reached beta: %', o; END IF;
  o := public.rconfig_api(t_alpha, 'export_template', jsonb_build_object('app_id', b));
  IF NOT o ? 'error' THEN RAISE EXCEPTION 'FAIL: an alpha-scoped token exported beta'; END IF;

  -- delete_condition refuses while an override uses it, unless cascade.
  o := public.rconfig_api(t_write, 'delete_condition', jsonb_build_object('condition_id', c_id));
  IF NOT o ? 'error' THEN RAISE EXCEPTION 'FAIL: a used condition was deleted without cascade'; END IF;

  -- export → import(replace) into another app reproduces the same template.
  tpl := public.rconfig_api(t_read, 'export_template', jsonb_build_object('app_id', a)) -> 'data';
  IF tpl ->> 'schema' <> 'rconfig-template/1' OR jsonb_array_length(tpl -> 'parameters') <> 1 OR jsonb_array_length(tpl -> 'conditions') <> 1 THEN
    RAISE EXCEPTION 'FAIL: export shape %', tpl;
  END IF;
  IF tpl #>> '{parameters,0,values,0,condition}' <> 'ios' OR tpl #>> '{parameters,0,values,0,value}' <> 'midnight' THEN RAISE EXCEPTION 'FAIL: export values %', tpl; END IF;

  -- dry_run reports and writes nothing.
  o := public.rconfig_api(t_write, 'import_template', jsonb_build_object('app_id', b, 'template', tpl, 'mode', 'replace', 'dry_run', true));
  IF o -> 'data' <> '{"create":2,"update":0,"delete":1,"dry_run":true}'::jsonb THEN RAISE EXCEPTION 'FAIL: dry run counts %', o; END IF;
  IF EXISTS (SELECT 1 FROM public.parameter WHERE app_id = b AND key = 'theme') THEN RAISE EXCEPTION 'FAIL: dry run wrote'; END IF;

  o := public.rconfig_api(t_write, 'import_template', jsonb_build_object('app_id', b, 'template', tpl, 'mode', 'replace'));
  IF o ? 'error' THEN RAISE EXCEPTION 'FAIL: import %', o; END IF;
  IF public.rconfig_api(t_read, 'export_template', jsonb_build_object('app_id', b)) -> 'data' <> tpl THEN
    RAISE EXCEPTION 'FAIL: export(import(export(a))) differs: %', public.rconfig_api(t_read, 'export_template', jsonb_build_object('app_id', b)) -> 'data';
  END IF;
  IF EXISTS (SELECT 1 FROM public.parameter WHERE app_id = b AND key = 'beta_flag') THEN RAISE EXCEPTION 'FAIL: replace kept a parameter missing from the template'; END IF;

  -- merge updates what exists and keeps what the template does not mention.
  PERFORM public.rconfig_api(t_write, 'create_parameter', jsonb_build_object('app_id', b, 'key', 'kept', 'type', 'number', 'default_value', 1));
  o := public.rconfig_api(t_write, 'import_template', jsonb_build_object('app_id', b, 'template', tpl, 'mode', 'merge', 'dry_run', true));
  IF o -> 'data' <> '{"create":0,"update":2,"delete":0,"dry_run":true}'::jsonb THEN RAISE EXCEPTION 'FAIL: merge counts %', o; END IF;

  -- Environments are separate: a dev import does not touch prod.
  o := public.rconfig_api(t_write, 'import_template', jsonb_build_object('app_id', b, 'target_environment', 'dev', 'template', tpl, 'mode', 'replace'));
  IF o ? 'error' OR NOT EXISTS (SELECT 1 FROM public.parameter WHERE app_id = b AND environment = 'dev' AND key = 'theme')
     OR NOT EXISTS (SELECT 1 FROM public.parameter WHERE app_id = b AND environment = 'prod' AND key = 'kept') THEN RAISE EXCEPTION 'FAIL: environment import %', o; END IF;
  o := public.rconfig_api(t_read, 'list_parameters', jsonb_build_object('app_id', b, 'target_environment', 'dev'));
  IF jsonb_array_length(o -> 'data') <> 1 THEN RAISE EXCEPTION 'FAIL: list_parameters mixed environments: %', o; END IF;

  -- delete_override, then delete_condition with cascade, then delete_parameter.
  o := public.rconfig_api(t_write, 'delete_override', jsonb_build_object('parameter_id', p_id, 'condition_id', c_id));
  IF o ? 'error' OR EXISTS (SELECT 1 FROM public.parameter_value WHERE parameter_id = p_id) THEN RAISE EXCEPTION 'FAIL: delete_override %', o; END IF;
  c2_id := (public.rconfig_api(t_write, 'create_condition', jsonb_build_object('app_id', a, 'name', 'beta_users', 'priority', 2, 'predicate', '{"countries":["IN"]}'::jsonb)) -> 'data' ->> 'id')::uuid;
  PERFORM public.rconfig_api(t_write, 'add_override', jsonb_build_object('parameter_id', p_id, 'condition_id', c2_id, 'value', 'x', 'priority', 2));
  o := public.rconfig_api(t_write, 'delete_condition', jsonb_build_object('condition_id', c2_id, 'cascade', true));
  IF o ? 'error' OR EXISTS (SELECT 1 FROM public.condition WHERE id = c2_id) THEN RAISE EXCEPTION 'FAIL: cascade delete %', o; END IF;
  o := public.rconfig_api(t_write, 'delete_parameter', jsonb_build_object('parameter_id', p_id));
  IF o ? 'error' OR EXISTS (SELECT 1 FROM public.parameter WHERE id = p_id) THEN RAISE EXCEPTION 'FAIL: delete_parameter %', o; END IF;

  -- The published snapshot is what devices get, per environment.
  o := public.rconfig_api(t_read, 'get_published_snapshot', jsonb_build_object('app_id', b));
  IF o -> 'data' IS DISTINCT FROM 'null'::jsonb AND o ->> 'data' IS NOT NULL THEN RAISE EXCEPTION 'FAIL: unpublished snapshot %', o; END IF;
  -- v1-admin calls the API as the service role; publish() authorizes on that.
  PERFORM set_config('request.jwt.claims', '{"role":"service_role"}', true);
  o := public.rconfig_api(t_pub, 'publish', jsonb_build_object('app_id', b, 'target_environment', 'dev'));
  IF o ? 'error' THEN RAISE EXCEPTION 'FAIL: publish dev %', o; END IF;
  o := public.rconfig_api(t_read, 'get_published_snapshot', jsonb_build_object('app_id', b, 'target_environment', 'dev'));
  IF (o #>> '{data,version}')::int <> 1 OR jsonb_array_length(o #> '{data,parameters}') <> 1 THEN RAISE EXCEPTION 'FAIL: snapshot %', o; END IF;
  IF EXISTS (SELECT 1 FROM public.config_version WHERE app_id = b AND environment = 'prod') THEN RAISE EXCEPTION 'FAIL: publishing dev published prod'; END IF;

  RAISE NOTICE 'PASS: CRUD ops write drafts only; permissions + scope hold; export/import round-trips; dry run writes nothing; merge vs replace; environments separate; snapshot per environment';
END $$;
ROLLBACK;
