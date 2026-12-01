-- 031 — audit log (rconfig-firebase-parity / 08 T1).
--
-- Every mutation of an app's configuration is recorded with who did it, through what, and the
-- before/after rows — what Firebase's change history answers, and what `config_version.published_by`
-- alone could not ("who changed the default yesterday, before the publish?").
-- Runs in a transaction and ROLLBACKs.
BEGIN;

INSERT INTO auth.users (id, email) VALUES
  ('11111111-1111-1111-1111-1111111111ee','owner@audit.test'),
  ('11111111-1111-1111-1111-1111111111ef','stranger@audit.test');
INSERT INTO public.app (id, owner_id, slug, display_name)
VALUES ('aaaaaaaa-0000-0000-0000-0000000000ee','11111111-1111-1111-1111-1111111111ee','app-audit','App Audit');

DO $$
DECLARE
  app uuid := 'aaaaaaaa-0000-0000-0000-0000000000ee';
  owner uuid := '11111111-1111-1111-1111-1111111111ee';
  pid uuid; cid uuid; n int; r public.audit_log%ROWTYPE;
BEGIN
  -- The app row itself is audited (creation above happened as the superuser: via = system).
  SELECT count(*) INTO n FROM public.audit_log WHERE app_id = app AND table_name = 'app' AND op = 'INSERT';
  IF n <> 1 THEN RAISE EXCEPTION 'FAIL: app creation not audited (%)', n; END IF;

  -- A dashboard user: actor is auth.uid(), via is dashboard.
  PERFORM set_config('request.jwt.claims', json_build_object('sub', owner, 'role', 'authenticated')::text, true);
  INSERT INTO public.parameter (app_id, key, type, default_value) VALUES (app, 'max_uploads', 'number', '5') RETURNING id INTO pid;
  UPDATE public.parameter SET default_value = '7' WHERE id = pid;
  SELECT * INTO r FROM public.audit_log WHERE app_id = app AND table_name = 'parameter' AND op = 'UPDATE';
  IF r.actor IS DISTINCT FROM owner OR r.via <> 'dashboard' THEN
    RAISE EXCEPTION 'FAIL: dashboard edit recorded actor=% via=%', r.actor, r.via;
  END IF;
  IF r.before->>'default_value' <> '5' OR r.after->>'default_value' <> '7' THEN
    RAISE EXCEPTION 'FAIL: before/after not captured (% → %)', r.before->>'default_value', r.after->>'default_value';
  END IF;
  -- A parameter's `key` is its NAME, not a secret (032: only app_key.key is redacted). Found on the
  -- live Audit page, which read "Edited parameter" with no name.
  IF r.after->>'key' IS DISTINCT FROM 'max_uploads' THEN
    RAISE EXCEPTION 'FAIL: the parameter name was redacted from the audit row';
  END IF;

  -- An updated_at-only touch is not a change and must not flood the log.
  UPDATE public.parameter SET updated_at = now() + interval '1 minute' WHERE id = pid;
  SELECT count(*) INTO n FROM public.audit_log WHERE app_id = app AND table_name = 'parameter' AND op = 'UPDATE';
  IF n <> 1 THEN RAISE EXCEPTION 'FAIL: a timestamp-only update was audited (% rows)', n; END IF;

  -- parameter_value has no app_id column; the trigger resolves it through parameter.
  INSERT INTO public.condition (app_id, name, predicate, priority) VALUES (app, 'Android', '{"platforms":["android"]}', 1) RETURNING id INTO cid;
  INSERT INTO public.parameter_value (parameter_id, condition_id, value, priority) VALUES (pid, cid, '50', 1);
  SELECT count(*) INTO n FROM public.audit_log WHERE app_id = app AND table_name = 'parameter_value';
  IF n <> 1 THEN RAISE EXCEPTION 'FAIL: parameter_value not attributed to its app (%)', n; END IF;

  -- The API path: rconfig_api_audited sets these before delegating; the trigger records them.
  PERFORM set_config('request.jwt.claims', '{"role":"service_role"}', true);
  PERFORM set_config('rconfig.actor', owner::text, true);
  PERFORM set_config('rconfig.via', 'api:00000000-0000-0000-0000-0000000000aa', true);
  DELETE FROM public.parameter_value WHERE parameter_id = pid;
  SELECT * INTO r FROM public.audit_log WHERE app_id = app AND table_name = 'parameter_value' AND op = 'DELETE';
  IF r.actor IS DISTINCT FROM owner OR r.via <> 'api:00000000-0000-0000-0000-0000000000aa' THEN
    RAISE EXCEPTION 'FAIL: API mutation recorded actor=% via=%', r.actor, r.via;
  END IF;
  PERFORM set_config('rconfig.actor', '', true);
  PERFORM set_config('rconfig.via', '', true);

  -- Secrets never enter the log.
  INSERT INTO public.app_key (app_id, key, environment) VALUES (app, 'rck_test_AUDITSECRETSHOULDNOTLEAK00000', 'test');
  SELECT count(*) INTO n FROM public.audit_log WHERE app_id = app AND (after::text LIKE '%AUDITSECRET%' OR before::text LIKE '%AUDITSECRET%');
  IF n <> 0 THEN RAISE EXCEPTION 'FAIL: a key value was written to the audit log'; END IF;

  -- Publishing is audited too (config_version insert).
  PERFORM public.publish(app, 'audited publish');
  SELECT count(*) INTO n FROM public.audit_log WHERE app_id = app AND table_name = 'config_version' AND op = 'INSERT';
  IF n <> 1 THEN RAISE EXCEPTION 'FAIL: publish not audited'; END IF;
END $$;

-- Members read their own app's log; nobody else does; nobody writes it.
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"11111111-1111-1111-1111-1111111111ef","role":"authenticated"}', true);
DO $$
DECLARE n int;
BEGIN
  SELECT count(*) INTO n FROM public.audit_log WHERE app_id = 'aaaaaaaa-0000-0000-0000-0000000000ee';
  IF n <> 0 THEN RAISE EXCEPTION 'FAIL: a non-member read % audit rows', n; END IF;
END $$;
SELECT set_config('request.jwt.claims', '{"sub":"11111111-1111-1111-1111-1111111111ee","role":"authenticated"}', true);
DO $$
DECLARE n int;
BEGIN
  SELECT count(*) INTO n FROM public.audit_log WHERE app_id = 'aaaaaaaa-0000-0000-0000-0000000000ee';
  IF n < 5 THEN RAISE EXCEPTION 'FAIL: the owner sees only % audit rows', n; END IF;
  BEGIN
    DELETE FROM public.audit_log WHERE app_id = 'aaaaaaaa-0000-0000-0000-0000000000ee';
    GET DIAGNOSTICS n = ROW_COUNT;
    IF n > 0 THEN RAISE EXCEPTION 'FAIL: the owner deleted % audit rows', n; END IF;
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  RAISE NOTICE 'PASS: mutations audited with actor/via/before/after; timestamp-only noise skipped; secrets redacted; members-only read; append-only';
END $$;
ROLLBACK;
