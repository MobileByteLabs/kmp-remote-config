-- 051 — security audit fixes (2026-12-01). Two SECURITY DEFINER functions callable by every signed-in
-- user trusted their arguments instead of the caller.
--
-- 1. resolve_parameters(p_app, …) had no membership check, so any signed-in user who knew another
--    product's app id could read its resolved parameter values — a cross-tenant read. It now refuses
--    a signed-in caller who is not a member. The gate keys on the `authenticated` role only: the edge
--    functions and rconfig_api call it as service_role, and anon cannot execute it at all.
-- 2. access_token_revoke(p_id, p_user_id) compared the token's owner with a user id the CALLER
--    supplied, so a signed-in user could revoke anyone's token by passing their id. A signed-in caller
--    may now name only themselves. Both refusals share one message so a token's existence is not
--    disclosed (the old "belongs to another user" message did).

CREATE OR REPLACE FUNCTION public.resolve_parameters(p_app uuid, p_audience jsonb, p_env text DEFAULT 'prod'::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  IF auth.role() = 'authenticated' AND NOT public.is_app_member(p_app) THEN
    RAISE EXCEPTION 'not authorised to read app %', p_app USING ERRCODE = '42501';
  END IF;
  RETURN (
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
     WHERE NOT COALESCE((p->>'server_only')::boolean, false));
END $function$;

CREATE OR REPLACE FUNCTION public.access_token_revoke(p_id uuid, p_user_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
DECLARE
  v_owner uuid;
BEGIN
  -- A signed-in caller acts only as themselves, whatever p_user_id says.
  IF auth.role() = 'authenticated' AND p_user_id IS DISTINCT FROM auth.uid() THEN
    RAISE EXCEPTION 'no such token' USING ERRCODE = '42501';
  END IF;
  SELECT user_id INTO v_owner FROM public.access_token WHERE id = p_id;
  -- One message for "absent" and "not yours": existence is not disclosed.
  IF v_owner IS NULL OR v_owner <> p_user_id THEN
    RAISE EXCEPTION 'no such token' USING ERRCODE = '42501';
  END IF;
  UPDATE public.access_token SET revoked_at = now() WHERE id = p_id AND revoked_at IS NULL;
END $function$;
