-- 053 — plans: the free plan owns at most 5 apps.
--
-- Enforced by a trigger on public.app, so every way an app is created — the dashboard, the admin API's
-- onboard_app, the CLI's `rconfig init`, MCP — meets the same limit with the same message. Apps a
-- user is only a MEMBER of never count: the limit is on what you own.
--
-- account_plan is operator-managed: a user reads their own row and cannot write it (no grant), so a
-- plan is changed only by the service role — today by hand, later by the billing webhook.

CREATE TABLE IF NOT EXISTS public.account_plan (
    user_id    uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
    plan       text NOT NULL DEFAULT 'free' CHECK (plan IN ('free', 'pro', 'team', 'enterprise')),
    -- NULL = the plan's default; set only for a negotiated limit.
    app_limit  int CHECK (app_limit IS NULL OR app_limit >= 0),
    updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.account_plan ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.account_plan FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.account_plan TO authenticated;
DROP POLICY IF EXISTS account_plan_own ON public.account_plan;
CREATE POLICY account_plan_own ON public.account_plan FOR SELECT TO authenticated
    USING (user_id = (SELECT auth.uid()));

-- How many apps a user may own. NULL = unlimited.
CREATE OR REPLACE FUNCTION public.plan_app_limit(p_user uuid) RETURNS int
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
    SELECT CASE WHEN ap.app_limit IS NOT NULL THEN ap.app_limit
                ELSE CASE coalesce(ap.plan, 'free') WHEN 'free' THEN 5 WHEN 'pro' THEN 25 ELSE NULL END END
      FROM (SELECT 1) one LEFT JOIN public.account_plan ap ON ap.user_id = p_user
$$;
REVOKE EXECUTE ON FUNCTION public.plan_app_limit(uuid) FROM PUBLIC, anon, authenticated;

-- What the dashboard shows: the caller's plan, limit and usage. Their own only.
CREATE OR REPLACE FUNCTION public.my_plan() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
    SELECT jsonb_build_object(
        'plan', coalesce((SELECT plan FROM public.account_plan WHERE user_id = auth.uid()), 'free'),
        'app_limit', public.plan_app_limit(auth.uid()),
        'apps_owned', (SELECT count(*) FROM public.app WHERE owner_id = auth.uid()))
     WHERE auth.uid() IS NOT NULL
$$;
REVOKE EXECUTE ON FUNCTION public.my_plan() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.my_plan() TO authenticated;

CREATE OR REPLACE FUNCTION public.app_enforce_plan_limit() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_limit int; v_owned int;
BEGIN
    v_limit := public.plan_app_limit(NEW.owner_id);
    IF v_limit IS NULL THEN RETURN NEW; END IF;
    -- Serialise one owner's concurrent creates so two tabs cannot both take the last slot.
    PERFORM pg_advisory_xact_lock(hashtextextended('app_plan_limit:' || NEW.owner_id::text, 0));
    SELECT count(*) INTO v_owned FROM public.app WHERE owner_id = NEW.owner_id;
    IF v_owned >= v_limit THEN
        RAISE EXCEPTION 'plan limit: your plan includes % app(s) and you own %. Upgrade at https://rconfig.mobilebytesensei.com/pricing', v_limit, v_owned
            USING ERRCODE = 'check_violation', HINT = 'plan_app_limit';
    END IF;
    RETURN NEW;
END $$;
REVOKE EXECUTE ON FUNCTION public.app_enforce_plan_limit() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS app_enforce_plan_limit ON public.app;
CREATE TRIGGER app_enforce_plan_limit BEFORE INSERT ON public.app
    FOR EACH ROW EXECUTE FUNCTION public.app_enforce_plan_limit();
