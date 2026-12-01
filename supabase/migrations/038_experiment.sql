-- ============================================================
-- 038 — A/B experiments (rconfig-firebase-parity / 05).
--
-- An experiment splits an audience between variants, each a set of parameter values, and measures a
-- goal event. It goes through the same gate as everything else: experiment_start validates and
-- PUBLISHES, so the running experiment is part of an immutable version (config_version.experiments)
-- and v1-configs serves from that snapshot; stop / roll-out-winner publish again.
--
--   · a running experiment is frozen — its variants, weights, traffic, condition and goal cannot change
--     (change it by stopping it and starting a new one, so results never mix two designs);
--   · status changes only through experiment_start / _stop / _rollout_winner;
--   · exposures and conversions arrive through the event ingest (record_events, 035): a device's FIRST
--     exposure wins; a goal event converts only a device already exposed.
--
-- Assignment happens at the edge (v1-configs/experiment.ts) from the snapshot: deterministic per
-- (experiment, device), and enrollment is additive — raising traffic only adds devices.
-- ============================================================

CREATE TABLE IF NOT EXISTS public.experiment (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    app_id          uuid NOT NULL REFERENCES public.app(id) ON DELETE CASCADE,
    environment     text NOT NULL DEFAULT 'prod' CHECK (environment IN ('dev', 'staging', 'prod')),
    name            text NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 80),
    status          text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'running', 'stopped', 'rolled_out')),
    mode            text NOT NULL DEFAULT 'ab' CHECK (mode IN ('ab', 'bandit')),
    condition_id    uuid REFERENCES public.condition(id) ON DELETE SET NULL,
    traffic_percent int NOT NULL DEFAULT 100 CHECK (traffic_percent BETWEEN 1 AND 100),
    goal_event      text NOT NULL CHECK (goal_event ~ '^[a-z][a-z0-9_]{0,63}$'),
    created_at      timestamptz NOT NULL DEFAULT now(),
    started_at      timestamptz,
    stopped_at      timestamptz
);
CREATE TABLE IF NOT EXISTS public.experiment_variant (
    id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    experiment_id uuid NOT NULL REFERENCES public.experiment(id) ON DELETE CASCADE,
    name          text NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 40),
    is_control    boolean NOT NULL DEFAULT false,
    weight        int NOT NULL CHECK (weight BETWEEN 0 AND 10000),   -- basis points; a running experiment sums to 10000
    "values"      jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof("values") = 'object'),
    UNIQUE (experiment_id, name)
);
-- One row per (experiment, device): the FIRST variant the device was shown. Service-role writes only.
CREATE TABLE IF NOT EXISTS public.experiment_exposure (
    experiment_id    uuid NOT NULL REFERENCES public.experiment(id) ON DELETE CASCADE,
    device_id        text NOT NULL,
    variant_id       uuid NOT NULL REFERENCES public.experiment_variant(id) ON DELETE CASCADE,
    first_exposed_at timestamptz NOT NULL DEFAULT now(),
    converted_at     timestamptz,
    PRIMARY KEY (experiment_id, device_id)
);
-- Bandit mode: machine-written weights, updated by the tick (runtime state like a schedule clock).
CREATE TABLE IF NOT EXISTS public.experiment_allocation (
    variant_id  uuid PRIMARY KEY REFERENCES public.experiment_variant(id) ON DELETE CASCADE,
    weight      int NOT NULL CHECK (weight BETWEEN 0 AND 10000),
    computed_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS experiment_app_env ON public.experiment (app_id, environment, status);
CREATE INDEX IF NOT EXISTS experiment_exposure_variant ON public.experiment_exposure (variant_id);

ALTER TABLE public.config_version ADD COLUMN IF NOT EXISTS experiments jsonb NOT NULL DEFAULT '[]';

-- ── RLS: members read; owner/editor write drafts; exposures/allocations closed to clients ──
ALTER TABLE public.experiment ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.experiment_variant ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.experiment_exposure ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.experiment_exposure FORCE ROW LEVEL SECURITY;
ALTER TABLE public.experiment_allocation ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS experiment_read ON public.experiment;
CREATE POLICY experiment_read ON public.experiment FOR SELECT TO authenticated USING (public.is_app_member(app_id));
DROP POLICY IF EXISTS experiment_write ON public.experiment;
CREATE POLICY experiment_write ON public.experiment FOR ALL TO authenticated
    USING (public.has_app_role(app_id, ARRAY['owner','editor'])) WITH CHECK (public.has_app_role(app_id, ARRAY['owner','editor']));
DROP POLICY IF EXISTS variant_read ON public.experiment_variant;
CREATE POLICY variant_read ON public.experiment_variant FOR SELECT TO authenticated
    USING (EXISTS (SELECT 1 FROM public.experiment e WHERE e.id = experiment_id AND public.is_app_member(e.app_id)));
DROP POLICY IF EXISTS variant_write ON public.experiment_variant;
CREATE POLICY variant_write ON public.experiment_variant FOR ALL TO authenticated
    USING (EXISTS (SELECT 1 FROM public.experiment e WHERE e.id = experiment_id AND public.has_app_role(e.app_id, ARRAY['owner','editor'])))
    WITH CHECK (EXISTS (SELECT 1 FROM public.experiment e WHERE e.id = experiment_id AND public.has_app_role(e.app_id, ARRAY['owner','editor'])));
DROP POLICY IF EXISTS allocation_read ON public.experiment_allocation;
CREATE POLICY allocation_read ON public.experiment_allocation FOR SELECT TO authenticated
    USING (EXISTS (SELECT 1 FROM public.experiment_variant v JOIN public.experiment e ON e.id = v.experiment_id
                    WHERE v.id = variant_id AND public.is_app_member(e.app_id)));
REVOKE ALL ON public.experiment, public.experiment_variant FROM PUBLIC, anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.experiment, public.experiment_variant TO authenticated;
REVOKE ALL ON public.experiment_exposure FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.experiment_allocation FROM PUBLIC, anon;
GRANT SELECT ON public.experiment_allocation TO authenticated;
GRANT ALL ON public.experiment, public.experiment_variant, public.experiment_exposure, public.experiment_allocation TO service_role;

-- ── guards: status only via the functions; a running experiment is frozen ────
CREATE OR REPLACE FUNCTION public.experiment_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
    IF NEW.status IS DISTINCT FROM OLD.status AND coalesce(current_setting('rc.experiment_transition', true), '') <> 'on' THEN
        RAISE EXCEPTION 'change an experiment''s status with experiment_start / experiment_stop / experiment_rollout_winner'
            USING ERRCODE = '42501';
    END IF;
    IF OLD.status = 'running' AND NEW.status = 'running' AND
       (NEW.traffic_percent, NEW.condition_id, NEW.goal_event, NEW.mode, NEW.environment)
         IS DISTINCT FROM (OLD.traffic_percent, OLD.condition_id, OLD.goal_event, OLD.mode, OLD.environment) THEN
        RAISE EXCEPTION 'a running experiment cannot change; stop it and start a new one' USING ERRCODE = '55000';
    END IF;
    RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_experiment_guard ON public.experiment;
CREATE TRIGGER trg_experiment_guard BEFORE UPDATE ON public.experiment FOR EACH ROW EXECUTE FUNCTION public.experiment_guard();

CREATE OR REPLACE FUNCTION public.experiment_variant_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
    IF EXISTS (SELECT 1 FROM public.experiment e
                WHERE e.id = coalesce(NEW.experiment_id, OLD.experiment_id) AND e.status <> 'draft') THEN
        RAISE EXCEPTION 'variants are frozen once an experiment has started' USING ERRCODE = '55000';
    END IF;
    RETURN coalesce(NEW, OLD);
END $$;
DROP TRIGGER IF EXISTS trg_experiment_variant_guard ON public.experiment_variant;
CREATE TRIGGER trg_experiment_variant_guard BEFORE INSERT OR UPDATE OR DELETE ON public.experiment_variant
    FOR EACH ROW EXECUTE FUNCTION public.experiment_variant_guard();

-- ── snapshot + publish ────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.experiment_snapshot(p_app uuid, p_env text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object(
           'id', e.id, 'name', e.name, 'mode', e.mode, 'traffic_percent', e.traffic_percent, 'goal_event', e.goal_event,
           'condition', (SELECT jsonb_build_object('id', c.id, 'name', c.name, 'predicate', c.predicate)
                           FROM public.condition c WHERE c.id = e.condition_id),
           'variants', (SELECT jsonb_agg(jsonb_build_object('id', v.id, 'name', v.name, 'is_control', v.is_control,
                                                            'weight', v.weight, 'values', v."values") ORDER BY v.is_control DESC, v.name)
                          FROM public.experiment_variant v WHERE v.experiment_id = e.id))
         ORDER BY e.started_at, e.id), '[]'::jsonb)
    FROM public.experiment e WHERE e.app_id = p_app AND e.environment = p_env AND e.status = 'running'
$$;

CREATE OR REPLACE FUNCTION public.publish(p_app uuid, p_description text DEFAULT NULL, p_env text DEFAULT 'prod') RETURNS int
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
    INSERT INTO public.config_version (app_id, environment, version, content, parameters, experiments, description, published_by)
    VALUES (p_app, p_env, v_next, v_content, public.parameter_snapshot(p_app, p_env), public.experiment_snapshot(p_app, p_env),
            nullif(trim(p_description), ''), auth.uid());
    RETURN v_next;
END $$;

-- A rollback restores what that version served, experiments included.
CREATE OR REPLACE FUNCTION public.rollback_to(p_app uuid, p_version int, p_env text DEFAULT 'prod') RETURNS int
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
    INSERT INTO public.config_version (app_id, environment, version, content, parameters, experiments, description, published_by, rolled_back_from)
    VALUES (p_app, p_env, v_next, v_old.content, v_old.parameters, v_old.experiments, format('Rollback to v%s', p_version), auth.uid(), p_version);
    RETURN v_next;
END $$;

-- ── lifecycle ─────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.experiment_start(p_experiment uuid) RETURNS int
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE e public.experiment%ROWTYPE; v_bad text;
BEGIN
    SELECT * INTO e FROM public.experiment WHERE id = p_experiment;
    IF NOT FOUND OR (auth.role() IS DISTINCT FROM 'service_role' AND NOT public.has_app_role(e.app_id, ARRAY['owner','editor'])) THEN
        RAISE EXCEPTION 'not authorised to start this experiment' USING ERRCODE = '42501';
    END IF;
    IF e.status <> 'draft' THEN RAISE EXCEPTION 'only a draft experiment can start (this one is %)', e.status USING ERRCODE = '55000'; END IF;
    IF (SELECT count(*) FROM public.experiment_variant WHERE experiment_id = e.id) < 2 THEN
        RAISE EXCEPTION 'an experiment needs at least two variants' USING ERRCODE = '23514';
    END IF;
    IF (SELECT count(*) FILTER (WHERE is_control) FROM public.experiment_variant WHERE experiment_id = e.id) <> 1 THEN
        RAISE EXCEPTION 'exactly one variant must be the control' USING ERRCODE = '23514';
    END IF;
    IF (SELECT sum(weight) FROM public.experiment_variant WHERE experiment_id = e.id) <> 10000 THEN
        RAISE EXCEPTION 'variant weights must add up to 100%%' USING ERRCODE = '23514';
    END IF;
    -- Every value must name a parameter in this environment and fit its type.
    SELECT string_agg(format('%s.%s', v.name, kv.key), ', ') INTO v_bad
      FROM public.experiment_variant v, jsonb_each(v."values") kv
     WHERE v.experiment_id = e.id
       AND NOT EXISTS (SELECT 1 FROM public.parameter p WHERE p.app_id = e.app_id AND p.environment = e.environment
                         AND p.key = kv.key AND public.jsonb_matches_type(kv.value, p.type));
    IF v_bad IS NOT NULL THEN
        RAISE EXCEPTION 'these variant values do not match a parameter of the right type: %', v_bad USING ERRCODE = '23514';
    END IF;
    PERFORM set_config('rc.experiment_transition', 'on', true);
    UPDATE public.experiment SET status = 'running', started_at = now() WHERE id = e.id;
    PERFORM set_config('rc.experiment_transition', '', true);
    RETURN public.publish(e.app_id, format('Start experiment: %s', e.name), e.environment);
END $$;

CREATE OR REPLACE FUNCTION public.experiment_stop(p_experiment uuid) RETURNS int
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE e public.experiment%ROWTYPE;
BEGIN
    SELECT * INTO e FROM public.experiment WHERE id = p_experiment;
    IF NOT FOUND OR (auth.role() IS DISTINCT FROM 'service_role' AND NOT public.has_app_role(e.app_id, ARRAY['owner','editor'])) THEN
        RAISE EXCEPTION 'not authorised to stop this experiment' USING ERRCODE = '42501';
    END IF;
    IF e.status <> 'running' THEN RAISE EXCEPTION 'this experiment is not running' USING ERRCODE = '55000'; END IF;
    PERFORM set_config('rc.experiment_transition', 'on', true);
    UPDATE public.experiment SET status = 'stopped', stopped_at = now() WHERE id = e.id;
    PERFORM set_config('rc.experiment_transition', '', true);
    RETURN public.publish(e.app_id, format('Stop experiment: %s', e.name), e.environment);
END $$;

-- The winner's values become what everyone in the experiment's audience gets: the parameter defaults
-- when the experiment had no condition, otherwise an override under that condition (checked first).
CREATE OR REPLACE FUNCTION public.experiment_rollout_winner(p_experiment uuid, p_variant uuid) RETURNS int
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE e public.experiment%ROWTYPE; v public.experiment_variant%ROWTYPE; kv record; v_pid uuid;
BEGIN
    SELECT * INTO e FROM public.experiment WHERE id = p_experiment;
    IF NOT FOUND OR (auth.role() IS DISTINCT FROM 'service_role' AND NOT public.has_app_role(e.app_id, ARRAY['owner','editor'])) THEN
        RAISE EXCEPTION 'not authorised to roll out this experiment' USING ERRCODE = '42501';
    END IF;
    IF e.status NOT IN ('running', 'stopped') THEN RAISE EXCEPTION 'only a running or stopped experiment can be rolled out' USING ERRCODE = '55000'; END IF;
    SELECT * INTO v FROM public.experiment_variant WHERE id = p_variant AND experiment_id = e.id;
    IF NOT FOUND THEN RAISE EXCEPTION 'that variant is not part of this experiment' USING ERRCODE = '22023'; END IF;
    FOR kv IN SELECT * FROM jsonb_each(v."values") LOOP
        SELECT id INTO v_pid FROM public.parameter WHERE app_id = e.app_id AND environment = e.environment AND key = kv.key;
        CONTINUE WHEN v_pid IS NULL;
        IF e.condition_id IS NULL THEN
            UPDATE public.parameter SET default_value = kv.value, updated_at = now() WHERE id = v_pid;
        ELSE
            DELETE FROM public.parameter_value WHERE parameter_id = v_pid AND condition_id = e.condition_id;
            INSERT INTO public.parameter_value (parameter_id, condition_id, value, priority)
            VALUES (v_pid, e.condition_id, kv.value,
                    coalesce((SELECT min(priority) FROM public.parameter_value WHERE parameter_id = v_pid), 1) - 1);
        END IF;
    END LOOP;
    PERFORM set_config('rc.experiment_transition', 'on', true);
    UPDATE public.experiment SET status = 'rolled_out', stopped_at = coalesce(stopped_at, now()) WHERE id = e.id;
    PERFORM set_config('rc.experiment_transition', '', true);
    RETURN public.publish(e.app_id, format('Roll out %s from experiment: %s', v.name, e.name), e.environment);
END $$;

CREATE OR REPLACE FUNCTION public.experiment_results(p_experiment uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_app uuid;
BEGIN
    SELECT app_id INTO v_app FROM public.experiment WHERE id = p_experiment;
    IF v_app IS NULL OR (auth.role() IS DISTINCT FROM 'service_role' AND NOT public.is_app_member(v_app)) THEN
        RAISE EXCEPTION 'not authorised to read this experiment' USING ERRCODE = '42501';
    END IF;
    RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object(
              'variant_id', v.id, 'name', v.name, 'is_control', v.is_control, 'weight', v.weight,
              'allocated_weight', a.weight,
              'exposed', (SELECT count(*) FROM public.experiment_exposure x WHERE x.variant_id = v.id),
              'converted', (SELECT count(*) FROM public.experiment_exposure x WHERE x.variant_id = v.id AND x.converted_at IS NOT NULL),
              'daily', (SELECT coalesce(jsonb_agg(jsonb_build_object('day', d.day, 'exposed', d.exposed, 'converted', d.converted) ORDER BY d.day), '[]')
                          FROM (SELECT x.first_exposed_at::date AS day, count(*) AS exposed, count(x.converted_at) AS converted
                                  FROM public.experiment_exposure x WHERE x.variant_id = v.id GROUP BY 1) d))
            ORDER BY v.is_control DESC, v.name), '[]'::jsonb)
              FROM public.experiment_variant v LEFT JOIN public.experiment_allocation a ON a.variant_id = v.id
             WHERE v.experiment_id = p_experiment);
END $$;

-- ── ingest: exposures + goal conversions ride on record_events (035) ─────────
CREATE OR REPLACE FUNCTION public.record_events(p_app uuid, p_env text, p_device text, p_dims jsonb, p_events jsonb)
RETURNS int LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE n int;
BEGIN
    INSERT INTO public.event (app_id, environment, event_id, device_id, kind, config_id, status, param_key,
                              experiment_id, variant_id, name, params, platform, app_version, os_version, country, at)
    SELECT p_app, COALESCE(p_env, 'prod'), e->>'event_id', p_device, e->>'type',
           NULLIF(e->>'config_id', '')::uuid, e->>'status', e->>'param_key',
           NULLIF(e->>'experiment_id', '')::uuid, NULLIF(e->>'variant_id', '')::uuid,
           e->>'name', e->'params',
           COALESCE(p_dims->>'platform', ''), COALESCE(p_dims->>'app_version', ''),
           COALESCE(p_dims->>'os_version', ''), upper(COALESCE(p_dims->>'country', '')),
           COALESCE((e->>'at')::timestamptz, now())
      FROM jsonb_array_elements(p_events) e
    ON CONFLICT (app_id, event_id) DO NOTHING;
    GET DIAGNOSTICS n = ROW_COUNT;

    -- First exposure wins; the variant must belong to a RUNNING experiment of this app + environment.
    INSERT INTO public.experiment_exposure (experiment_id, device_id, variant_id, first_exposed_at)
    SELECT DISTINCT ON (x.id) x.id, p_device, v.id, COALESCE((e->>'at')::timestamptz, now())
      FROM jsonb_array_elements(p_events) e
      JOIN public.experiment x ON x.id = NULLIF(e->>'experiment_id', '')::uuid
      JOIN public.experiment_variant v ON v.id = NULLIF(e->>'variant_id', '')::uuid AND v.experiment_id = x.id
     WHERE e->>'type' = 'param_exposure' AND x.app_id = p_app AND x.environment = COALESCE(p_env, 'prod') AND x.status = 'running'
    ON CONFLICT (experiment_id, device_id) DO NOTHING;

    -- A goal event converts only a device already exposed, once.
    UPDATE public.experiment_exposure x SET converted_at = now()
      FROM public.experiment ex
     WHERE x.experiment_id = ex.id AND x.device_id = p_device AND x.converted_at IS NULL
       AND ex.app_id = p_app AND ex.environment = COALESCE(p_env, 'prod') AND ex.status = 'running'
       AND EXISTS (SELECT 1 FROM jsonb_array_elements(p_events) e WHERE e->>'type' = 'custom' AND e->>'name' = ex.goal_event);
    RETURN n;
END $$;

REVOKE EXECUTE ON FUNCTION public.experiment_guard(), public.experiment_variant_guard()          FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.experiment_snapshot(uuid, text)                                 FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.experiment_start(uuid), public.experiment_stop(uuid),
                           public.experiment_rollout_winner(uuid, uuid), public.experiment_results(uuid) FROM PUBLIC, anon;
GRANT  EXECUTE ON FUNCTION public.experiment_start(uuid), public.experiment_stop(uuid),
                           public.experiment_rollout_winner(uuid, uuid), public.experiment_results(uuid) TO authenticated, service_role;
REVOKE EXECUTE ON FUNCTION public.record_events(uuid, text, text, jsonb, jsonb) FROM PUBLIC, anon, authenticated;
GRANT  EXECUTE ON FUNCTION public.record_events(uuid, text, text, jsonb, jsonb) TO service_role;

NOTIFY pgrst, 'reload schema';
