-- ============================================================
-- 026 — parameters enter the publish gate (rconfig-firebase-parity / 01).
--
-- THE BUG
--
-- 011 made publishing a deploy gate for configs: `/v1/configs` serves `config_version.content`,
-- never the drafts. 012 then added typed parameters, and `resolve_parameters()` read the LIVE
-- `parameter` / `parameter_value` / `condition` tables. So editing a parameter's default, an
-- override, or a condition's predicate reached every device on its next poll with no publish,
-- no history row and no rollback — the exact hazard 011 exists to remove, reintroduced for the
-- half of the product Firebase users care most about. Measured 2026-11-28.
--
-- THE FIX
--
--   * `parameter_snapshot(app)` renders an app's parameters + their overrides + the conditions
--     those overrides use, as one document. It is the ONLY definition of that shape: publish()
--     stores it, and the dashboard diffs drafts against the stored copy using the same function.
--   * `config_version.parameters` holds it, so a version is the whole served state again.
--   * `resolve_parameters()` evaluates the LATEST snapshot. The live tables become drafts.
--   * Conditions are EMBEDDED per override, not referenced: editing a condition is a draft
--     change like any other and takes effect at the next publish.
--   * `config_version.description` — the "what changed" note Firebase asks for on publish.
--
-- NO SERVED VALUE CHANGES ON DEPLOY: each app with parameters or versions gets one new version
-- carrying its latest config content plus the parameters devices were ALREADY receiving live.
-- config_version is append-only, so this is an insert, not an edit of history.
-- ============================================================

ALTER TABLE public.config_version
    ADD COLUMN IF NOT EXISTS parameters  jsonb NOT NULL DEFAULT '[]'::jsonb,
    ADD COLUMN IF NOT EXISTS description text;

-- ── the one definition of a parameter snapshot ───────────────────────────────
CREATE OR REPLACE FUNCTION public.parameter_snapshot(p_app uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v jsonb;
BEGIN
    -- SECURITY DEFINER bypasses RLS: the dashboard calls this to compute "staged", and the
    -- snapshot carries condition predicates, so membership is checked explicitly.
    IF auth.role() IS DISTINCT FROM 'service_role' AND NOT public.is_app_member(p_app) THEN
        RAISE EXCEPTION 'not authorised to read app %', p_app USING ERRCODE = '42501';
    END IF;

    SELECT COALESCE(jsonb_agg(
             jsonb_build_object(
               'key',           p.key,
               'type',          p.type,
               'default_value', p.default_value,
               'description',   p.description,
               'overrides', COALESCE((
                  SELECT jsonb_agg(jsonb_build_object(
                           'priority',  pv.priority,
                           'value',     pv.value,
                           'condition', jsonb_build_object('id', c.id, 'name', c.name, 'predicate', c.predicate)
                         ) ORDER BY pv.priority)
                    FROM public.parameter_value pv
                    JOIN public.condition c ON c.id = pv.condition_id
                   WHERE pv.parameter_id = p.id), '[]'::jsonb)
             ) ORDER BY p.key), '[]'::jsonb)
      INTO v
      FROM public.parameter p
     WHERE p.app_id = p_app;
    RETURN v;
END $$;

-- ── publish: snapshot configs AND parameters ─────────────────────────────────
-- Dropped and recreated (not replaced) because the signature gains p_description; a second
-- overload would make every existing `publish(app)` call ambiguous.
DROP FUNCTION IF EXISTS public.publish(uuid);
CREATE FUNCTION public.publish(p_app uuid, p_description text DEFAULT NULL) RETURNS int
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
    v_next    int;
    v_content jsonb;
BEGIN
    -- Authorisation and locking are unchanged from 011; see its comments.
    IF auth.role() IS DISTINCT FROM 'service_role'
       AND NOT public.has_app_role(p_app, ARRAY['owner','editor']) THEN
        RAISE EXCEPTION 'not authorised to publish app %', p_app USING ERRCODE = '42501';
    END IF;

    PERFORM 1 FROM public.app WHERE id = p_app FOR UPDATE;

    SELECT COALESCE(max(version), 0) + 1 INTO v_next
      FROM public.config_version WHERE app_id = p_app;

    SELECT COALESCE(
             jsonb_agg(
               to_jsonb(c) || jsonb_build_object(
                 'template', jsonb_build_object(
                   'id', t.id, 'version', t.version, 'renders_ui', t.renders_ui,
                   'requires_ack', t.requires_ack, 'min_sdk_version', t.min_sdk_version))
               ORDER BY c.priority DESC, c.id), '[]'::jsonb)
      INTO v_content
      FROM public.config c
      JOIN public.template t ON t.id = c.template_id
     WHERE c.app_id = p_app AND c.is_enabled;

    INSERT INTO public.config_version (app_id, version, content, parameters, description, published_by)
    VALUES (p_app, v_next, v_content, public.parameter_snapshot(p_app),
            nullif(trim(p_description), ''), auth.uid());

    RETURN v_next;
END $$;

-- ── rollback: restore parameters too ─────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.rollback_to(p_app uuid, p_version int) RETURNS int
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
    v_next int;
    v_old  public.config_version%ROWTYPE;
BEGIN
    IF auth.role() IS DISTINCT FROM 'service_role'
       AND NOT public.has_app_role(p_app, ARRAY['owner','editor']) THEN
        RAISE EXCEPTION 'not authorised to roll back app %', p_app USING ERRCODE = '42501';
    END IF;

    SELECT * INTO v_old FROM public.config_version WHERE app_id = p_app AND version = p_version;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'version % does not exist for app %', p_version, p_app;
    END IF;

    PERFORM 1 FROM public.app WHERE id = p_app FOR UPDATE;

    SELECT COALESCE(max(version), 0) + 1 INTO v_next
      FROM public.config_version WHERE app_id = p_app;

    -- Before 026 a rollback restored configs only, so "roll back" silently kept today's
    -- parameters. A version is the whole served state; restoring half of it is not a rollback.
    INSERT INTO public.config_version (app_id, version, content, parameters, description, published_by, rolled_back_from)
    VALUES (p_app, v_next, v_old.content, v_old.parameters, format('Rollback to v%s', p_version),
            auth.uid(), p_version);

    RETURN v_next;
END $$;

-- ── serving: evaluate the PUBLISHED snapshot ─────────────────────────────────
CREATE OR REPLACE FUNCTION public.resolve_parameters(p_app uuid, p_audience jsonb) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT COALESCE(jsonb_object_agg(p->>'key', COALESCE(ov.value, p->'default_value')), '{}'::jsonb)
    FROM (SELECT parameters FROM public.config_version
           WHERE app_id = p_app ORDER BY version DESC LIMIT 1) v
   CROSS JOIN LATERAL jsonb_array_elements(v.parameters) p
    LEFT JOIN LATERAL (
      -- First matching override by priority — same rule as 012, now over the snapshot.
      SELECT o->'value' AS value
        FROM jsonb_array_elements(p->'overrides') o
       WHERE public.condition_matches(o->'condition'->'predicate', p_audience)
       ORDER BY (o->>'priority')::int
       LIMIT 1
    ) ov ON true;
$$;

-- ── explain: say what a device gets, i.e. the published value ────────────────
CREATE OR REPLACE FUNCTION public.resolve_parameter_explain(p_parameter uuid, p_audience jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
    v_param public.parameter%ROWTYPE;
    v_snap  jsonb;
    v_win   jsonb;
BEGIN
    SELECT * INTO v_param FROM public.parameter WHERE id = p_parameter;
    IF NOT FOUND THEN
        RETURN jsonb_build_object('found', false);
    END IF;
    IF auth.role() IS DISTINCT FROM 'service_role'
       AND NOT public.is_app_member(v_param.app_id) THEN
        RAISE EXCEPTION 'not authorised to read parameter %', p_parameter USING ERRCODE = '42501';
    END IF;

    SELECT p INTO v_snap
      FROM (SELECT parameters FROM public.config_version
             WHERE app_id = v_param.app_id ORDER BY version DESC LIMIT 1) v,
           jsonb_array_elements(v.parameters) p
     WHERE p->>'key' = v_param.key;

    -- A draft that was never published reaches no device. Reporting its draft default here
    -- would answer "what will a device get?" with a value no device gets.
    IF v_snap IS NULL THEN
        RETURN jsonb_build_object('found', true, 'published', false, 'value', NULL,
                                  'source', 'unpublished', 'condition_id', NULL, 'condition_name', NULL);
    END IF;

    SELECT o INTO v_win
      FROM jsonb_array_elements(v_snap->'overrides') o
     WHERE public.condition_matches(o->'condition'->'predicate', p_audience)
     ORDER BY (o->>'priority')::int
     LIMIT 1;

    IF v_win IS NULL THEN
        RETURN jsonb_build_object('found', true, 'published', true, 'value', v_snap->'default_value',
                                  'source', 'default', 'condition_id', NULL, 'condition_name', NULL);
    END IF;
    RETURN jsonb_build_object('found', true, 'published', true, 'value', v_win->'value',
                              'source', 'condition',
                              'condition_id', (v_win->'condition'->>'id')::uuid,
                              'condition_name', v_win->'condition'->>'name',
                              'priority', (v_win->>'priority')::int);
END $$;

-- ── grants (007/025: every routine carries its own REVOKE/GRANT pair) ─────────
REVOKE EXECUTE ON FUNCTION public.parameter_snapshot(uuid)               FROM PUBLIC, anon;
GRANT  EXECUTE ON FUNCTION public.parameter_snapshot(uuid)               TO authenticated, service_role;
REVOKE EXECUTE ON FUNCTION public.publish(uuid, text)                    FROM PUBLIC, anon;
GRANT  EXECUTE ON FUNCTION public.publish(uuid, text)                    TO authenticated, service_role;
REVOKE EXECUTE ON FUNCTION public.rollback_to(uuid, int)                 FROM PUBLIC, anon;
GRANT  EXECUTE ON FUNCTION public.rollback_to(uuid, int)                 TO authenticated, service_role;
REVOKE EXECUTE ON FUNCTION public.resolve_parameters(uuid, jsonb)        FROM PUBLIC, anon;
GRANT  EXECUTE ON FUNCTION public.resolve_parameters(uuid, jsonb)        TO authenticated, service_role;
REVOKE EXECUTE ON FUNCTION public.resolve_parameter_explain(uuid, jsonb) FROM PUBLIC, anon;
GRANT  EXECUTE ON FUNCTION public.resolve_parameter_explain(uuid, jsonb) TO authenticated, service_role;

-- ── backfill: freeze what devices already get, without a publish ─────────────
-- Runs as the migration owner (auth.role() is NULL), so parameter_snapshot is called through
-- a role claim; set_config(..., true) is transaction-local.
DO $$
DECLARE r record;
BEGIN
    PERFORM set_config('request.jwt.claims', '{"role":"service_role"}', true);
    FOR r IN
        SELECT a.id AS app_id,
               (SELECT content FROM public.config_version cv WHERE cv.app_id = a.id
                 ORDER BY version DESC LIMIT 1) AS content,
               (SELECT COALESCE(max(version), 0) FROM public.config_version cv WHERE cv.app_id = a.id) AS last_v
          FROM public.app a
         WHERE EXISTS (SELECT 1 FROM public.parameter p WHERE p.app_id = a.id)
            OR EXISTS (SELECT 1 FROM public.config_version cv WHERE cv.app_id = a.id)
    LOOP
        INSERT INTO public.config_version (app_id, version, content, parameters, description)
        VALUES (r.app_id, r.last_v + 1, COALESCE(r.content, '[]'::jsonb),
                public.parameter_snapshot(r.app_id),
                'Parameters entered the publish gate (migration 026) — same values devices already received');
    END LOOP;
END $$;
