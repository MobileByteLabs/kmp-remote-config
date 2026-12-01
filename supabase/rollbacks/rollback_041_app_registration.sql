SELECT cron.unschedule(jobid) FROM cron.job WHERE jobname = 'rconfig-revoke-expired-keys';
DROP FUNCTION IF EXISTS public.revoke_expired_keys();
DROP FUNCTION IF EXISTS public.rotate_app_key(uuid, int);
ALTER TABLE public.app_key DROP COLUMN IF EXISTS replaced_by;
ALTER TABLE public.app_key DROP COLUMN IF EXISTS expires_at;
DROP TABLE IF EXISTS public.app_platform;
DROP FUNCTION IF EXISTS public.app_platform_normalise();
NOTIFY pgrst, 'reload schema';
