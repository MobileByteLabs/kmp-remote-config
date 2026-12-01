-- Reverts 038: drops experiments and restores publish / rollback_to (034) and record_events (035) as they were.

DROP FUNCTION IF EXISTS public.experiment_start(uuid), public.experiment_stop(uuid), public.experiment_rollout_winner(uuid, uuid), public.experiment_results(uuid), public.experiment_snapshot(uuid, text);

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
    INSERT INTO public.config_version (app_id, environment, version, content, parameters, description, published_by)
    VALUES (p_app, p_env, v_next, v_content, public.parameter_snapshot(p_app, p_env),
            nullif(trim(p_description), ''), auth.uid());
    RETURN v_next;
END $$;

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
    INSERT INTO public.config_version (app_id, environment, version, content, parameters, description, published_by, rolled_back_from)
    VALUES (p_app, p_env, v_next, v_old.content, v_old.parameters, format('Rollback to v%s', p_version), auth.uid(), p_version);
    RETURN v_next;
END $$;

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
    RETURN n;
END $$;

DROP TABLE IF EXISTS public.experiment_allocation, public.experiment_exposure, public.experiment_variant, public.experiment;

DROP FUNCTION IF EXISTS public.experiment_guard(), public.experiment_variant_guard();

ALTER TABLE public.config_version DROP COLUMN IF EXISTS experiments;

NOTIFY pgrst, 'reload schema';
