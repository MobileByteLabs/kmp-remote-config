-- 041 — app registration (global package ownership, fingerprint normalisation, roles) and key rotation.
BEGIN;
INSERT INTO auth.users (id, email) VALUES
  ('11111111-1111-1111-1111-1111111141a1','a@reg.test'),
  ('11111111-1111-1111-1111-1111111141b1','b@reg.test'),
  ('11111111-1111-1111-1111-1111111141c1','viewer@reg.test');
INSERT INTO public.app (id, owner_id, slug, display_name) VALUES
  ('aaaaaaaa-0000-0000-0000-0000000041a1','11111111-1111-1111-1111-1111111141a1','reg-a','Reg A'),
  ('aaaaaaaa-0000-0000-0000-0000000041b1','11111111-1111-1111-1111-1111111141b1','reg-b','Reg B');
INSERT INTO public.app_member (app_id, user_id, role)
VALUES ('aaaaaaaa-0000-0000-0000-0000000041a1','11111111-1111-1111-1111-1111111141c1','viewer');
INSERT INTO public.app_key (id, app_id, key, environment, attestation_policy)
VALUES ('bbbbbbbb-0000-0000-0000-0000000041a1','aaaaaaaa-0000-0000-0000-0000000041a1','rck_test_REGTESTKEY000000000000000001','test','off');

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"11111111-1111-1111-1111-1111111141a1","role":"authenticated"}', true);
DO $$
DECLARE fps text[]; k text; old public.app_key;
BEGIN
  INSERT INTO public.app_platform (app_id, platform, bundle_id, cert_fingerprints)
  VALUES ('aaaaaaaa-0000-0000-0000-0000000041a1', 'android', 'com.reg.shared',
          ARRAY['aa bb cc dd ee ff 00 11 22 33 44 55 66 77 88 99 aa bb cc dd']);
  SELECT cert_fingerprints INTO fps FROM public.app_platform WHERE bundle_id = 'com.reg.shared';
  IF fps <> ARRAY['AA:BB:CC:DD:EE:FF:00:11:22:33:44:55:66:77:88:99:AA:BB:CC:DD'] THEN RAISE EXCEPTION 'FAIL: not normalised %', fps; END IF;

  BEGIN
    INSERT INTO public.app_platform (app_id, platform, bundle_id, cert_fingerprints)
    VALUES ('aaaaaaaa-0000-0000-0000-0000000041a1', 'ios', 'com.reg.other', ARRAY['ABCD']);
    RAISE EXCEPTION 'FAIL: a 2-byte fingerprint was accepted';
  EXCEPTION WHEN check_violation THEN NULL; END;

  -- Rotation: replacement issued, old one keeps working until the grace period ends.
  k := public.rotate_app_key('bbbbbbbb-0000-0000-0000-0000000041a1', 24);
  SELECT * INTO old FROM public.app_key WHERE id = 'bbbbbbbb-0000-0000-0000-0000000041a1';
  IF k NOT LIKE 'rck_live_%' OR old.replaced_by IS NULL OR old.revoked_at IS NOT NULL
     OR old.expires_at < now() + interval '23 hours' THEN RAISE EXCEPTION 'FAIL: rotation %', to_jsonb(old); END IF;
  IF (SELECT attestation_policy FROM public.app_key WHERE key = k) <> 'preferred' THEN RAISE EXCEPTION 'FAIL: new key policy'; END IF;
  BEGIN PERFORM public.rotate_app_key('bbbbbbbb-0000-0000-0000-0000000041a1', 24); RAISE EXCEPTION 'FAIL: rotated twice';
  EXCEPTION WHEN check_violation THEN NULL; END;
END $$;

-- Another account cannot claim the same package — the Play-style ownership rule.
SELECT set_config('request.jwt.claims', '{"sub":"11111111-1111-1111-1111-1111111141b1","role":"authenticated"}', true);
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM public.app_platform) THEN RAISE EXCEPTION 'FAIL: B reads A''s registrations'; END IF;
  BEGIN
    INSERT INTO public.app_platform (app_id, platform, bundle_id) VALUES ('aaaaaaaa-0000-0000-0000-0000000041b1', 'android', 'com.reg.shared');
    RAISE EXCEPTION 'FAIL: a second product claimed com.reg.shared';
  EXCEPTION WHEN unique_violation THEN NULL; END;
  -- Same id on ANOTHER platform is a different claim.
  INSERT INTO public.app_platform (app_id, platform, bundle_id) VALUES ('aaaaaaaa-0000-0000-0000-0000000041b1', 'ios', 'com.reg.shared');
END $$;

-- A viewer can read but not register or rotate.
SELECT set_config('request.jwt.claims', '{"sub":"11111111-1111-1111-1111-1111111141c1","role":"authenticated"}', true);
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.app_platform WHERE bundle_id = 'com.reg.shared') THEN RAISE EXCEPTION 'FAIL: viewer cannot read'; END IF;
  BEGIN
    INSERT INTO public.app_platform (app_id, platform, bundle_id) VALUES ('aaaaaaaa-0000-0000-0000-0000000041a1', 'web', 'com.reg.web');
    RAISE EXCEPTION 'FAIL: viewer registered a platform';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    PERFORM public.rotate_app_key((SELECT id FROM public.app_key WHERE app_id = 'aaaaaaaa-0000-0000-0000-0000000041a1' AND replaced_by IS NULL), 24);
    RAISE EXCEPTION 'FAIL: viewer rotated a key';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  RAISE NOTICE 'PASS: one product per (platform, package) across accounts; fingerprints normalised and validated; rotation keeps the old key for its grace period; viewers read-only';
END $$;
ROLLBACK;
