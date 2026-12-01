-- 052 — no function in public resolves names through the caller's search_path, and the policies
-- rewritten to `(select auth.uid())` still admit exactly the owner. ROLLBACKs.
BEGIN;
DO $$
DECLARE n int;
BEGIN
  SELECT count(*) INTO n FROM pg_proc p
   WHERE p.pronamespace = 'public'::regnamespace AND p.prokind = 'f'
     AND NOT EXISTS (SELECT 1 FROM unnest(coalesce(p.proconfig, '{}')) c WHERE c LIKE 'search_path=%')
     AND p.proname NOT LIKE 'pgrst%';
  IF n > 0 THEN
    RAISE EXCEPTION 'FAIL: % public function(s) still have a mutable search_path: %', n,
      (SELECT string_agg(p.proname, ', ') FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.prokind = 'f'
         AND NOT EXISTS (SELECT 1 FROM unnest(coalesce(p.proconfig, '{}')) c WHERE c LIKE 'search_path=%'));
  END IF;
  IF EXISTS (SELECT 1 FROM pg_policy p JOIN pg_class c ON c.oid = p.polrelid
              WHERE c.relnamespace = 'public'::regnamespace
                AND (coalesce(pg_get_expr(p.polqual, p.polrelid), '') ~ '(?<!SELECT )auth\.uid\(\)'
                  OR coalesce(pg_get_expr(p.polwithcheck, p.polrelid), '') ~ '(?<!SELECT )auth\.uid\(\)')) THEN
    RAISE EXCEPTION 'FAIL: a policy still calls auth.uid() per row';
  END IF;
  -- The keys the generators mint still come out (pgcrypto resolves through the pinned path).
  IF public.generate_access_token() !~ '^rcp_' THEN RAISE EXCEPTION 'FAIL: generate_access_token'; END IF;
  RAISE NOTICE 'PASS: every public function pins search_path; policies evaluate auth.uid() once';
END $$;

-- The rewritten policies still admit the owner and only the owner.
INSERT INTO auth.users (id, email) VALUES ('00000000-0000-0000-0000-000000052a01', 'adv-a@test.local'), ('00000000-0000-0000-0000-000000052a02', 'adv-b@test.local');
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000052a01","role":"authenticated"}', true);
INSERT INTO public.app (id, owner_id, slug, display_name) VALUES ('00000000-0000-0000-0000-000000052b01', '00000000-0000-0000-0000-000000052a01', 'adv-app', 'Adv');
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.app WHERE id = '00000000-0000-0000-0000-000000052b01') THEN RAISE EXCEPTION 'FAIL: owner cannot see own app'; END IF;
  BEGIN
    INSERT INTO public.app (owner_id, slug, display_name) VALUES ('00000000-0000-0000-0000-000000052a02', 'adv-forged', 'Forged');
    RAISE EXCEPTION 'FAIL: created an app owned by someone else';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000052a02","role":"authenticated"}', true);
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM public.app WHERE id = '00000000-0000-0000-0000-000000052b01') THEN RAISE EXCEPTION 'FAIL: a stranger sees the app'; END IF;
  RAISE NOTICE 'PASS: owner sees and creates only their own apps; strangers see nothing';
END $$;
ROLLBACK;
