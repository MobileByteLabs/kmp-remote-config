-- Reverts 036. The webhook payload keeps the shared changed-keys function's output shape.
DROP TRIGGER IF EXISTS trg_config_version_broadcast ON public.config_version;
DROP FUNCTION IF EXISTS public.config_version_broadcast();
ALTER TABLE public.app_settings DROP COLUMN IF EXISTS realtime_enabled;
ALTER TABLE public.app DROP COLUMN IF EXISTS realtime_topic;
DELETE FROM vault.secrets WHERE name IN ('rconfig-realtime-url', 'rconfig-realtime-apikey');
