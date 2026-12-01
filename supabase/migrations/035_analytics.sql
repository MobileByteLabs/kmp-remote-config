-- ============================================================
-- 035 — analytics pipeline (rconfig-firebase-parity / 06).
--
-- Raw events (fetch, activate, param_exposure, custom, kill_switch, and the UI kinds) land in
-- `event`, deduplicated per (app, event_id) so a retried batch never double-counts. An hourly job
-- rolls them into `metrics_daily` (per day × platform × app version × country) and
-- `metrics_daily_app` (DAU per day), which the dashboard reads directly under RLS. A daily job purges
-- raw events older than 90 days; rollups are kept.
--
-- Nothing here is personal data: the device id is the SDK's existing pseudonymous per-install id,
-- dimensions come from request headers the SDK already sends, and custom-event params are capped at
-- ten primitives. Raw events are readable by no client role.
-- ============================================================

CREATE TABLE IF NOT EXISTS public.event (
    id             bigserial PRIMARY KEY,
    app_id         uuid NOT NULL,
    environment    text NOT NULL DEFAULT 'prod',
    event_id       text NOT NULL,
    device_id      text NOT NULL,
    kind           text NOT NULL,
    config_id      uuid,
    status         text,
    param_key      text,
    experiment_id  uuid,
    variant_id     uuid,
    name           text,
    params         jsonb,
    platform       text NOT NULL DEFAULT '',
    app_version    text NOT NULL DEFAULT '',
    os_version     text NOT NULL DEFAULT '',
    country        text NOT NULL DEFAULT '',
    at             timestamptz NOT NULL DEFAULT now(),
    received_at    timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT event_dedupe UNIQUE (app_id, event_id)
);
CREATE INDEX IF NOT EXISTS event_app_at ON public.event (app_id, environment, at);
CREATE INDEX IF NOT EXISTS event_received ON public.event (received_at);
ALTER TABLE public.event ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.event FORCE ROW LEVEL SECURITY;
REVOKE ALL ON public.event FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.event TO service_role;
REVOKE ALL ON SEQUENCE public.event_id_seq FROM PUBLIC, anon, authenticated;

CREATE TABLE IF NOT EXISTS public.metrics_daily (
    app_id         uuid NOT NULL,
    environment    text NOT NULL,
    day            date NOT NULL,
    platform       text NOT NULL,
    app_version    text NOT NULL,
    country        text NOT NULL,
    devices        int NOT NULL DEFAULT 0,
    fetches        int NOT NULL DEFAULT 0,
    fetch_failures int NOT NULL DEFAULT 0,
    activations    int NOT NULL DEFAULT 0,
    exposures      int NOT NULL DEFAULT 0,
    custom_events  int NOT NULL DEFAULT 0,
    kill_switches  int NOT NULL DEFAULT 0,
    impressions    int NOT NULL DEFAULT 0,
    dismisses      int NOT NULL DEFAULT 0,
    acks           int NOT NULL DEFAULT 0,
    actions        int NOT NULL DEFAULT 0,
    PRIMARY KEY (app_id, environment, day, platform, app_version, country)
);
CREATE TABLE IF NOT EXISTS public.metrics_daily_app (
    app_id       uuid NOT NULL,
    environment  text NOT NULL,
    day          date NOT NULL,
    dau          int NOT NULL DEFAULT 0,
    events       int NOT NULL DEFAULT 0,
    PRIMARY KEY (app_id, environment, day)
);
ALTER TABLE public.metrics_daily ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.metrics_daily_app ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS metrics_daily_select ON public.metrics_daily;
CREATE POLICY metrics_daily_select ON public.metrics_daily FOR SELECT TO authenticated USING (public.is_app_member(app_id));
DROP POLICY IF EXISTS metrics_daily_app_select ON public.metrics_daily_app;
CREATE POLICY metrics_daily_app_select ON public.metrics_daily_app FOR SELECT TO authenticated USING (public.is_app_member(app_id));
REVOKE ALL ON public.metrics_daily, public.metrics_daily_app FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.metrics_daily, public.metrics_daily_app TO authenticated;
GRANT ALL ON public.metrics_daily, public.metrics_daily_app TO service_role;

-- ── ingest (called by v1-events with the service role) ───────────────────────
CREATE OR REPLACE FUNCTION public.record_events(p_app uuid, p_env text, p_device text, p_dims jsonb, p_events jsonb)
RETURNS int LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE n int;
BEGIN
    INSERT INTO public.event (app_id, environment, event_id, device_id, kind, config_id, status, param_key,
                              experiment_id, variant_id, name, params, platform, app_version, os_version, country, at)
    SELECT p_app, COALESCE(p_env, 'prod'), e->>'event_id', p_device, e->>'type',
           NULLIF(e->>'config_id', '')::uuid, e->>'status', e->>'param_key',
           NULLIF(e->>'experiment_id', '')::uuid, NULLIF(e->>'variant_id', '')::uuid,
           e->>'name', e->'params',
           COALESCE(p_dims->>'platform', ''), COALESCE(p_dims->>'app_version', ''),
           COALESCE(p_dims->>'os_version', ''), upper(COALESCE(p_dims->>'country', '')),
           COALESCE((e->>'at')::timestamptz, now())
      FROM jsonb_array_elements(p_events) e
    ON CONFLICT (app_id, event_id) DO NOTHING;
    GET DIAGNOSTICS n = ROW_COUNT;
    RETURN n;
END $$;

-- ── rollups ──────────────────────────────────────────────────────────────────
-- Replaces the day's rows wholesale, so re-running (the hourly job does, for today and yesterday)
-- never double-counts and late-arriving events are picked up on the next run.
CREATE OR REPLACE FUNCTION public.rollup_metrics(p_day date) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
    DELETE FROM public.metrics_daily WHERE day = p_day;
    DELETE FROM public.metrics_daily_app WHERE day = p_day;

    INSERT INTO public.metrics_daily
    SELECT app_id, environment, p_day, platform, app_version, country,
           count(DISTINCT device_id),
           count(*) FILTER (WHERE kind = 'fetch'),
           count(*) FILTER (WHERE kind = 'fetch' AND status = 'failure'),
           count(*) FILTER (WHERE kind = 'activate'),
           count(*) FILTER (WHERE kind = 'param_exposure'),
           count(*) FILTER (WHERE kind = 'custom'),
           count(*) FILTER (WHERE kind = 'kill_switch'),
           count(*) FILTER (WHERE kind = 'impression'),
           count(*) FILTER (WHERE kind = 'dismiss'),
           count(*) FILTER (WHERE kind = 'ack'),
           count(*) FILTER (WHERE kind = 'action')
      FROM public.event
     WHERE at >= p_day AND at < p_day + 1
     GROUP BY app_id, environment, platform, app_version, country;

    -- DAU across every dimension: a device seen on two platforms is one daily user.
    INSERT INTO public.metrics_daily_app (app_id, environment, day, dau, events)
    SELECT app_id, environment, p_day, count(DISTINCT device_id), count(*)
      FROM public.event
     WHERE at >= p_day AND at < p_day + 1
     GROUP BY app_id, environment;
END $$;

CREATE OR REPLACE FUNCTION public.rollup_recent_metrics() RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT public.rollup_metrics(current_date - 1);
  SELECT public.rollup_metrics(current_date);
$$;

CREATE OR REPLACE FUNCTION public.purge_events() RETURNS int
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE n int;
BEGIN
    DELETE FROM public.event WHERE received_at < now() - interval '90 days';
    GET DIAGNOSTICS n = ROW_COUNT;
    RETURN n;
END $$;

REVOKE EXECUTE ON FUNCTION public.record_events(uuid, text, text, jsonb, jsonb) FROM PUBLIC, anon, authenticated;
GRANT  EXECUTE ON FUNCTION public.record_events(uuid, text, text, jsonb, jsonb) TO service_role;
REVOKE EXECUTE ON FUNCTION public.rollup_metrics(date)                          FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.rollup_recent_metrics()                        FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.purge_events()                                 FROM PUBLIC, anon, authenticated;

SELECT cron.unschedule(jobid) FROM cron.job WHERE jobname IN ('rconfig-metrics-rollup', 'rconfig-events-purge');
SELECT cron.schedule('rconfig-metrics-rollup', '7 * * * *', 'SELECT public.rollup_recent_metrics()');
SELECT cron.schedule('rconfig-events-purge', '0 3 * * *', 'SELECT public.purge_events()');

-- PostgREST caches the routine list; without this the edge function's rpc('record_events') 404s
-- (PGRST202) until the next restart — observed on the first live deploy.
NOTIFY pgrst, 'reload schema';
