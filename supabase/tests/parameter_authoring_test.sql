-- 030 — a signed-in app owner can create and edit parameters from the dashboard.
--
-- parameter_default_matches_type is CHECK (jsonb_matches_type(default_value, type)), and Postgres
-- evaluates a CHECK's functions with the CALLER's privileges. 018 revoked jsonb_matches_type from
-- `authenticated` as a "resolver internal", which silently made every dashboard parameter insert and
-- update fail with `permission denied for function jsonb_matches_type` — found 2026-11-28 setting a
-- group from the live dashboard. Every earlier test ran as the superuser, so none could see it.
-- Runs in a transaction and ROLLBACKs.
BEGIN;
INSERT INTO auth.users (id, email) VALUES ('11111111-1111-1111-1111-1111111111dd','author@example.test');
INSERT INTO public.app (id, owner_id, slug, display_name)
VALUES ('aaaaaaaa-0000-0000-0000-0000000000dd','11111111-1111-1111-1111-1111111111dd','app-author','App Author');

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"11111111-1111-1111-1111-1111111111dd","role":"authenticated"}', true);

DO $$
DECLARE pid uuid;
BEGIN
  INSERT INTO public.parameter (app_id, key, type, default_value)
  VALUES ('aaaaaaaa-0000-0000-0000-0000000000dd', 'max_uploads', 'number', '5') RETURNING id INTO pid;
  UPDATE public.parameter SET default_value = '7', group_name = 'limits' WHERE id = pid;
  IF (SELECT group_name FROM public.parameter WHERE id = pid) IS DISTINCT FROM 'limits' THEN
    RAISE EXCEPTION 'FAIL: owner could not set a group';
  END IF;
  -- The type CHECK still holds for the operator: a string into a number parameter is refused.
  BEGIN
    UPDATE public.parameter SET default_value = '"lots"' WHERE id = pid;
    RAISE EXCEPTION 'FAIL: a string default was accepted for a number parameter';
  EXCEPTION
    WHEN check_violation THEN NULL;
    WHEN raise_exception THEN IF SQLERRM LIKE 'FAIL:%' THEN RAISE; END IF;
  END;
  RAISE NOTICE 'PASS: an authenticated owner creates and edits parameters; the type CHECK still binds';
END $$;
ROLLBACK;
