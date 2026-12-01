-- Rollback 054 — config.version stops changing on edit (existing values are kept).
DROP TRIGGER IF EXISTS config_bump_version ON public.config;
DROP FUNCTION IF EXISTS public.config_bump_version();
