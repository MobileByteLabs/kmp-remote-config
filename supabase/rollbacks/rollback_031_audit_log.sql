-- Reverts 031. Drops the audit history with it — export first if it matters.
DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['app','app_member','app_invitation','app_key','app_settings','template',
                           'config','parameter','parameter_value','condition','config_version'] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS trg_audit ON public.%I', t);
  END LOOP; END $$;
DROP FUNCTION IF EXISTS public.rconfig_api_audited(text, text, jsonb);
DROP FUNCTION IF EXISTS public.audit_row_change();
DROP TABLE IF EXISTS public.audit_log;
