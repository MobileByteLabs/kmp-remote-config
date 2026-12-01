-- ============================================================
-- 027 — targeting signals (rconfig-firebase-parity / 02).
--
-- `condition_matches` gains the Firebase targeting signals it lacked: build number, OS version,
-- country, language, custom signals, first-open time, a date/time window and a random percentile.
-- Its truth table is `contract/condition-vectors.json`; `supabase/functions/_shared/condition.ts`
-- is the TS twin and `tests/condition_vectors_test.sql` (generated) holds this file to that table.
--
-- Rules shared with the TS side:
--   * an absent key or an empty array is "no constraint";
--   * a present key whose audience value is unknown FAILS CLOSED;
--   * versions compare NUMERICALLY by segment ("16.0" = "16"). semver_key()'s padded-text compare
--     disagreed with the TS evaluator on exactly that — found by the vectors, fixed by semver_parts();
--   * the clock is `audience.at` when present (tests, server-side evaluation) else now(). The
--     edge function builds the audience itself and never copies a client value into `at`.
--
-- Parameters are evaluated from the PUBLISHED snapshot (026), so a new predicate key reaches
-- devices only when someone publishes a condition that uses it. Existing predicates use only
-- platforms / screens / app version, whose behaviour is unchanged.
-- ============================================================

-- Numeric version parts, padded to 6, so int[] comparison is a semver comparison. Leading digits
-- of each segment only ("4b2" → 4), matching JS parseInt in compareVersions().
CREATE OR REPLACE FUNCTION public.semver_parts(p_version text) RETURNS int[]
LANGUAGE sql IMMUTABLE SET search_path = public, pg_temp AS $$
  SELECT array_agg(COALESCE(x.n, 0) ORDER BY x.i)
    FROM generate_series(1, 6) AS g(i)
    LEFT JOIN LATERAL (
      SELECT g.i AS i,
             NULLIF(substring(split_part(split_part(coalesce(p_version, ''), '-', 1), '.', g.i) FROM '^\d+'), '')::int AS n
    ) x ON true;
$$;

-- FNV-1a 32-bit of `seed:device` mod 100 — byte-for-byte the bucket v1-configs/rollout.ts computes
-- (proven by the bucket rows in condition-vectors.json). ascii() equals JS charCodeAt for the
-- ASCII ids this hashes (uuids, keys, SDK device ids).
CREATE OR REPLACE FUNCTION public.rollout_bucket(p_seed text, p_device text) RETURNS int
LANGUAGE plpgsql IMMUTABLE SET search_path = public, pg_temp AS $$
DECLARE
    s text := p_seed || ':' || p_device;
    h bigint := 2166136261;
    i int;
BEGIN
    FOR i IN 1 .. length(s) LOOP
        h := (h # ascii(substr(s, i, 1))) & 4294967295;
        h := (h * 16777619) & 4294967295;
    END LOOP;
    RETURN (h % 100)::int;
END $$;

-- Text form for eq/ne/in: a JSON string compares by content, anything else by its JSON text.
CREATE OR REPLACE FUNCTION public.jsonb_text(p jsonb) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = public, pg_temp AS $$
  SELECT CASE WHEN jsonb_typeof(p) = 'string' THEN p #>> '{}' ELSE p::text END;
$$;

CREATE OR REPLACE FUNCTION public.jsonb_num(p jsonb) RETURNS numeric
LANGUAGE sql IMMUTABLE SET search_path = public, pg_temp AS $$
  SELECT CASE
           WHEN jsonb_typeof(p) = 'number' THEN (p #>> '{}')::numeric
           WHEN jsonb_typeof(p) = 'string' AND (p #>> '{}') ~ '^\s*-?\d+(\.\d+)?\s*$' THEN trim(p #>> '{}')::numeric
           ELSE NULL
         END;
$$;

-- STABLE (was IMMUTABLE): starts_at / ends_at read the clock.
CREATE OR REPLACE FUNCTION public.condition_matches(p_predicate jsonb, p_audience jsonb) RETURNS boolean
LANGUAGE plpgsql STABLE SET search_path = public, pg_temp AS $$
DECLARE
    p   jsonb := COALESCE(p_predicate, '{}'::jsonb);
    a   jsonb := COALESCE(p_audience, '{}'::jsonb);
    v   text;
    n   numeric;
    sig jsonb;
    s   jsonb;
    got jsonb;
    lhs numeric;
    rhs numeric;
    loc text;
    ok  boolean;
    now_ts timestamptz;
BEGIN
    -- platforms / screens
    IF jsonb_array_length(COALESCE(p->'platforms', '[]')) > 0
       AND (a->>'platform' IS NULL OR NOT (p->'platforms' ? (a->>'platform'))) THEN RETURN false; END IF;
    IF jsonb_array_length(COALESCE(p->'screens', '[]')) > 0
       AND (a->>'screen' IS NULL OR NOT (p->'screens' ? (a->>'screen'))) THEN RETURN false; END IF;

    -- app version
    IF p ? 'min_app_version' OR p ? 'max_app_version' THEN
        v := NULLIF(trim(a->>'app_version'), '');
        IF v IS NULL THEN RETURN false; END IF;
        IF p ? 'min_app_version' AND public.semver_parts(v) < public.semver_parts(p->>'min_app_version') THEN RETURN false; END IF;
        IF p ? 'max_app_version' AND public.semver_parts(v) > public.semver_parts(p->>'max_app_version') THEN RETURN false; END IF;
    END IF;

    -- build number
    IF p ? 'min_build' OR p ? 'max_build' THEN
        n := public.jsonb_num(a->'build');
        IF n IS NULL THEN RETURN false; END IF;
        IF p ? 'min_build' AND n < (p->>'min_build')::numeric THEN RETURN false; END IF;
        IF p ? 'max_build' AND n > (p->>'max_build')::numeric THEN RETURN false; END IF;
    END IF;

    -- OS version
    IF p ? 'min_os_version' OR p ? 'max_os_version' THEN
        v := NULLIF(trim(a->>'os_version'), '');
        IF v IS NULL THEN RETURN false; END IF;
        IF p ? 'min_os_version' AND public.semver_parts(v) < public.semver_parts(p->>'min_os_version') THEN RETURN false; END IF;
        IF p ? 'max_os_version' AND public.semver_parts(v) > public.semver_parts(p->>'max_os_version') THEN RETURN false; END IF;
    END IF;

    -- country (ISO-3166 alpha-2, case-insensitive)
    IF jsonb_array_length(COALESCE(p->'countries', '[]')) > 0 THEN
        v := upper(NULLIF(trim(a->>'country'), ''));
        IF v IS NULL OR NOT EXISTS (
            SELECT 1 FROM jsonb_array_elements_text(p->'countries') c WHERE upper(c) = v) THEN RETURN false; END IF;
    END IF;

    -- language: "en" matches any English locale, "pt-BR" only Brazilian Portuguese
    IF jsonb_array_length(COALESCE(p->'languages', '[]')) > 0 THEN
        loc := replace(lower(NULLIF(trim(a->>'locale'), '')), '_', '-');
        IF loc IS NULL THEN RETURN false; END IF;
        IF NOT EXISTS (
            SELECT 1 FROM jsonb_array_elements_text(p->'languages') l,
                   LATERAL (SELECT replace(lower(trim(l)), '_', '-') AS want) w
             WHERE CASE WHEN position('-' IN w.want) > 0 THEN w.want = loc
                        ELSE w.want = split_part(loc, '-', 1) END) THEN RETURN false; END IF;
    END IF;

    -- custom signals: every clause must hold; a missing key fails closed, even for `ne`
    IF jsonb_array_length(COALESCE(p->'signals', '[]')) > 0 THEN
        sig := COALESCE(a->'signals', '{}'::jsonb);
        FOR s IN SELECT * FROM jsonb_array_elements(p->'signals') LOOP
            IF jsonb_typeof(sig) <> 'object' OR NOT (sig ? (s->>'key')) THEN RETURN false; END IF;
            got := sig->(s->>'key');
            ok := CASE s->>'op'
                WHEN 'eq' THEN public.jsonb_text(got) = public.jsonb_text(s->'value')
                WHEN 'ne' THEN public.jsonb_text(got) <> public.jsonb_text(s->'value')
                WHEN 'in' THEN jsonb_typeof(s->'value') = 'array' AND EXISTS (
                                 SELECT 1 FROM jsonb_array_elements(s->'value') x
                                  WHERE public.jsonb_text(x) = public.jsonb_text(got))
                WHEN 'contains' THEN jsonb_typeof(got) = 'string' AND jsonb_typeof(s->'value') = 'string'
                                 AND position((s->>'value') IN (got #>> '{}')) > 0
                ELSE NULL
            END;
            IF s->>'op' IN ('gt','gte','lt','lte') THEN
                lhs := public.jsonb_num(got);
                rhs := public.jsonb_num(s->'value');
                ok := lhs IS NOT NULL AND rhs IS NOT NULL AND CASE s->>'op'
                        WHEN 'gt' THEN lhs > rhs WHEN 'gte' THEN lhs >= rhs
                        WHEN 'lt' THEN lhs < rhs ELSE lhs <= rhs END;
            END IF;
            IF ok IS NOT TRUE THEN RETURN false; END IF; -- unknown op → NULL → fails closed
        END LOOP;
    END IF;

    -- first open (SDK-recorded epoch ms)
    IF p ? 'first_open_after' OR p ? 'first_open_before' THEN
        n := public.jsonb_num(a->'first_open');
        IF n IS NULL THEN RETURN false; END IF;
        IF p ? 'first_open_after' AND n < extract(epoch FROM (p->>'first_open_after')::timestamptz) * 1000 THEN RETURN false; END IF;
        IF p ? 'first_open_before' AND n >= extract(epoch FROM (p->>'first_open_before')::timestamptz) * 1000 THEN RETURN false; END IF;
    END IF;

    -- date/time window
    IF p ? 'starts_at' OR p ? 'ends_at' THEN
        now_ts := COALESCE((a->>'at')::timestamptz, now());
        IF p ? 'starts_at' AND now_ts < (p->>'starts_at')::timestamptz THEN RETURN false; END IF;
        IF p ? 'ends_at' AND now_ts >= (p->>'ends_at')::timestamptz THEN RETURN false; END IF;
    END IF;

    -- random percentile, stable per (app, parameter, device); same bucket as config rollout
    IF p ? 'percentile' THEN
        n := (p->>'percentile')::numeric;
        IF n >= 100 THEN RETURN true; END IF;
        IF n <= 0 OR a->>'device' IS NULL OR a->>'bucket_seed' IS NULL THEN RETURN false; END IF;
        IF public.rollout_bucket(a->>'bucket_seed', a->>'device') >= n THEN RETURN false; END IF;
    END IF;

    RETURN true;
END $$;

-- Resolution seeds the percentile per (app, parameter key) so two parameters at 10% reach
-- independent 10% slices, and the same key in two apps does too.
CREATE OR REPLACE FUNCTION public.resolve_parameters(p_app uuid, p_audience jsonb) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT COALESCE(jsonb_object_agg(p->>'key', COALESCE(ov.value, p->'default_value')), '{}'::jsonb)
    FROM (SELECT parameters FROM public.config_version
           WHERE app_id = p_app ORDER BY version DESC LIMIT 1) v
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
DECLARE
    v_param public.parameter%ROWTYPE;
    v_snap  jsonb;
    v_win   jsonb;
    v_aud   jsonb;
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

    IF v_snap IS NULL THEN
        RETURN jsonb_build_object('found', true, 'published', false, 'value', NULL,
                                  'source', 'unpublished', 'condition_id', NULL, 'condition_name', NULL);
    END IF;

    v_aud := COALESCE(p_audience, '{}'::jsonb)
             || jsonb_build_object('bucket_seed', v_param.app_id::text || ':' || v_param.key);
    SELECT o INTO v_win
      FROM jsonb_array_elements(v_snap->'overrides') o
     WHERE public.condition_matches(o->'condition'->'predicate', v_aud)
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

-- Internals of resolve_parameters (SECURITY DEFINER), so no client role needs them — the same
-- posture 018 gives condition_matches / semver_key.
REVOKE EXECUTE ON FUNCTION public.semver_parts(text)                   FROM PUBLIC, anon, authenticated;
GRANT  EXECUTE ON FUNCTION public.semver_parts(text)                   TO service_role;
REVOKE EXECUTE ON FUNCTION public.rollout_bucket(text, text)           FROM PUBLIC, anon, authenticated;
GRANT  EXECUTE ON FUNCTION public.rollout_bucket(text, text)           TO service_role;
REVOKE EXECUTE ON FUNCTION public.jsonb_text(jsonb)                    FROM PUBLIC, anon, authenticated;
GRANT  EXECUTE ON FUNCTION public.jsonb_text(jsonb)                    TO service_role;
REVOKE EXECUTE ON FUNCTION public.jsonb_num(jsonb)                     FROM PUBLIC, anon, authenticated;
GRANT  EXECUTE ON FUNCTION public.jsonb_num(jsonb)                     TO service_role;
REVOKE EXECUTE ON FUNCTION public.condition_matches(jsonb, jsonb)      FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.resolve_parameters(uuid, jsonb)      FROM PUBLIC, anon;
GRANT  EXECUTE ON FUNCTION public.resolve_parameters(uuid, jsonb)      TO authenticated, service_role;
REVOKE EXECUTE ON FUNCTION public.resolve_parameter_explain(uuid, jsonb) FROM PUBLIC, anon;
GRANT  EXECUTE ON FUNCTION public.resolve_parameter_explain(uuid, jsonb) TO authenticated, service_role;
