-- 048 — server-side remote config, end to end.
--
-- 1. SERVER-ONLY PARAMETERS. Firebase keeps a separate server template so backend values (prompts,
--    thresholds, partner ids) never reach phones. Here a parameter carries `server_only`: it is
--    published into the snapshot like any other, the server SDK evaluates it, and the device path
--    (resolve_parameters → /v1-configs, preview_for_device) never serves it.
-- 2. THE SNAPSHOT A BACKEND EVALUATES NOW CARRIES EXPERIMENTS. get_published_snapshot returned
--    parameters only, so a backend and a device disagreed for every key a running experiment
--    overrides. It now also returns the published experiments and the live bandit weights — the
--    same inputs /v1-configs' applyExperiments reads.
-- 3. The admin API (create/update/list/export/import) reads and writes `server_only`.

ALTER TABLE public.parameter ADD COLUMN IF NOT EXISTS server_only boolean NOT NULL DEFAULT false;

CREATE OR REPLACE FUNCTION public.parameter_snapshot(p_app uuid, p_env text DEFAULT 'prod'::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE v jsonb;
BEGIN
    IF auth.role() IS DISTINCT FROM 'service_role' AND NOT public.is_app_member(p_app) THEN
        RAISE EXCEPTION 'not authorised to read app %', p_app USING ERRCODE = '42501';
    END IF;
    SELECT COALESCE(jsonb_agg(
             jsonb_build_object(
               'key', p.key, 'type', p.type, 'default_value', p.default_value,
               'description', p.description, 'group', p.group_name,
               'overrides', COALESCE((
                  SELECT jsonb_agg(jsonb_build_object(
                           'priority', pv.priority, 'value', pv.value,
                           'condition', jsonb_build_object('id', c.id, 'name', c.name, 'predicate', c.predicate)
                         ) ORDER BY pv.priority)
                    FROM public.parameter_value pv JOIN public.condition c ON c.id = pv.condition_id
                   WHERE pv.parameter_id = p.id), '[]'::jsonb)
             -- Only when set, so every snapshot published before 048 keeps its exact shape.
             ) || CASE WHEN p.server_only THEN '{"server_only":true}'::jsonb ELSE '{}'::jsonb END
             ORDER BY p.key), '[]'::jsonb)
      INTO v
      FROM public.parameter p
     WHERE p.app_id = p_app AND p.environment = p_env;
    RETURN v;
END $function$;

CREATE OR REPLACE FUNCTION public.resolve_parameters(p_app uuid, p_audience jsonb, p_env text DEFAULT 'prod'::text)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT COALESCE(jsonb_object_agg(p->>'key', COALESCE(ov.value, p->'default_value')), '{}'::jsonb)
    FROM (SELECT parameters FROM public.config_version
           WHERE app_id = p_app AND environment = p_env ORDER BY version DESC LIMIT 1) v
   CROSS JOIN LATERAL jsonb_array_elements(v.parameters) p
    -- The device path: a server-only parameter is never served to an app (048).
    LEFT JOIN LATERAL (
      SELECT o->'value' AS value
        FROM jsonb_array_elements(p->'overrides') o
       WHERE public.condition_matches(
               o->'condition'->'predicate',
               COALESCE(p_audience, '{}'::jsonb) || jsonb_build_object('bucket_seed', p_app::text || ':' || (p->>'key')))
       ORDER BY (o->>'priority')::int
       LIMIT 1
    ) ov ON true
   WHERE NOT COALESCE((p->>'server_only')::boolean, false);
$function$;

CREATE OR REPLACE FUNCTION public.rconfig_template_export(p_app uuid, p_env text)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT jsonb_build_object(
    'schema', 'rconfig-template/1',
    'parameters', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
               'key', p.key, 'type', p.type, 'description', p.description, 'group', p.group_name,
               'default', p.default_value,
               'values', coalesce((SELECT jsonb_agg(jsonb_build_object('condition', c.name, 'value', v.value, 'priority', v.priority)
                                                     ORDER BY v.priority, c.name)
                                     FROM public.parameter_value v JOIN public.condition c ON c.id = v.condition_id
                                    WHERE v.parameter_id = p.id), '[]'::jsonb))
             || CASE WHEN p.server_only THEN '{"server_only":true}'::jsonb ELSE '{}'::jsonb END
             ORDER BY p.key)
        FROM public.parameter p WHERE p.app_id = p_app AND p.environment = p_env), '[]'::jsonb),
    'conditions', coalesce((
      SELECT jsonb_agg(jsonb_build_object('name', c.name, 'predicate', c.predicate, 'priority', c.priority)
                       ORDER BY c.priority NULLS LAST, c.name)
        FROM public.condition c WHERE c.app_id = p_app AND c.environment = p_env), '[]'::jsonb),
    'configs', coalesce((
      SELECT jsonb_agg(to_jsonb(x) - 'id' - 'app_id' - 'created_at' - 'updated_at' - 'environment' ORDER BY x.created_at)
        FROM public.config x WHERE x.app_id = p_app AND x.environment = p_env), '[]'::jsonb))
$function$;

CREATE OR REPLACE FUNCTION public.rconfig_api_crud(p_token_id uuid, p_user uuid, p_scoped boolean, p_app uuid, p_env text, p_op text, p_args jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions', 'pg_temp'
AS $function$
DECLARE
  v_app  uuid;
  v_id   uuid;
  v_cid  uuid;
  v_n    int;
  v_tpl  jsonb;
  v_mode text;
  v_dry  boolean;
  v_c    int := 0;  -- created
  v_u    int := 0;  -- updated
  v_d    int := 0;  -- deleted
  v_p    jsonb;
  v_v    jsonb;
BEGIN
  -- ── ops naming a PARAMETER: resolve and scope-check its app (as explain_parameter does) ──
  IF p_op IN ('update_parameter', 'delete_parameter', 'update_override', 'delete_override') THEN
    v_id := nullif(p_args ->> 'parameter_id', '')::uuid;
    SELECT app_id INTO v_app FROM public.parameter WHERE id = v_id;
    IF v_app IS NULL OR NOT EXISTS (SELECT 1 FROM public.access_token_apps(p_token_id, p_user, p_scoped) WHERE app_id = v_app) THEN
      RETURN jsonb_build_object('error', 'no such parameter');
    END IF;
  ELSIF p_op IN ('update_condition', 'delete_condition') THEN
    v_cid := nullif(p_args ->> 'condition_id', '')::uuid;
    SELECT app_id INTO v_app FROM public.condition WHERE id = v_cid;
    IF v_app IS NULL OR NOT EXISTS (SELECT 1 FROM public.access_token_apps(p_token_id, p_user, p_scoped) WHERE app_id = v_app) THEN
      RETURN jsonb_build_object('error', 'no such condition');
    END IF;
  ELSIF p_app IS NULL THEN
    RETURN jsonb_build_object('error', format('%s needs app_id', p_op));
  END IF;
  BEGIN
    IF p_op = 'update_parameter' THEN
      UPDATE public.parameter SET
        type          = coalesce(p_args ->> 'type', type),
        default_value = CASE WHEN p_args ? 'default_value' THEN p_args -> 'default_value' ELSE default_value END,
        description   = CASE WHEN p_args ? 'description' THEN p_args ->> 'description' ELSE description END,
        group_name    = CASE WHEN p_args ? 'group' THEN nullif(p_args ->> 'group', '') ELSE group_name END,
        server_only   = CASE WHEN p_args ? 'server_only' THEN (p_args ->> 'server_only')::boolean ELSE server_only END,
        updated_at    = now()
       WHERE id = v_id;
      RETURN jsonb_build_object('data', jsonb_build_object('id', v_id));
    ELSIF p_op = 'delete_parameter' THEN
      DELETE FROM public.parameter WHERE id = v_id;
      RETURN jsonb_build_object('data', jsonb_build_object('deleted', v_id));
    ELSIF p_op = 'update_condition' THEN
      UPDATE public.condition SET
        name       = coalesce(p_args ->> 'name', name),
        predicate  = CASE WHEN p_args ? 'predicate' THEN p_args -> 'predicate' ELSE predicate END,
        priority   = CASE WHEN p_args ? 'priority' THEN (p_args ->> 'priority')::int ELSE priority END,
        updated_at = now()
       WHERE id = v_cid;
      RETURN jsonb_build_object('data', jsonb_build_object('id', v_cid));
    ELSIF p_op = 'delete_condition' THEN
      SELECT count(*) INTO v_n FROM public.parameter_value WHERE condition_id = v_cid;
      IF v_n > 0 AND NOT coalesce((p_args ->> 'cascade')::boolean, false) THEN
        RETURN jsonb_build_object('error', format(
          'this condition is used by %s override(s); pass "cascade": true to delete them with it', v_n));
      END IF;
      DELETE FROM public.condition WHERE id = v_cid;  -- overrides go with it (FK cascade)
      RETURN jsonb_build_object('data', jsonb_build_object('deleted', v_cid, 'overrides_deleted', v_n));
    ELSIF p_op IN ('update_override', 'delete_override') THEN
      v_cid := nullif(p_args ->> 'condition_id', '')::uuid;
      IF p_op = 'update_override' THEN
        UPDATE public.parameter_value SET
          value    = CASE WHEN p_args ? 'value' THEN p_args -> 'value' ELSE value END,
          priority = CASE WHEN p_args ? 'priority' THEN (p_args ->> 'priority')::int ELSE priority END
         WHERE parameter_id = v_id AND condition_id = v_cid;
      ELSE
        DELETE FROM public.parameter_value WHERE parameter_id = v_id AND condition_id = v_cid;
      END IF;
      GET DIAGNOSTICS v_n = ROW_COUNT;
      IF v_n = 0 THEN RETURN jsonb_build_object('error', 'that condition does not override this parameter'); END IF;
      RETURN jsonb_build_object('data', jsonb_build_object('ok', true));
    ELSIF p_op = 'export_template' THEN
      RETURN jsonb_build_object('data', public.rconfig_template_export(p_app, p_env));
    ELSIF p_op = 'get_published_snapshot' THEN
      RETURN jsonb_build_object('data', (
        SELECT jsonb_build_object('version', v.version, 'published_at', v.published_at, 'environment', v.environment,
                                  'parameters', v.parameters, 'configs', v.content,
                                  -- 048: what applyExperiments needs — the published experiments and the live
                                  -- bandit weights (variant id → weight), machine-written like the clock.
                                  'experiments', coalesce(v.experiments, '[]'::jsonb),
                                  'allocations', coalesce((
                                    SELECT jsonb_object_agg(a.variant_id::text, a.weight)
                                      FROM public.experiment_allocation a
                                     WHERE a.variant_id::text IN (SELECT vr ->> 'id' FROM jsonb_array_elements(coalesce(v.experiments, '[]'::jsonb)) e,
                                                                         jsonb_array_elements(e -> 'variants') vr)), '{}'::jsonb))
          FROM public.config_version v WHERE v.app_id = p_app AND v.environment = p_env
         ORDER BY v.version DESC LIMIT 1));
    ELSIF p_op = 'import_template' THEN
      v_tpl  := p_args -> 'template';
      v_mode := coalesce(p_args ->> 'mode', 'merge');
      v_dry  := coalesce((p_args ->> 'dry_run')::boolean, false);
      IF v_tpl ->> 'schema' IS DISTINCT FROM 'rconfig-template/1' THEN
        RETURN jsonb_build_object('error', 'template.schema must be "rconfig-template/1"');
      END IF;
      IF v_mode NOT IN ('merge', 'replace') THEN
        RETURN jsonb_build_object('error', 'mode must be merge or replace');
      END IF;
      -- Every condition a value names must be in the template or already in the environment.
      IF EXISTS (
        SELECT 1 FROM jsonb_array_elements(coalesce(v_tpl -> 'parameters', '[]')) p,
                      jsonb_array_elements(coalesce(p -> 'values', '[]')) v
         WHERE NOT EXISTS (SELECT 1 FROM jsonb_array_elements(coalesce(v_tpl -> 'conditions', '[]')) c WHERE c ->> 'name' = v ->> 'condition')
           AND (v_mode = 'replace' OR NOT EXISTS (SELECT 1 FROM public.condition c WHERE c.app_id = p_app AND c.environment = p_env AND c.name = v ->> 'condition'))
      ) THEN
        RETURN jsonb_build_object('error', 'a parameter value names a condition the template does not define');
      END IF;
      -- Counts first (so dry_run and the real run report the same numbers).
      SELECT count(*) FILTER (WHERE NOT EXISTS (SELECT 1 FROM public.condition c WHERE c.app_id = p_app AND c.environment = p_env AND c.name = t ->> 'name')),
             count(*) FILTER (WHERE EXISTS (SELECT 1 FROM public.condition c WHERE c.app_id = p_app AND c.environment = p_env AND c.name = t ->> 'name'))
        INTO v_c, v_u FROM jsonb_array_elements(coalesce(v_tpl -> 'conditions', '[]')) t;
      SELECT v_c + count(*) FILTER (WHERE NOT EXISTS (SELECT 1 FROM public.parameter x WHERE x.app_id = p_app AND x.environment = p_env AND x.key = t ->> 'key')),
             v_u + count(*) FILTER (WHERE EXISTS (SELECT 1 FROM public.parameter x WHERE x.app_id = p_app AND x.environment = p_env AND x.key = t ->> 'key'))
        INTO v_c, v_u FROM jsonb_array_elements(coalesce(v_tpl -> 'parameters', '[]')) t;
      IF v_mode = 'replace' THEN
        SELECT (SELECT count(*) FROM public.parameter x WHERE x.app_id = p_app AND x.environment = p_env
                  AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(coalesce(v_tpl -> 'parameters', '[]')) t WHERE t ->> 'key' = x.key))
             + (SELECT count(*) FROM public.condition x WHERE x.app_id = p_app AND x.environment = p_env
                  AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(coalesce(v_tpl -> 'conditions', '[]')) t WHERE t ->> 'name' = x.name))
          INTO v_d;
      END IF;
      IF v_dry THEN
        RETURN jsonb_build_object('data', jsonb_build_object('create', v_c, 'update', v_u, 'delete', v_d, 'dry_run', true));
      END IF;
      IF v_mode = 'replace' THEN
        DELETE FROM public.parameter x WHERE x.app_id = p_app AND x.environment = p_env
           AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(coalesce(v_tpl -> 'parameters', '[]')) t WHERE t ->> 'key' = x.key);
        DELETE FROM public.condition x WHERE x.app_id = p_app AND x.environment = p_env
           AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(coalesce(v_tpl -> 'conditions', '[]')) t WHERE t ->> 'name' = x.name);
      END IF;
      INSERT INTO public.condition (app_id, environment, name, predicate, priority)
      SELECT p_app, p_env, t ->> 'name', t -> 'predicate', (t ->> 'priority')::int
        FROM jsonb_array_elements(coalesce(v_tpl -> 'conditions', '[]')) t
      ON CONFLICT (app_id, environment, name) DO UPDATE
        SET predicate = EXCLUDED.predicate, priority = EXCLUDED.priority, updated_at = now();
      FOR v_p IN SELECT * FROM jsonb_array_elements(coalesce(v_tpl -> 'parameters', '[]')) LOOP
        INSERT INTO public.parameter (app_id, environment, key, type, default_value, description, group_name, server_only)
        VALUES (p_app, p_env, v_p ->> 'key', v_p ->> 'type', v_p -> 'default', v_p ->> 'description', nullif(v_p ->> 'group', ''),
                coalesce((v_p ->> 'server_only')::boolean, false))
        ON CONFLICT (app_id, environment, key) DO UPDATE
          SET type = EXCLUDED.type, default_value = EXCLUDED.default_value, description = EXCLUDED.description,
              group_name = EXCLUDED.group_name, server_only = EXCLUDED.server_only, updated_at = now()
        RETURNING id INTO v_id;
        -- A parameter's values are the template's, exactly.
        DELETE FROM public.parameter_value WHERE parameter_id = v_id;
        INSERT INTO public.parameter_value (parameter_id, condition_id, value, priority)
        SELECT v_id, c.id, v -> 'value', (v ->> 'priority')::int
          FROM jsonb_array_elements(coalesce(v_p -> 'values', '[]')) v
          JOIN public.condition c ON c.app_id = p_app AND c.environment = p_env AND c.name = v ->> 'condition';
      END LOOP;
      RETURN jsonb_build_object('data', jsonb_build_object('create', v_c, 'update', v_u, 'delete', v_d, 'dry_run', false)
        || CASE WHEN jsonb_array_length(coalesce(v_tpl -> 'configs', '[]')) > 0
                THEN jsonb_build_object('configs_not_imported', jsonb_array_length(v_tpl -> 'configs')) ELSE '{}'::jsonb END);
    END IF;
  EXCEPTION
    WHEN unique_violation THEN RETURN jsonb_build_object('error', 'that name or key is already used in this app and environment');
    WHEN check_violation  THEN RETURN jsonb_build_object('error', format('rejected: %s', SQLERRM));
    WHEN not_null_violation OR invalid_text_representation THEN RETURN jsonb_build_object('error', format('invalid input: %s', SQLERRM));
  END;
  RETURN jsonb_build_object('error', format('operation %s is not implemented', p_op));
END $function$;

CREATE OR REPLACE FUNCTION public.rconfig_api(p_token text, p_op text, p_args jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
DECLARE
  v_tok    record;
  v_app    uuid;
  v_need   text;
  v_data   jsonb;
  v_int    int;
  v_id     uuid;
  v_key    text;
  v_rows   jsonb;
  v_plat   text;
  v_env    text;
  v_envs   text[];
  v_one    text;
  v_ack    boolean;
  -- 037: the draft environment an op reads or writes (dev | staging | prod), default prod. Named
  -- target_environment because `environment` already means a KEY's kind (live | test) in issue_key,
  -- and because app_key.target_environment is the same idea: which drafts a key serves.
  v_tgt    text := coalesce(nullif(p_args ->> 'target_environment', ''), 'prod');
BEGIN
  -- ── 1. AUTHENTICATE ───────────────────────────────────────────────────────────
  -- One error shape for unknown, malformed, revoked and expired alike. Distinguishing them
  -- would make this function an oracle for probing which tokens are real.
  SELECT * INTO v_tok FROM public.access_token_verify(p_token);
  IF v_tok.user_id IS NULL THEN
    RETURN jsonb_build_object('error', 'the access token is not valid');
  END IF;
  -- ── 2. AUTHORIZE ──────────────────────────────────────────────────────────────
  -- The permission each operation needs. Deliberately a lookup rather than a check inside each
  -- branch: an operation missing from this CASE falls to ELSE and is REFUSED, so forgetting to
  -- classify a new operation fails closed.
  v_need := CASE p_op
    WHEN 'list_apps'          THEN 'read'
    WHEN 'list_parameters'    THEN 'read'
    WHEN 'list_conditions'    THEN 'read'
    WHEN 'list_versions'      THEN 'read'
    WHEN 'preview_for_device' THEN 'read'
    WHEN 'explain_parameter'  THEN 'read'
    WHEN 'onboard_app'        THEN 'write'
    WHEN 'issue_key'          THEN 'write'
    WHEN 'list_keys'          THEN 'read'
    WHEN 'revoke_key'         THEN 'write'
    WHEN 'list_configs'       THEN 'read'
    WHEN 'create_config'      THEN 'write'
    WHEN 'update_config'      THEN 'write'
    WHEN 'create_parameter'   THEN 'write'
    WHEN 'create_condition'   THEN 'write'
    WHEN 'add_override'       THEN 'write'
    WHEN 'publish'            THEN 'publish'
    WHEN 'rollback'           THEN 'publish'
    -- 037 (rconfig_api_crud)
    WHEN 'update_parameter'       THEN 'write'
    WHEN 'delete_parameter'       THEN 'write'
    WHEN 'update_condition'       THEN 'write'
    WHEN 'delete_condition'       THEN 'write'
    WHEN 'update_override'        THEN 'write'
    WHEN 'delete_override'        THEN 'write'
    WHEN 'import_template'        THEN 'write'
    WHEN 'export_template'        THEN 'read'
    WHEN 'get_published_snapshot' THEN 'read'
    ELSE NULL
  END;
  IF v_need IS NULL THEN
    -- Reached only by an AUTHENTICATED caller: an invalid token was already turned away above,
    -- so this cannot be used to enumerate which operations exist.
    RETURN jsonb_build_object('error', format('unknown operation: %s', p_op));
  END IF;
  IF NOT (v_tok.permissions @> ARRAY[v_need]) THEN
    RETURN jsonb_build_object('error', format(
      'this access token needs the ''%s'' permission. It has: %s',
      v_need, coalesce(array_to_string(v_tok.permissions, ', '), 'none')));
  END IF;
  -- App scope. Checked here, once, for every operation that names an app — rather than inside
  -- each branch, where one omission is a hole.
  v_app := nullif(p_args ->> 'app_id','')::uuid;
  IF v_app IS NOT NULL THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.access_token_apps(v_tok.token_id, v_tok.user_id, v_tok.app_ids IS NOT NULL)
       WHERE app_id = v_app
    ) THEN
      RETURN jsonb_build_object('error', format(
        'app %s is not in this token''s scope, or its owner is not a member of it', v_app));
    END IF;
  END IF;
  IF v_tgt NOT IN ('dev', 'staging', 'prod') THEN
    RETURN jsonb_build_object('error', format('environment must be dev, staging or prod, not %s', v_tgt));
  END IF;
  -- ── 3. DISPATCH ───────────────────────────────────────────────────────────────
  IF p_op IN ('update_parameter', 'delete_parameter', 'update_condition', 'delete_condition',
              'update_override', 'delete_override', 'import_template', 'export_template',
              'get_published_snapshot') THEN
    -- Authenticated, permission-checked and app-scoped above; the ops that name a parameter or a
    -- condition re-check the owning app's scope inside, as explain_parameter does here.
    RETURN public.rconfig_api_crud(v_tok.token_id, v_tok.user_id, v_tok.app_ids IS NOT NULL, v_app, v_tgt, p_op, p_args);
  ELSIF p_op = 'list_apps' THEN
    SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY x.created_at DESC), '[]'::jsonb) INTO v_data
      FROM (SELECT a.id, a.slug, a.display_name, a.platforms, a.created_at
              FROM public.app a
              JOIN public.access_token_apps(v_tok.token_id, v_tok.user_id, v_tok.app_ids IS NOT NULL) s
                ON s.app_id = a.id) x;
    RETURN jsonb_build_object('data', v_data);
  ELSIF p_op = 'list_parameters' THEN
    SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY x.key), '[]'::jsonb) INTO v_data
      FROM (SELECT p.id, p.key, p.type, p.default_value, p.description, p.server_only,
                   (SELECT count(*) FROM public.parameter_value pv WHERE pv.parameter_id = p.id) AS override_count
              FROM public.parameter p WHERE p.app_id = v_app AND p.environment = v_tgt) x;
    RETURN jsonb_build_object('data', v_data);
  ELSIF p_op = 'list_conditions' THEN
    SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY x.priority), '[]'::jsonb) INTO v_data
      FROM (SELECT c.id, c.name, c.predicate, c.priority,
                   (SELECT count(*) FROM public.parameter_value pv WHERE pv.condition_id = c.id) AS used_by
              FROM public.condition c WHERE c.app_id = v_app AND c.environment = v_tgt) x;
    RETURN jsonb_build_object('data', v_data);
  ELSIF p_op = 'list_versions' THEN
    SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY x.version DESC), '[]'::jsonb) INTO v_data
      FROM (SELECT v.version, v.published_at, v.published_by, v.rolled_back_from
              FROM public.config_version v WHERE v.app_id = v_app AND v.environment = v_tgt) x;
    RETURN jsonb_build_object('data', v_data);
  ELSIF p_op = 'preview_for_device' THEN
    RETURN jsonb_build_object('data', public.resolve_parameters(v_app, p_args -> 'audience', v_tgt));
  ELSIF p_op = 'explain_parameter' THEN
    -- Takes a parameter id, not an app id, so the scope check above did not cover it. Resolve
    -- the owning app and check it HERE rather than trusting the caller — this is exactly the
    -- per-branch omission the funnel is designed to make unnecessary everywhere else, and the
    -- one place it genuinely cannot.
    v_id := nullif(p_args ->> 'parameter_id','')::uuid;
    SELECT p.app_id INTO v_app FROM public.parameter p WHERE p.id = v_id;
    IF v_app IS NULL THEN
      RETURN jsonb_build_object('error', 'no such parameter');
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM public.access_token_apps(v_tok.token_id, v_tok.user_id, v_tok.app_ids IS NOT NULL)
       WHERE app_id = v_app
    ) THEN
      -- Same message as an unreachable app: a caller must not learn that a parameter id is real
      -- by the shape of the refusal.
      RETURN jsonb_build_object('error', 'no such parameter');
    END IF;
    RETURN jsonb_build_object('data', public.resolve_parameter_explain(v_id, p_args -> 'audience'));
  ELSIF p_op = 'onboard_app' THEN
    IF v_tok.app_ids IS NOT NULL THEN
      RETURN jsonb_build_object('error',
        'this access token is scoped to specific apps, so it cannot register a new one');
    END IF;
    v_key := lower(regexp_replace(trim(p_args ->> 'display_name'), '[^a-zA-Z0-9]+', '-', 'g'));
    v_key := trim(both '-' from v_key);
    IF v_key = '' THEN
      RETURN jsonb_build_object('error', 'display_name has no letters or digits to build a slug from');
    END IF;
    IF jsonb_array_length(coalesce(p_args -> 'platforms','[]'::jsonb)) = 0 THEN
      RETURN jsonb_build_object('error', 'at least one platform is required');
    END IF;
    BEGIN
      INSERT INTO public.app (owner_id, slug, display_name, platforms)
      VALUES (v_tok.user_id, v_key, trim(p_args ->> 'display_name'),
              ARRAY(SELECT jsonb_array_elements_text(p_args -> 'platforms')))
      RETURNING id INTO v_id;
    EXCEPTION WHEN unique_violation THEN
      RETURN jsonb_build_object('error', format('an app with slug "%s" already exists for this owner', v_key));
    END;
    INSERT INTO public.app_member (app_id, user_id, role) VALUES (v_id, v_tok.user_id, 'owner')
      ON CONFLICT (app_id, user_id) DO NOTHING;
    -- TWO keys for the whole app — one live, one test — not two per platform.
    --
    -- A Kotlin Multiplatform app is ONE application that happens to run on five targets. Minting
    -- a key per target made an eight-row Keys page for a single app, forced every host to carry
    -- a different literal, and made "which key is this build" a question an integrator had to
    -- answer per target. `app_key.platform` already treats NULL as "any" in
    -- `_shared/identity.ts`, so the platform-agnostic key needed no new column — only for the
    -- minting path to stop insisting on one.
    --
    -- The live/test split STAYS, because it is not cosmetic: a test key carries
    -- `attestation_policy = off`, and Play Integrity rejects sideloaded and debug builds. One
    -- key for both would mean either no attestation in production or no debug builds at all.
    v_rows := '[]'::jsonb;
    FOREACH v_env IN ARRAY ARRAY['live','test'] LOOP
      v_key := public.generate_publishable_key(v_env);
      INSERT INTO public.app_key (app_id, key, label, environment, platform, bundle_id, cert_digests, attestation_policy)
      VALUES (v_id, v_key, v_env, v_env, NULL, trim(p_args ->> 'bundle_id'),
              -- Digests ride on the shared key. They are enforced only for callers asserting
              -- android (see identity.ts); on a shared key an unconditional check would reject
              -- every iOS, desktop and web caller, which is the one way this change could break
              -- a working app.
              ARRAY(SELECT jsonb_array_elements_text(coalesce(p_args -> 'cert_digests','[]'::jsonb))),
              CASE WHEN v_env = 'test' THEN 'off' ELSE 'preferred' END);
      v_rows := v_rows || jsonb_build_object('platform', NULL, 'environment', v_env, 'key', v_key);
    END LOOP;
    RETURN jsonb_build_object('data', jsonb_build_object('app_id', v_id, 'keys', v_rows));
  ELSIF p_op = 'create_parameter' THEN
    BEGIN
      INSERT INTO public.parameter (app_id, key, type, default_value, description, group_name, environment, server_only)
      VALUES (v_app, p_args ->> 'key', p_args ->> 'type', p_args -> 'default_value', p_args ->> 'description',
              nullif(p_args ->> 'group', ''), v_tgt, coalesce((p_args ->> 'server_only')::boolean, false))
      RETURNING id INTO v_id;
    EXCEPTION WHEN unique_violation THEN
      RETURN jsonb_build_object('error', format('this app already has a parameter named "%s"', p_args ->> 'key'));
    END;
    RETURN jsonb_build_object('data', jsonb_build_object('id', v_id));
  ELSIF p_op = 'create_condition' THEN
    BEGIN
      INSERT INTO public.condition (app_id, name, predicate, priority, environment)
      VALUES (v_app, p_args ->> 'name', p_args -> 'predicate', (p_args ->> 'priority')::int, v_tgt)
      RETURNING id INTO v_id;
    EXCEPTION WHEN unique_violation THEN
      RETURN jsonb_build_object('error', format('this app already has a condition named "%s"', p_args ->> 'name'));
    END;
    RETURN jsonb_build_object('data', jsonb_build_object('id', v_id));
  ELSIF p_op = 'add_override' THEN
    -- Like explain_parameter, this names a PARAMETER rather than an app, so the scope check
    -- above did not cover it. Resolve the owning app and check it here.
    --
    -- Found by the type checker, not by review: the MCP tool's schema has no app_id field at
    -- all, so the funnel's scope check was silently skipped for the one write that can change
    -- what a targeted audience receives. A scoped token could have overridden a parameter in an
    -- app outside its scope.
    v_id := nullif(p_args ->> 'parameter_id','')::uuid;
    SELECT p.app_id INTO v_app FROM public.parameter p WHERE p.id = v_id;
    IF v_app IS NULL THEN
      RETURN jsonb_build_object('error', 'no such parameter');
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM public.access_token_apps(v_tok.token_id, v_tok.user_id, v_tok.app_ids IS NOT NULL)
       WHERE app_id = v_app
    ) THEN
      RETURN jsonb_build_object('error', 'no such parameter');
    END IF;
    -- The condition must belong to the SAME app. Without this, a caller inside one app could
    -- attach another app's condition to its parameter and silently couple the two.
    IF NOT EXISTS (
      SELECT 1 FROM public.condition c
       WHERE c.id = nullif(p_args ->> 'condition_id','')::uuid AND c.app_id = v_app
    ) THEN
      RETURN jsonb_build_object('error', 'that condition does not belong to this parameter''s app');
    END IF;
    BEGIN
      -- priority is NOT NULL with no default. Omitting it made every in-scope add_override
      -- fail — caught by the API-12 CONTROL, which exists precisely because a refusal test and
      -- a broken write are indistinguishable without one. The MCP tool already collects it.
      INSERT INTO public.parameter_value (parameter_id, condition_id, value, priority)
      VALUES ((p_args ->> 'parameter_id')::uuid, (p_args ->> 'condition_id')::uuid, p_args -> 'value',
              coalesce((p_args ->> 'priority')::int,
                       (SELECT c.priority FROM public.condition c
                         WHERE c.id = (p_args ->> 'condition_id')::uuid)));
    EXCEPTION WHEN unique_violation THEN
      RETURN jsonb_build_object('error',
        'that condition already overrides this parameter. Remove the existing override first.');
    END;
    RETURN jsonb_build_object('data', jsonb_build_object('ok', true));
  ELSIF p_op = 'issue_key' THEN
    -- Give an app that ALREADY EXISTS a key for a platform it does not have yet.
    --
    -- Before this op there was no way to do that. `onboard_app` is the only other op that mints
    -- keys and it refuses a slug it has seen before ('an app with slug "..." already exists for
    -- this owner'), so shipping an iOS build of an app registered as Android-only meant a direct
    -- database write. Reusing the Android key was never an alternative: `app_key.platform` is a
    -- constraint rather than a hint, and `_shared/identity.ts` answers a mismatch with 403
    -- `platform_mismatch`.
    --
    -- No app-scope check here. `app_id` was checked against the token's scope at step 2, which
    -- is the entire reason the funnel exists — this branch cannot forget to do it.
    IF v_app IS NULL THEN
      RETURN jsonb_build_object('error', 'issue_key needs an app_id');
    END IF;
    -- Platform is now OPTIONAL and absent means EVERY platform, which is the normal case for a
    -- Kotlin Multiplatform app. Pinning remains available for the genuine exception — a
    -- white-label build shipped from a different bundle id, say — but it is no longer the shape
    -- the common path is forced through.
    v_plat := nullif(p_args ->> 'platform','');
    IF v_plat IS NOT NULL AND v_plat NOT IN ('android','ios','desktop','web','wasm') THEN
      -- Named rather than left to the table's CHECK: a bare constraint violation surfaces to
      -- the operator as a 500 from the edge function with nothing actionable in it.
      RETURN jsonb_build_object('error',
        'platform must be one of android, ios, desktop, web, wasm — or omitted for all of them');
    END IF;
    v_env := nullif(p_args ->> 'environment','');
    IF v_env IS NOT NULL AND v_env NOT IN ('live','test') THEN
      RETURN jsonb_build_object('error', 'environment must be live or test');
    END IF;
    -- Minting a second key for a platform that already has a working one is far more often the
    -- same call made twice than a rotation meant on purpose, so it is refused by default. The
    -- existing key is quoted back: publishable keys are public, so there is nothing to leak, and
    -- an operator who did mean to rotate needs to see which key they are adding alongside.
    IF NOT coalesce((p_args ->> 'rotate')::boolean, false) THEN
      SELECT k.key, k.environment INTO v_key, v_one
        FROM public.app_key k
       WHERE k.app_id = v_app AND k.platform IS NOT DISTINCT FROM v_plat
         AND (v_env IS NULL OR k.environment = v_env)
         AND k.revoked_at IS NULL
       ORDER BY k.created_at
       LIMIT 1;
      IF v_key IS NOT NULL THEN
        RETURN jsonb_build_object('error', format(
          'this app already has an active %s %s key (%s). Name an "environment" to issue only '
          || 'the one it is missing, or pass "rotate": true to issue another alongside it.',
          coalesce(v_plat, 'all-platform'), v_one, v_key));
      END IF;
    END IF;
    -- Both environments by default, which is what `onboard_app` does per platform. A caller
    -- that names one gets only that one.
    v_envs := CASE WHEN v_env IS NULL THEN ARRAY['live','test'] ELSE ARRAY[v_env] END;
    v_rows := '[]'::jsonb;
    FOREACH v_one IN ARRAY v_envs LOOP
      v_key := public.generate_publishable_key(v_one);
      INSERT INTO public.app_key
        (app_id, key, label, environment, platform, bundle_id, cert_digests, attestation_policy, target_environment)
      VALUES (
        v_app, v_key, coalesce(v_plat || ' ', '') || v_one, v_one, v_plat,
        -- The bundle id belongs to the APP — `onboard_app` writes one value to every key it
        -- mints — so inheriting it keeps the common call to two arguments. An explicit value
        -- still wins, for a platform that genuinely ships under a different identifier.
        coalesce(
          nullif(p_args ->> 'bundle_id',''),
          (SELECT k.bundle_id FROM public.app_key k
            WHERE k.app_id = v_app AND k.bundle_id IS NOT NULL
            ORDER BY k.created_at LIMIT 1)),
        -- An all-platform key carries digests too; identity.ts applies them only to callers
        -- asserting android.
        CASE WHEN v_plat IS NULL OR v_plat = 'android'
             THEN ARRAY(SELECT jsonb_array_elements_text(coalesce(p_args -> 'cert_digests','[]'::jsonb)))
             ELSE ARRAY[]::text[] END,
        -- Same posture as onboarding: a test key skips attestation so a debug build works, a
        -- live key prefers it. 'required' is never set here — that is a deliberate decision an
        -- operator makes later, not a default that silently locks out their own first build.
        CASE WHEN v_one = 'test' THEN 'off' ELSE 'preferred' END,
        v_tgt);
      v_rows := v_rows || jsonb_build_object('platform', v_plat, 'environment', v_one, 'key', v_key);
    END LOOP;
    -- Keep `app.platforms` honest. `list_apps` and the dashboard read it, so an app serving an
    -- iOS key while still describing itself as Android-only is a row that contradicts itself.
    -- Only a PINNED key says anything new about which platforms the app ships on; an
    -- all-platform key makes no such claim and must not invent one.
    IF v_plat IS NOT NULL THEN
      UPDATE public.app
         SET platforms = array_append(platforms, v_plat), updated_at = now()
       WHERE id = v_app AND NOT (platforms @> ARRAY[v_plat]);
    END IF;
    RETURN jsonb_build_object('data', jsonb_build_object('app_id', v_app, 'keys', v_rows));
  ELSIF p_op = 'list_configs' THEN
    SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY x.template_id), '[]'::jsonb) INTO v_data
      FROM (SELECT c.id, c.template_id, c.display, c.is_enabled, c.priority,
                   c.screens, c.platforms, c.payload
              FROM public.config c WHERE c.app_id = v_app) x;
    RETURN jsonb_build_object('data', v_data);
  ELSIF p_op = 'create_config' THEN
    IF v_app IS NULL THEN
      RETURN jsonb_build_object('error', 'create_config needs an app_id');
    END IF;
    v_key := nullif(p_args ->> 'template_id','');
    IF v_key IS NULL THEN
      RETURN jsonb_build_object('error', 'create_config needs a template_id');
    END IF;
    -- A custom template belongs to ONE app; a builtin is global. Reading both through the same
    -- predicate is what stops an app instantiating another tenant's private template.
    SELECT t.default_payload, t.allowed_displays[1], t.requires_ack
      INTO v_data, v_one, v_ack
      FROM public.template t
     WHERE t.id = v_key AND (t.is_builtin OR t.app_id = v_app);
    IF NOT FOUND THEN
      RETURN jsonb_build_object('error',
        format('no template named "%s" is available to this app', v_key));
    END IF;
    -- The caller's payload, else the template's default. COPIED, never referenced: editing a
    -- template later must not rewrite live content under every app that instantiated it.
    v_data := coalesce(p_args -> 'payload', v_data);
    IF v_data IS NULL THEN
      RETURN jsonb_build_object('error',
        format('template "%s" carries no default payload, so one must be supplied', v_key));
    END IF;
    v_one := coalesce(nullif(p_args ->> 'display',''), v_one);
    BEGIN
      -- `is_enabled` is deliberately absent: the column defaults FALSE and this op does not
      -- offer to override it. A config created live is a message shown to real users by a
      -- call that was only meant to author one.
      -- `is_dismissible` is DERIVED, not defaulted. The column defaults TRUE while the
      -- coherence trigger refuses a dismissible config on a requires_ack template, so a
      -- create that simply omits it cannot author `policy_update` at all — one of the
      -- fifteen builtins, unreachable through its own API. The operator can still override.
      -- Caps: the caller's, else an overlay's 1 impression / 24 h, else — for an inline native
      -- ad, which stays in its slot — unlimited and no cooldown (046). The table defaults alone
      -- made an API-authored ad show once a day.
      INSERT INTO public.config (app_id, template_id, payload, display, is_dismissible,
                                 screens, platforms, priority, max_impressions, cooldown_hours)
      VALUES (v_app, v_key, v_data, v_one,
              coalesce((p_args ->> 'is_dismissible')::boolean, NOT v_ack),
              ARRAY(SELECT jsonb_array_elements_text(coalesce(p_args -> 'screens','[]'::jsonb))),
              ARRAY(SELECT jsonb_array_elements_text(coalesce(p_args -> 'platforms','[]'::jsonb))),
              coalesce((p_args ->> 'priority')::int, 0),
              coalesce((p_args ->> 'max_impressions')::int, CASE WHEN v_one = 'inline' THEN 0 ELSE 1 END),
              coalesce((p_args ->> 'cooldown_hours')::int, CASE WHEN v_one = 'inline' THEN 0 ELSE 24 END))
      RETURNING id INTO v_id;
    EXCEPTION
      -- The coherence trigger raises for a disallowed display or a payload that fails its
      -- schema. Passing its message through is the point: "display banner not allowed for
      -- template paywall_upsell" tells the operator exactly what to change, where a generic
      -- failure sends them to the logs.
      WHEN raise_exception OR check_violation THEN
        RETURN jsonb_build_object('error', SQLERRM);
    END;
    RETURN jsonb_build_object('data', jsonb_build_object('id', v_id, 'is_enabled', false));
  ELSIF p_op = 'update_config' THEN
    v_id := nullif(p_args ->> 'config_id','')::uuid;
    IF v_id IS NULL THEN
      RETURN jsonb_build_object('error', 'update_config needs a config_id');
    END IF;
    -- Names a CONFIG, not an app, so step 2's scope check did not cover it — the same gap
    -- explain_parameter has, handled the same way. The refusal is identical for "does not
    -- exist" and "not yours", so a caller cannot probe for real config ids.
    SELECT c.app_id INTO v_app FROM public.config c WHERE c.id = v_id;
    IF v_app IS NULL THEN
      RETURN jsonb_build_object('error', 'no such config');
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM public.access_token_apps(v_tok.token_id, v_tok.user_id, v_tok.app_ids IS NOT NULL)
       WHERE app_id = v_app
    ) THEN
      RETURN jsonb_build_object('error', 'no such config');
    END IF;
    BEGIN
      -- Absent key = leave alone, so a caller updating copy cannot blank targeting it never
      -- mentioned. `p_args ? 'screens'` rather than a null test, so an explicit [] can still
      -- clear a field back to "every screen".
      UPDATE public.config SET
        payload    = coalesce(p_args -> 'payload', payload),
        display    = coalesce(nullif(p_args ->> 'display',''), display),
        is_enabled = coalesce((p_args ->> 'is_enabled')::boolean, is_enabled),
        priority   = coalesce((p_args ->> 'priority')::int, priority),
        screens    = CASE WHEN p_args ? 'screens'
                          THEN ARRAY(SELECT jsonb_array_elements_text(p_args -> 'screens'))
                          ELSE screens END,
        platforms  = CASE WHEN p_args ? 'platforms'
                          THEN ARRAY(SELECT jsonb_array_elements_text(p_args -> 'platforms'))
                          ELSE platforms END
      WHERE id = v_id;
    EXCEPTION
      WHEN raise_exception OR check_violation THEN
        RETURN jsonb_build_object('error', SQLERRM);
    END;
    RETURN jsonb_build_object('data', jsonb_build_object('id', v_id));
  ELSIF p_op = 'list_keys' THEN
    -- Publishable keys are public by construction — they ship inside every client binary — so
    -- returning the key itself is not a disclosure. Without this op `revoke_key` would be
    -- unusable from the API: there would be no way to learn an id to revoke.
    SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY x.created_at), '[]'::jsonb) INTO v_data
      FROM (SELECT k.id, k.key, k.label, k.environment, k.platform, k.bundle_id,
                   k.cert_digests, k.attestation_policy, k.revoked_at, k.created_at
              FROM public.app_key k WHERE k.app_id = v_app) x;
    RETURN jsonb_build_object('data', v_data);
  ELSIF p_op = 'revoke_key' THEN
    v_id := nullif(p_args ->> 'key_id','')::uuid;
    IF v_id IS NULL THEN
      RETURN jsonb_build_object('error', 'revoke_key needs a key_id');
    END IF;
    -- Names a KEY, not an app, so step 2's scope check did not cover it — same shape as
    -- update_config. The refusal is identical for "no such key" and "not yours" so a caller
    -- cannot probe for real key ids.
    SELECT k.app_id, k.environment, k.revoked_at IS NOT NULL
      INTO v_app, v_one, v_ack
      FROM public.app_key k WHERE k.id = v_id;
    IF v_app IS NULL THEN
      RETURN jsonb_build_object('error', 'no such key');
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM public.access_token_apps(v_tok.token_id, v_tok.user_id, v_tok.app_ids IS NOT NULL)
       WHERE app_id = v_app
    ) THEN
      RETURN jsonb_build_object('error', 'no such key');
    END IF;
    -- Idempotent rather than an error: a cleanup script that re-runs should not fail on the
    -- rows it already dealt with, and "already revoked" is the state the caller asked for.
    IF v_ack THEN
      RETURN jsonb_build_object('data', jsonb_build_object('id', v_id, 'already_revoked', true));
    END IF;
    -- Revoking the LAST active key of an environment takes every client in that environment
    -- offline at once — a 403 on the next fetch for everyone, with no replacement to move to.
    -- That is almost never what someone cleaning up old keys means, and unlike most mistakes
    -- here it is felt by end users rather than by the operator. `force` is the way to say it
    -- was meant; issuing the replacement first is the way to avoid needing it.
    SELECT count(*) INTO v_int FROM public.app_key k
     WHERE k.app_id = v_app AND k.environment = v_one
       AND k.revoked_at IS NULL AND k.id <> v_id;
    IF v_int = 0 AND NOT coalesce((p_args ->> 'force')::boolean, false) THEN
      RETURN jsonb_build_object('error', format(
        'this is the only active %s key for the app — revoking it would 403 every %s client on '
        || 'its next fetch. Issue the replacement first, or pass "force": true if that is '
        || 'genuinely what you want.', v_one, v_one));
    END IF;
    UPDATE public.app_key SET revoked_at = now() WHERE id = v_id;
    RETURN jsonb_build_object('data', jsonb_build_object('id', v_id, 'revoked', true));
  ELSIF p_op = 'publish' THEN
    v_int := public.publish(v_app, p_args ->> 'description', v_tgt);
    RETURN jsonb_build_object('data', jsonb_build_object('version', v_int));
  ELSIF p_op = 'rollback' THEN
    v_int := public.rollback_to(v_app, (p_args ->> 'version')::int, v_tgt);
    RETURN jsonb_build_object('data', jsonb_build_object('version', v_int));
  END IF;
  -- Unreachable: an unclassified operation was refused at the authorize step. Present so a
  -- future operation added to the CASE but not to the dispatch cannot fall through silently.
  RETURN jsonb_build_object('error', format('operation %s is classified but not implemented', p_op));
END $function$;

CREATE OR REPLACE FUNCTION public.promote_environment(p_app uuid, p_from text, p_to text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE c record; p record; v_new uuid; n_cond int := 0; n_param int := 0; n_cfg int := 0;
BEGIN
    IF auth.role() IS DISTINCT FROM 'service_role'
       AND NOT public.has_app_role(p_app, ARRAY['owner','editor']) THEN
        RAISE EXCEPTION 'not authorised to promote app %', p_app USING ERRCODE = '42501';
    END IF;
    IF p_from = p_to OR p_from NOT IN ('dev','staging','prod') OR p_to NOT IN ('dev','staging','prod') THEN
        RAISE EXCEPTION 'cannot promote % to %', p_from, p_to USING ERRCODE = '22023';
    END IF;
    PERFORM 1 FROM public.app WHERE id = p_app FOR UPDATE;
    -- Replace, not merge: after a promotion `to`'s drafts are exactly `from`'s. Overrides go with
    -- their parameters and conditions (ON DELETE CASCADE).
    DELETE FROM public.parameter WHERE app_id = p_app AND environment = p_to;
    DELETE FROM public.condition WHERE app_id = p_app AND environment = p_to;
    DELETE FROM public.config    WHERE app_id = p_app AND environment = p_to;
    CREATE TEMP TABLE IF NOT EXISTS _promote_map (old_id uuid PRIMARY KEY, new_id uuid) ON COMMIT DROP;
    TRUNCATE _promote_map;
    FOR c IN SELECT * FROM public.condition WHERE app_id = p_app AND environment = p_from LOOP
        INSERT INTO public.condition (app_id, environment, name, predicate, priority)
        VALUES (p_app, p_to, c.name, c.predicate, c.priority) RETURNING id INTO v_new;
        INSERT INTO _promote_map VALUES (c.id, v_new);
        n_cond := n_cond + 1;
    END LOOP;
    FOR p IN SELECT * FROM public.parameter WHERE app_id = p_app AND environment = p_from LOOP
        -- 048: server_only travels with the parameter; dropping it would expose a backend value to devices.
        INSERT INTO public.parameter (app_id, environment, key, type, default_value, description, group_name, server_only)
        VALUES (p_app, p_to, p.key, p.type, p.default_value, p.description, p.group_name, p.server_only) RETURNING id INTO v_new;
        INSERT INTO public.parameter_value (parameter_id, condition_id, value, priority)
        SELECT v_new, m.new_id, pv.value, pv.priority
          FROM public.parameter_value pv JOIN _promote_map m ON m.old_id = pv.condition_id
         WHERE pv.parameter_id = p.id;
        n_param := n_param + 1;
    END LOOP;
    INSERT INTO public.config
    SELECT (jsonb_populate_record(NULL::public.config,
              to_jsonb(cf) || jsonb_build_object('id', gen_random_uuid(), 'environment', p_to,
                                                 'created_at', now(), 'updated_at', now()))).*
      FROM public.config cf WHERE cf.app_id = p_app AND cf.environment = p_from;
    GET DIAGNOSTICS n_cfg = ROW_COUNT;
    RETURN jsonb_build_object('conditions', n_cond, 'parameters', n_param, 'configs', n_cfg);
END $function$;

REVOKE EXECUTE ON FUNCTION public.rconfig_api_crud(uuid, uuid, boolean, uuid, text, text, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.rconfig_template_export(uuid, text) FROM PUBLIC, anon, authenticated;
