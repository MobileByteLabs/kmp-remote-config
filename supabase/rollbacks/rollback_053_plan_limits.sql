-- Rollback 053 — removes the app limit, the plan functions and account_plan.
DROP TRIGGER IF EXISTS app_enforce_plan_limit ON public.app;
DROP FUNCTION IF EXISTS public.app_enforce_plan_limit();
DROP FUNCTION IF EXISTS public.my_plan();
DROP FUNCTION IF EXISTS public.plan_app_limit(uuid);
DROP TABLE IF EXISTS public.account_plan;
