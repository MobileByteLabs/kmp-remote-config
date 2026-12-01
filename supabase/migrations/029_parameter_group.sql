-- ============================================================
-- 029 — parameter groups (rconfig-firebase-parity / 03).
--
-- Firebase lets an operator file parameters under a group ("checkout", "onboarding") so a feature's
-- keys are managed — and read with `getAll(group)` — together. A nullable label on the parameter;
-- the published snapshot carries it per parameter, and /v1-configs folds it into a
-- `parameter_groups {group: [keys]}` map for the SDK.
--
-- A group is metadata, not targeting: it never changes which value a device resolves.
-- ============================================================

ALTER TABLE public.parameter
    ADD COLUMN IF NOT EXISTS group_name text
    CONSTRAINT parameter_group_name_len CHECK (group_name IS NULL OR length(trim(group_name)) BETWEEN 1 AND 64);

-- Same function 026 defined, plus `group`. Still the ONE definition of a parameter snapshot.
CREATE OR REPLACE FUNCTION public.parameter_snapshot(p_app uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v jsonb;
BEGIN
    IF auth.role() IS DISTINCT FROM 'service_role' AND NOT public.is_app_member(p_app) THEN
        RAISE EXCEPTION 'not authorised to read app %', p_app USING ERRCODE = '42501';
    END IF;

    SELECT COALESCE(jsonb_agg(
             jsonb_build_object(
               'key',           p.key,
               'type',          p.type,
               'default_value', p.default_value,
               'description',   p.description,
               'group',         p.group_name,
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

REVOKE EXECUTE ON FUNCTION public.parameter_snapshot(uuid) FROM PUBLIC, anon;
GRANT  EXECUTE ON FUNCTION public.parameter_snapshot(uuid) TO authenticated, service_role;
