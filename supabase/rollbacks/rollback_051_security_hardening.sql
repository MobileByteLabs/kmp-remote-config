-- Rollback 051 — restores resolve_parameters (048) and access_token_revoke without the caller checks.
-- WARNING: re-opens the cross-tenant read and the cross-user token revoke that 051 closed.
CREATE OR REPLACE FUNCTION public.resolve_parameters(p_app uuid, p_audience jsonb, p_env text DEFAULT 'prod'::text)
 RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT COALESCE(jsonb_object_agg(p->>'key', COALESCE(ov.value, p->'default_value')), '{}'::jsonb)
    FROM (SELECT parameters FROM public.config_version
           WHERE app_id = p_app AND environment = p_env ORDER BY version DESC LIMIT 1) v
   CROSS JOIN LATERAL jsonb_array_elements(v.parameters) p
    LEFT JOIN LATERAL (
      SELECT o->'value' AS value FROM jsonb_array_elements(p->'overrides') o
       WHERE public.condition_matches(o->'condition'->'predicate',
               COALESCE(p_audience, '{}'::jsonb) || jsonb_build_object('bucket_seed', p_app::text || ':' || (p->>'key')))
       ORDER BY (o->>'priority')::int LIMIT 1
    ) ov ON true
   WHERE NOT COALESCE((p->>'server_only')::boolean, false);
$function$;
CREATE OR REPLACE FUNCTION public.access_token_revoke(p_id uuid, p_user_id uuid)
 RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'extensions'
AS $function$
DECLARE v_owner uuid;
BEGIN
  SELECT user_id INTO v_owner FROM public.access_token WHERE id = p_id;
  IF v_owner IS NULL THEN RAISE EXCEPTION 'no such token' USING ERRCODE = '42501'; END IF;
  IF v_owner <> p_user_id THEN RAISE EXCEPTION 'that token belongs to another user' USING ERRCODE = '42501'; END IF;
  UPDATE public.access_token SET revoked_at = now() WHERE id = p_id AND revoked_at IS NULL;
END $function$;
