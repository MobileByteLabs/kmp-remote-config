-- Reverts 035. Drops raw events and rollups.
SELECT cron.unschedule(jobid) FROM cron.job WHERE jobname IN ('rconfig-metrics-rollup', 'rconfig-events-purge');
DROP FUNCTION IF EXISTS public.purge_events(), public.rollup_recent_metrics(), public.rollup_metrics(date),
  public.record_events(uuid, text, text, jsonb, jsonb);
DROP TABLE IF EXISTS public.metrics_daily_app, public.metrics_daily, public.event;
