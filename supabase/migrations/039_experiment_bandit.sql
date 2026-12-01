-- ============================================================
-- 039 — bandit tick schedule (rconfig-firebase-parity / 05 T5).
-- Hourly: pg_cron → pg_net → v1-experiments-tick, authenticated by a shared secret kept in Vault
-- (`rconfig-tick-secret`, the same value as the function's RC_TICK_SECRET). Without the Vault entries
-- the job does nothing, so a local stack or a fresh project is unaffected.
-- ============================================================
CREATE OR REPLACE FUNCTION public.experiment_bandit_tick() RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions, pg_temp AS $$
DECLARE v_url text; v_secret text;
BEGIN
    IF NOT EXISTS (SELECT 1 FROM public.experiment WHERE status = 'running' AND mode = 'bandit') THEN RETURN NULL; END IF;
    SELECT decrypted_secret INTO v_url FROM vault.decrypted_secrets WHERE name = 'rconfig-realtime-url';
    SELECT decrypted_secret INTO v_secret FROM vault.decrypted_secrets WHERE name = 'rconfig-tick-secret';
    IF v_url IS NULL OR v_secret IS NULL THEN RETURN NULL; END IF;
    RETURN net.http_post(url := v_url || '/functions/v1/v1-experiments-tick', body := '{}'::jsonb,
                         headers := jsonb_build_object('Content-Type', 'application/json', 'x-rc-tick-secret', v_secret));
END $$;
REVOKE EXECUTE ON FUNCTION public.experiment_bandit_tick() FROM PUBLIC, anon, authenticated;

SELECT cron.unschedule(jobid) FROM cron.job WHERE jobname = 'rconfig-bandit-tick';
SELECT cron.schedule('rconfig-bandit-tick', '17 * * * *', 'SELECT public.experiment_bandit_tick()');
