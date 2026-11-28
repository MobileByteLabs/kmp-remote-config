-- ============================================================
-- 034 — environments: dev / staging / prod (rconfig-firebase-parity / 08 T5).
--
-- Firebase separates environments by project; rconfig keeps one product and gives it three
-- isolated sets of drafts, published versions and SDK settings. A key targets one environment
-- (`app_key.target_environment`), so a device built with the dev key can never receive prod's
-- values, or the other way round.
--
-- NO SERVED VALUE CHANGES: every existing row and every existing key maps to `prod`, and every
-- routine's environment argument defaults to `prod`, so callers that predate this migration
-- (rconfig_api, the dashboard's current build, older SDKs) keep their exact behaviour.
--
-- promote_environment(app, from, to) REPLACES `to`'s drafts with a copy of `from`'s and publishes
-- nothing; shipping a promotion is an ordinary publish of `to`.
-- ============================================================

-- ── columns ──────────────────────────────────────────────────────────────────
DO $$
DECLARE t text;
BEGIN
    FOREACH t IN ARRAY ARRAY['config','parameter','condition','config_version','app_settings','webhook'] LOOP
        EXECUTE format('ALTER TABLE public.%I ADD COLUMN IF NOT EXISTS environment text NOT NULL DEFAULT %L', t, 'prod');
        EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT IF EXISTS %I', t, t || '_environment_known');
        EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I CHECK (environment IN (''dev'',''staging'',''prod''))', t, t || '_environment_known');
    END LOOP;
END $$;

ALTER TABLE public.app_key ADD COLUMN IF NOT EXISTS target_environment text NOT NULL DEFAULT 'prod';
ALTER TABLE public.app_key DROP CONSTRAINT IF EXISTS app_key_target_environment_known;
ALTER TABLE public.app_key ADD CONSTRAINT app_key_target_environment_known CHECK (target_environment IN ('dev','staging','prod'));

-- ── uniqueness is per environment ────────────────────────────────────────────
ALTER TABLE public.parameter      DROP CONSTRAINT IF EXISTS parameter_key_per_app;
ALTER TABLE public.parameter      ADD  CONSTRAINT parameter_key_per_app UNIQUE (app_id, environment, key);
ALTER TABLE public.condition      DROP CONSTRAINT IF EXISTS condition_name_per_app;
ALTER TABLE public.condition      ADD  CONSTRAINT condition_name_per_app UNIQUE (app_id, environment, name);
ALTER TABLE public.config_version DROP CONSTRAINT IF EXISTS config_version_unique;
ALTER TABLE public.config_version ADD  CONSTRAINT config_version_unique UNIQUE (app_id, environment, version);
DROP INDEX IF EXISTS public.config_version_app_latest;
CREATE INDEX IF NOT EXISTS config_version_app_env_latest ON public.config_version (app_id, environment, version DESC);
ALTER TABLE public.app_settings   DROP CONSTRAINT IF EXISTS app_settings_pkey;
ALTER TABLE public.app_settings   ADD  CONSTRAINT app_settings_pkey PRIMARY KEY (app_id, environment);

-- Settings for dev and staging start as copies of prod's, so a new environment behaves the way
-- the app already does until someone changes it.
INSERT INTO public.app_settings (app_id, environment, enabled, fetch_interval_seconds, cache_ttl_seconds, max_retries, backoff_base_seconds)
SELECT s.app_id, e.env, s.enabled, s.fetch_interval_seconds, s.cache_ttl_seconds, s.max_retries, s.backoff_base_seconds
  FROM public.app_settings s CROSS JOIN (VALUES ('dev'), ('staging')) e(env)
 WHERE s.environment = 'prod'
ON CONFLICT (app_id, environment) DO NOTHING;

CREATE OR REPLACE FUNCTION public.app_settings_default() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
    INSERT INTO public.app_settings (app_id, environment)
    SELECT NEW.id, e FROM unnest(ARRAY['dev','staging','prod']) e
    ON CONFLICT (app_id, environment) DO NOTHING;
    RETURN NEW;
END $$;

-- ── an override never crosses environments ───────────────────────────────────
CREATE OR REPLACE FUNCTION public.parameter_value_same_environment() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
    IF (SELECT environment FROM public.parameter WHERE id = NEW.parameter_id)
       IS DISTINCT FROM (SELECT environment FROM public.condition WHERE id = NEW.condition_id) THEN
        RAISE EXCEPTION 'an override must use a condition from its parameter''s environment' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_parameter_value_same_env ON public.parameter_value;
CREATE TRIGGER trg_parameter_value_same_env BEFORE INSERT OR UPDATE ON public.parameter_value
    FOR EACH ROW EXECUTE FUNCTION public.parameter_value_same_environment();

-- ── snapshot / publish / rollback / resolve take an environment ──────────────
DROP FUNCTION IF EXISTS public.parameter_snapshot(uuid);
CREATE FUNCTION public.parameter_snapshot(p_app uuid, p_env text DEFAULT 'prod') RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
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
             ) ORDER BY p.key), '[]'::jsonb)
      INTO v
      FROM public.parameter p
     WHERE p.app_id = p_app AND p.environment = p_env;
    RETURN v;
END $$;

DROP FUNCTION IF EXISTS public.publish(uuid, text);
CREATE FUNCTION public.publish(p_app uuid, p_description text DEFAULT NULL, p_env text DEFAULT 'prod') RETURNS int
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_next int; v_content jsonb;
BEGIN
    IF auth.role() IS DISTINCT FROM 'service_role'
       AND NOT public.has_app_role(p_app, ARRAY['owner','editor']) THEN
        RAISE EXCEPTION 'not authorised to publish app %', p_app USING ERRCODE = '42501';
    END IF;
    IF p_env NOT IN ('dev','staging','prod') THEN
        RAISE EXCEPTION 'unknown environment %', p_env USING ERRCODE = '22023';
    END IF;
    PERFORM 1 FROM public.app WHERE id = p_app FOR UPDATE;
    SELECT COALESCE(max(version), 0) + 1 INTO v_next
      FROM public.config_version WHERE app_id = p_app AND environment = p_env;
    SELECT COALESCE(jsonb_agg(
             to_jsonb(c) || jsonb_build_object('template', jsonb_build_object(
               'id', t.id, 'version', t.version, 'renders_ui', t.renders_ui,
               'requires_ack', t.requires_ack, 'min_sdk_version', t.min_sdk_version))
             ORDER BY c.priority DESC, c.id), '[]'::jsonb)
      INTO v_content
      FROM public.config c JOIN public.template t ON t.id = c.template_id
     WHERE c.app_id = p_app AND c.environment = p_env AND c.is_enabled;
    INSERT INTO public.config_version (app_id, environment, version, content, parameters, description, published_by)
    VALUES (p_app, p_env, v_next, v_content, public.parameter_snapshot(p_app, p_env),
            nullif(trim(p_description), ''), auth.uid());
    RETURN v_next;
END $$;

DROP FUNCTION IF EXISTS public.rollback_to(uuid, int);
CREATE FUNCTION public.rollback_to(p_app uuid, p_version int, p_env text DEFAULT 'prod') RETURNS int
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_next int; v_old public.config_version%ROWTYPE;
BEGIN
    IF auth.role() IS DISTINCT FROM 'service_role'
       AND NOT public.has_app_role(p_app, ARRAY['owner','editor']) THEN
        RAISE EXCEPTION 'not authorised to roll back app %', p_app USING ERRCODE = '42501';
    END IF;
    SELECT * INTO v_old FROM public.config_version WHERE app_id = p_app AND environment = p_env AND version = p_version;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'version % does not exist for app % in %', p_version, p_app, p_env;
    END IF;
    PERFORM 1 FROM public.app WHERE id = p_app FOR UPDATE;
    SELECT COALESCE(max(version), 0) + 1 INTO v_next
      FROM public.config_version WHERE app_id = p_app AND environment = p_env;
    INSERT INTO public.config_version (app_id, environment, version, content, parameters, description, published_by, rolled_back_from)
    VALUES (p_app, p_env, v_next, v_old.content, v_old.parameters, format('Rollback to v%s', p_version), auth.uid(), p_version);
    RETURN v_next;
END $$;

DROP FUNCTION IF EXISTS public.resolve_parameters(uuid, jsonb);
CREATE FUNCTION public.resolve_parameters(p_app uuid, p_audience jsonb, p_env text DEFAULT 'prod') RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT COALESCE(jsonb_object_agg(p->>'key', COALESCE(ov.value, p->'default_value')), '{}'::jsonb)
    FROM (SELECT parameters FROM public.config_version
           WHERE app_id = p_app AND environment = p_env ORDER BY version DESC LIMIT 1) v
   CROSS JOIN LATERAL jsonb_array_elements(v.parameters) p
    LEFT JOIN LATERAL (
      SELECT o->'value' AS value
        FROM jsonb_array_elements(p->'overrides') o
       WHERE public.condition_matches(
               o->'condition'->'predicate',
               COALESCE(p_audience, '{}'::jsonb) || jsonb_build_object('bucket_seed', p_app::text || ':' || (p->>'key')))
       ORDER BY (o->>'priority')::int
       LIMIT 1
    ) ov ON true;
$$;

CREATE OR REPLACE FUNCTION public.resolve_parameter_explain(p_parameter uuid, p_audience jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_param public.parameter%ROWTYPE; v_snap jsonb; v_win jsonb; v_aud jsonb;
BEGIN
    SELECT * INTO v_param FROM public.parameter WHERE id = p_parameter;
    IF NOT FOUND THEN RETURN jsonb_build_object('found', false); END IF;
    IF auth.role() IS DISTINCT FROM 'service_role' AND NOT public.is_app_member(v_param.app_id) THEN
        RAISE EXCEPTION 'not authorised to read parameter %', p_parameter USING ERRCODE = '42501';
    END IF;
    SELECT p INTO v_snap
      FROM (SELECT parameters FROM public.config_version
             WHERE app_id = v_param.app_id AND environment = v_param.environment ORDER BY version DESC LIMIT 1) v,
           jsonb_array_elements(v.parameters) p
     WHERE p->>'key' = v_param.key;
    IF v_snap IS NULL THEN
        RETURN jsonb_build_object('found', true, 'published', false, 'value', NULL,
                                  'source', 'unpublished', 'condition_id', NULL, 'condition_name', NULL);
    END IF;
    v_aud := COALESCE(p_audience, '{}'::jsonb) || jsonb_build_object('bucket_seed', v_param.app_id::text || ':' || v_param.key);
    SELECT o INTO v_win FROM jsonb_array_elements(v_snap->'overrides') o
     WHERE public.condition_matches(o->'condition'->'predicate', v_aud)
     ORDER BY (o->>'priority')::int LIMIT 1;
    IF v_win IS NULL THEN
        RETURN jsonb_build_object('found', true, 'published', true, 'value', v_snap->'default_value',
                                  'source', 'default', 'condition_id', NULL, 'condition_name', NULL);
    END IF;
    RETURN jsonb_build_object('found', true, 'published', true, 'value', v_win->'value', 'source', 'condition',
                              'condition_id', (v_win->'condition'->>'id')::uuid,
                              'condition_name', v_win->'condition'->>'name', 'priority', (v_win->>'priority')::int);
END $$;

-- ── promotion ────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.promote_environment(p_app uuid, p_from text, p_to text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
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
        INSERT INTO public.parameter (app_id, environment, key, type, default_value, description, group_name)
        VALUES (p_app, p_to, p.key, p.type, p.default_value, p.description, p.group_name) RETURNING id INTO v_new;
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
END $$;

-- ── webhooks are per environment ─────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.webhook_enqueue_version() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions, pg_temp AS $$
DECLARE v_event text := CASE WHEN NEW.rolled_back_from IS NOT NULL THEN 'rollback' ELSE 'publish' END;
        v_prev jsonb; v_changed jsonb;
BEGIN
    SELECT parameters INTO v_prev FROM public.config_version
     WHERE app_id = NEW.app_id AND environment = NEW.environment AND version < NEW.version ORDER BY version DESC LIMIT 1;
    SELECT COALESCE(jsonb_agg(k ORDER BY k), '[]'::jsonb) INTO v_changed
      FROM (SELECT COALESCE(a.k, b.k) AS k
              FROM (SELECT p->>'key' k, p - 'description' - 'group' d FROM jsonb_array_elements(NEW.parameters) p) a
              FULL JOIN (SELECT p->>'key' k, p - 'description' - 'group' d FROM jsonb_array_elements(COALESCE(v_prev, '[]')) p) b
                ON a.k = b.k
             WHERE a.d IS DISTINCT FROM b.d) x;
    INSERT INTO public.webhook_delivery (webhook_id, event, payload)
    SELECT w.id, v_event, jsonb_build_object(
             'event', v_event, 'app_id', NEW.app_id, 'environment', NEW.environment, 'version', NEW.version,
             'rolled_back_from', NEW.rolled_back_from, 'description', NEW.description,
             'changed_keys', v_changed, 'configs', jsonb_array_length(NEW.content),
             'actor', NEW.published_by, 'at', NEW.published_at)
      FROM public.webhook w
     WHERE w.app_id = NEW.app_id AND w.environment = NEW.environment AND w.active AND v_event = ANY (w.events);
    RETURN NULL;
END $$;

-- ── grants ───────────────────────────────────────────────────────────────────
REVOKE EXECUTE ON FUNCTION public.parameter_value_same_environment()      FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.parameter_snapshot(uuid, text)           FROM PUBLIC, anon;
GRANT  EXECUTE ON FUNCTION public.parameter_snapshot(uuid, text)           TO authenticated, service_role;
REVOKE EXECUTE ON FUNCTION public.publish(uuid, text, text)                FROM PUBLIC, anon;
GRANT  EXECUTE ON FUNCTION public.publish(uuid, text, text)                TO authenticated, service_role;
REVOKE EXECUTE ON FUNCTION public.rollback_to(uuid, int, text)             FROM PUBLIC, anon;
GRANT  EXECUTE ON FUNCTION public.rollback_to(uuid, int, text)             TO authenticated, service_role;
REVOKE EXECUTE ON FUNCTION public.resolve_parameters(uuid, jsonb, text)    FROM PUBLIC, anon;
GRANT  EXECUTE ON FUNCTION public.resolve_parameters(uuid, jsonb, text)    TO authenticated, service_role;
REVOKE EXECUTE ON FUNCTION public.promote_environment(uuid, text, text)    FROM PUBLIC, anon;
GRANT  EXECUTE ON FUNCTION public.promote_environment(uuid, text, text)    TO authenticated, service_role;
