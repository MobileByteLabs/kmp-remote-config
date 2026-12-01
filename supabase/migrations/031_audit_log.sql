-- ============================================================
-- 031 — audit log (rconfig-firebase-parity / 08 T1).
--
-- Every insert/update/delete on an app's configuration tables is recorded with the actor, the
-- path it came through, and the row before and after. `config_version.published_by` answered
-- "who published"; nothing answered "who changed the default before that publish", which is the
-- question an incident review actually asks.
--
--   actor  auth.uid() for a dashboard session; the token OWNER for an API call (set by
--          rconfig_api_audited below); NULL for migrations and service jobs.
--   via    'dashboard' · 'api:<token id>' · 'service' · 'system'.
--
-- Key, token and secret columns are stripped before writing. An update that changes nothing but
-- `updated_at` is skipped, so a re-save does not flood the log. The table is append-only for
-- every client role: members SELECT their own apps' rows, and nobody but the trigger writes.
-- ============================================================

CREATE TABLE IF NOT EXISTS public.audit_log (
    id          bigserial PRIMARY KEY,
    app_id      uuid NOT NULL,
    table_name  text NOT NULL,
    op          text NOT NULL CHECK (op IN ('INSERT','UPDATE','DELETE')),
    row_pk      jsonb NOT NULL,
    actor       uuid,
    via         text NOT NULL,
    before      jsonb,
    after       jsonb,
    at          timestamptz NOT NULL DEFAULT now()
);
-- No FK to app: the log of a deleted app's last changes must survive the delete it records.
CREATE INDEX IF NOT EXISTS audit_log_app_at ON public.audit_log (app_id, at DESC);

ALTER TABLE public.audit_log ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS audit_log_select ON public.audit_log;
CREATE POLICY audit_log_select ON public.audit_log FOR SELECT TO authenticated
    USING (public.is_app_member(app_id));
REVOKE ALL ON public.audit_log FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.audit_log TO authenticated;
GRANT SELECT ON public.audit_log TO service_role;
REVOKE ALL ON SEQUENCE public.audit_log_id_seq FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.audit_row_change() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
    -- Columns whose VALUE must never be copied: publishable keys, token material, secret refs.
    redact text[] := ARRAY['key', 'token', 'token_hash', 'key_hash', 'secret', 'secret_id'];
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

DO $$
DECLARE t text;
BEGIN
    FOREACH t IN ARRAY ARRAY['app','app_member','app_invitation','app_key','app_settings','template',
                             'config','parameter','parameter_value','condition','config_version'] LOOP
        EXECUTE format('DROP TRIGGER IF EXISTS trg_audit ON public.%I', t);
        EXECUTE format('CREATE TRIGGER trg_audit AFTER INSERT OR UPDATE OR DELETE ON public.%I
                        FOR EACH ROW EXECUTE FUNCTION public.audit_row_change()', t);
    END LOOP;
END $$;

-- The API path. v1-admin calls this instead of rconfig_api directly: it resolves the token's
-- owner once and tags the transaction, so every row rconfig_api touches is attributed to the
-- person behind the token rather than to "service". rconfig_api re-verifies the token itself.
CREATE OR REPLACE FUNCTION public.rconfig_api_audited(p_token text, p_op text, p_args jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v record;
BEGIN
    SELECT * INTO v FROM public.access_token_verify(p_token) LIMIT 1;
    IF FOUND THEN
        PERFORM set_config('rconfig.actor', v.user_id::text, true);
        PERFORM set_config('rconfig.via', 'api:' || v.token_id::text, true);
    END IF;
    RETURN public.rconfig_api(p_token, p_op, p_args);
END $$;

REVOKE EXECUTE ON FUNCTION public.rconfig_api_audited(text, text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT  EXECUTE ON FUNCTION public.rconfig_api_audited(text, text, jsonb) TO service_role;
