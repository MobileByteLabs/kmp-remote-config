-- Rollback 055 — keys stop registering the app. Registrations already created stay: they are
-- operator-visible rows on the Platforms page, and removing them would un-protect live apps.
-- Redeploy /v1-configs from before 055 as well, or apps with no registration stay refused.
DROP TRIGGER IF EXISTS app_key_register_platform ON public.app_key;
DROP FUNCTION IF EXISTS public.app_key_register_platform();
