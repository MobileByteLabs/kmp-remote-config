SELECT cron.unschedule(jobid) FROM cron.job WHERE jobname = 'rconfig-bandit-tick';
DROP FUNCTION IF EXISTS public.experiment_bandit_tick();
DELETE FROM vault.secrets WHERE name = 'rconfig-tick-secret';
