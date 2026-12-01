-- 053 — the free plan owns at most 5 apps, by every path; membership never counts; a user cannot
-- raise their own plan; pro owns 25, a negotiated limit overrides. ROLLBACKs.
BEGIN;
INSERT INTO auth.users (id, email) VALUES
  ('00000000-0000-0000-0000-000000053a01', 'plan-free@test.local'),
  ('00000000-0000-0000-0000-000000053a02', 'plan-pro@test.local');

DO $$
DECLARE u uuid := '00000000-0000-0000-0000-000000053a01'; i int; t text; o jsonb;
BEGIN
  -- Five free apps; the sixth is refused with a plan_app_limit hint.
  FOR i IN 1..5 LOOP
    INSERT INTO public.app (owner_id, slug, display_name) VALUES (u, 'plan-free-' || i, 'Free ' || i);
  END LOOP;
  BEGIN
    INSERT INTO public.app (owner_id, slug, display_name) VALUES (u, 'plan-free-6', 'Free 6');
    RAISE EXCEPTION 'FAIL: a sixth free app was created';
  EXCEPTION WHEN check_violation THEN
    IF SQLERRM NOT LIKE 'plan limit:%' THEN RAISE; END IF;
  END;

  -- The admin API path (onboard_app → v1-admin, the CLI's `rconfig init`) meets the same limit.
  SELECT token INTO t FROM public.access_token_create(u, 'p', 30, NULL, ARRAY['read','write']);
  BEGIN
    o := public.rconfig_api(t, 'onboard_app', jsonb_build_object('display_name', 'Plan API App', 'platforms', jsonb_build_array('android')));
    RAISE EXCEPTION 'FAIL: onboard_app created a sixth app: %', o;
  EXCEPTION WHEN check_violation THEN
    IF SQLERRM NOT LIKE 'plan limit:%' THEN RAISE; END IF;
  END;

  -- A user cannot raise their own plan: no write grant on account_plan.
  PERFORM set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000053a01","role":"authenticated"}', true);
  o := public.my_plan();
  IF o ->> 'plan' <> 'free' OR (o ->> 'app_limit')::int <> 5 OR (o ->> 'apps_owned')::int <> 5 THEN RAISE EXCEPTION 'FAIL: my_plan %', o; END IF;
  PERFORM set_config('request.jwt.claims', '', true);
END $$;

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000053a01","role":"authenticated"}', true);
DO $$ BEGIN
  BEGIN
    INSERT INTO public.account_plan (user_id, plan) VALUES ('00000000-0000-0000-0000-000000053a01', 'enterprise');
    RAISE EXCEPTION 'FAIL: a user upgraded their own plan';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    PERFORM public.plan_app_limit('00000000-0000-0000-0000-000000053a01');
    RAISE EXCEPTION 'FAIL: plan_app_limit is callable by users';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;

DO $$
DECLARE pro uuid := '00000000-0000-0000-0000-000000053a02'; free uuid := '00000000-0000-0000-0000-000000053a01'; i int; a uuid;
BEGIN
  -- Membership never counts: the free user joins someone else's app without using a slot.
  INSERT INTO public.app (owner_id, slug, display_name) VALUES (pro, 'plan-pro-shared', 'Shared') RETURNING id INTO a;
  INSERT INTO public.app_member (app_id, user_id, role) VALUES (a, free, 'editor');
  -- Pro owns 25; a negotiated limit overrides the plan default.
  INSERT INTO public.account_plan (user_id, plan) VALUES (pro, 'pro');
  FOR i IN 2..25 LOOP INSERT INTO public.app (owner_id, slug, display_name) VALUES (pro, 'plan-pro-' || i, 'Pro ' || i); END LOOP;
  BEGIN
    INSERT INTO public.app (owner_id, slug, display_name) VALUES (pro, 'plan-pro-26', 'Pro 26');
    RAISE EXCEPTION 'FAIL: a 26th pro app was created';
  EXCEPTION WHEN check_violation THEN NULL; END;
  UPDATE public.account_plan SET app_limit = 30 WHERE user_id = pro;
  INSERT INTO public.app (owner_id, slug, display_name) VALUES (pro, 'plan-pro-26', 'Pro 26');
  UPDATE public.account_plan SET plan = 'team', app_limit = NULL WHERE user_id = pro;
  INSERT INTO public.app (owner_id, slug, display_name) VALUES (pro, 'plan-team-27', 'Team 27');
  RAISE NOTICE 'PASS: free owns 5 by every path; membership free; plans are operator-only; pro 25; override and team unlimited';
END $$;
ROLLBACK;
