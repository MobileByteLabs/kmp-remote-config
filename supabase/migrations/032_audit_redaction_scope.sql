-- ============================================================
-- 032 — audit log: redact only app_key.key, not every column named `key`.
--
-- 031 stripped any `key` column, which removed parameter.key — the parameter's NAME — so the live
-- Audit page read "Edited parameter" with nothing after it. Only the publishable key on app_key is
-- a value to keep out of the log. Rows written before this keep their missing names.
-- ============================================================
CREATE OR REPLACE FUNCTION public.audit_row_change() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
    -- Columns whose VALUE must never be copied: token material and secret refs everywhere, and
    -- the publishable key on app_key. NOT `key` everywhere — parameter.key is a parameter's name.
    redact text[] := ARRAY['token', 'token_hash', 'key_hash', 'secret', 'secret_id']
                     || CASE WHEN TG_TABLE_NAME = 'app_key' THEN ARRAY['key'] ELSE ARRAY[]::text[] END;
    b jsonb := CASE WHEN TG_OP <> 'INSERT' THEN to_jsonb(OLD) END;
    a jsonb := CASE WHEN TG_OP <> 'DELETE' THEN to_jsonb(NEW) END;
    r jsonb;
    v_app uuid;
    v_actor uuid;
    v_via text;
BEGIN
    IF b IS NOT NULL THEN b := b - redact; END IF;
    IF a IS NOT NULL THEN a := a - redact; END IF;

    -- A re-save that only bumps updated_at changed nothing anyone can see.
    IF TG_OP = 'UPDATE' AND (b - 'updated_at') = (a - 'updated_at') THEN
        RETURN NULL;
    END IF;

    r := COALESCE(a, b);
    v_app := CASE TG_TABLE_NAME
        WHEN 'app' THEN (r->>'id')::uuid
        WHEN 'parameter_value' THEN (SELECT p.app_id FROM public.parameter p WHERE p.id = (r->>'parameter_id')::uuid)
        ELSE (r->>'app_id')::uuid
    END;
    -- A builtin template, or a parameter_value whose parameter is already gone (cascade), has no
    -- app to file under; neither is an operator's configuration change.
    IF v_app IS NULL THEN RETURN NULL; END IF;

    v_actor := COALESCE(auth.uid(), NULLIF(current_setting('rconfig.actor', true), '')::uuid);
    v_via := COALESCE(
        NULLIF(current_setting('rconfig.via', true), ''),
        CASE WHEN auth.uid() IS NOT NULL THEN 'dashboard'
             WHEN auth.role() = 'service_role' THEN 'service'
             ELSE 'system' END);

    INSERT INTO public.audit_log (app_id, table_name, op, row_pk, actor, via, before, after)
    VALUES (v_app, TG_TABLE_NAME, TG_OP,
            CASE WHEN r ? 'id' THEN jsonb_build_object('id', r->'id')
                 WHEN TG_TABLE_NAME = 'app_member' THEN jsonb_build_object('app_id', r->'app_id', 'user_id', r->'user_id')
                 ELSE jsonb_build_object('app_id', r->'app_id') END,
            v_actor, v_via, b, a);
    RETURN NULL;
END $$;

REVOKE EXECUTE ON FUNCTION public.audit_row_change() FROM PUBLIC, anon, authenticated;
