-- 054 — an edit to what a device SEES bumps config.version.
--
-- config.version existed since 005 ("bump to re-show") and was sent to every device, but nothing
-- ever bumped it. Devices key a dismissal to the version the user saw, so with the version frozen
-- at 1 an operator who rewrote an announcement never reached anyone who had closed the original
-- (found in the G-11 walkthrough, 2026-12-01).
--
-- Only the rendered content counts — payload, template, display. Targeting, schedule, priority,
-- rollout and caps are not what the user dismissed, so changing them must not bring it back.
CREATE OR REPLACE FUNCTION public.config_bump_version() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
    IF NEW.payload IS DISTINCT FROM OLD.payload
       OR NEW.template_id IS DISTINCT FROM OLD.template_id
       OR NEW.display IS DISTINCT FROM OLD.display THEN
        NEW.version := OLD.version + 1;
    END IF;
    RETURN NEW;
END $$;
REVOKE EXECUTE ON FUNCTION public.config_bump_version() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS config_bump_version ON public.config;
CREATE TRIGGER config_bump_version BEFORE UPDATE ON public.config
    FOR EACH ROW EXECUTE FUNCTION public.config_bump_version();
