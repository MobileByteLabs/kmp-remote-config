-- Reverts 027 to the 026 evaluator: platforms / screens / app-version only.
-- Any published condition using a 027 key stops constraining (absent keys = no constraint).
CREATE OR REPLACE FUNCTION public.condition_matches(p_predicate jsonb, p_audience jsonb) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE SET search_path = public, pg_temp AS $$
DECLARE
    plats jsonb := p_predicate->'platforms'; screens jsonb := p_predicate->'screens';
    min_v text := p_predicate->>'min_app_version'; max_v text := p_predicate->>'max_app_version';
    a_plat text := p_audience->>'platform'; a_screen text := p_audience->>'screen'; a_ver text := p_audience->>'app_version';
BEGIN
    IF plats IS NOT NULL AND jsonb_array_length(plats) > 0 THEN
        IF a_plat IS NULL OR NOT (plats ? a_plat) THEN RETURN false; END IF; END IF;
    IF screens IS NOT NULL AND jsonb_array_length(screens) > 0 THEN
        IF a_screen IS NULL OR NOT (screens ? a_screen) THEN RETURN false; END IF; END IF;
    IF min_v IS NOT NULL THEN
        IF a_ver IS NULL OR public.semver_key(a_ver) < public.semver_key(min_v) THEN RETURN false; END IF; END IF;
    IF max_v IS NOT NULL THEN
        IF a_ver IS NULL OR public.semver_key(a_ver) > public.semver_key(max_v) THEN RETURN false; END IF; END IF;
    RETURN true;
END $$;
DROP FUNCTION IF EXISTS public.rollout_bucket(text, text);
DROP FUNCTION IF EXISTS public.semver_parts(text);
DROP FUNCTION IF EXISTS public.jsonb_text(jsonb);
DROP FUNCTION IF EXISTS public.jsonb_num(jsonb);
