-- 055 — issuing a key registers the app (package, platform, Android fingerprints). ROLLBACKs.
BEGIN;
INSERT INTO auth.users (id, email) VALUES
  ('00000000-0000-0000-0000-000000055a01', 'reg-a@test.local'),
  ('00000000-0000-0000-0000-000000055a02', 'reg-b@test.local');
INSERT INTO public.app (id, owner_id, slug, display_name, platforms) VALUES
  ('aaaaaaaa-0000-0000-0000-000000055a01', '00000000-0000-0000-0000-000000055a01', 'reg-a', 'Reg A', ARRAY['android','ios','wasm']),
  ('aaaaaaaa-0000-0000-0000-000000055a02', '00000000-0000-0000-0000-000000055a02', 'reg-b', 'Reg B', ARRAY['android']);

DO $$
DECLARE n int; prints text[];
BEGIN
  -- A shared key (no platform) registers every platform the app ships on; wasm is web.
  INSERT INTO public.app_key (app_id, key, label, environment, bundle_id, cert_digests)
  VALUES ('aaaaaaaa-0000-0000-0000-000000055a01', 'rck_test_055aaaaaaaaaaaaaaaaaaaaaaaaaaaaa', 'test', 'test', 'com.reg.a', ARRAY['aabbccddeeff00112233445566778899aabbccdd', 'not-a-fingerprint']);
  SELECT count(*) INTO n FROM public.app_platform WHERE app_id = 'aaaaaaaa-0000-0000-0000-000000055a01';
  IF n <> 3 THEN RAISE EXCEPTION 'FAIL: a shared key registered % platforms, not android+ios+web', n; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.app_platform WHERE bundle_id = 'com.reg.a' AND platform = 'web') THEN
    RAISE EXCEPTION 'FAIL: wasm was not registered as web';
  END IF;
  SELECT cert_fingerprints INTO prints FROM public.app_platform WHERE bundle_id = 'com.reg.a' AND platform = 'android';
  IF prints <> ARRAY['AA:BB:CC:DD:EE:FF:00:11:22:33:44:55:66:77:88:99:AA:BB:CC:DD'] THEN RAISE EXCEPTION 'FAIL: android fingerprints stored as %', prints; END IF;
  SELECT cert_fingerprints INTO prints FROM public.app_platform WHERE bundle_id = 'com.reg.a' AND platform = 'ios';
  IF cardinality(prints) <> 0 THEN RAISE EXCEPTION 'FAIL: an Android fingerprint landed on ios'; END IF;

  -- A second key for the same app adds its fingerprint; it does not duplicate the registration.
  INSERT INTO public.app_key (app_id, key, label, environment, bundle_id, cert_digests)
  VALUES ('aaaaaaaa-0000-0000-0000-000000055a01', 'rck_live_055aaaaaaaaaaaaaaaaaaaaaaaaaaaaa', 'live', 'live', 'com.reg.a', ARRAY['11:22:33:44:55:66:77:88:99:00:AA:BB:CC:DD:EE:FF:11:22:33:44']);
  SELECT count(*) INTO n FROM public.app_platform WHERE app_id = 'aaaaaaaa-0000-0000-0000-000000055a01';
  IF n <> 3 THEN RAISE EXCEPTION 'FAIL: a second key left % registrations', n; END IF;
  SELECT cert_fingerprints INTO prints FROM public.app_platform WHERE bundle_id = 'com.reg.a' AND platform = 'android';
  IF NOT (prints @> ARRAY['AA:BB:CC:DD:EE:FF:00:11:22:33:44:55:66:77:88:99:AA:BB:CC:DD', '11:22:33:44:55:66:77:88:99:00:AA:BB:CC:DD:EE:FF:11:22:33:44']) THEN RAISE EXCEPTION 'FAIL: fingerprints not merged: %', prints; END IF;

  -- Another product cannot take a package that is already owned.
  BEGIN
    INSERT INTO public.app_key (app_id, key, label, environment, platform, bundle_id)
    VALUES ('aaaaaaaa-0000-0000-0000-000000055a02', 'rck_test_055bbbbbbbbbbbbbbbbbbbbbbbbbbbbb', 'test', 'test', 'android', 'com.reg.a');
    RAISE EXCEPTION 'FAIL: a second product registered an owned package';
  EXCEPTION WHEN unique_violation THEN NULL;
  END;

  -- A key pinned to one platform registers only that platform.
  INSERT INTO public.app_key (app_id, key, label, environment, platform, bundle_id)
  VALUES ('aaaaaaaa-0000-0000-0000-000000055a02', 'rck_test_055cccccccccccccccccccccccccccccc', 'test', 'test', 'android', 'com.reg.b');
  SELECT count(*) INTO n FROM public.app_platform WHERE app_id = 'aaaaaaaa-0000-0000-0000-000000055a02';
  IF n <> 1 THEN RAISE EXCEPTION 'FAIL: a pinned key registered % platforms', n; END IF;

  RAISE NOTICE 'PASS: registration_required';
END $$;
ROLLBACK;
