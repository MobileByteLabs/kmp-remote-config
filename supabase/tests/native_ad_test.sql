-- 045 — native ads: inline is accepted for native_ad only; the payload is schema-checked.
BEGIN;
INSERT INTO auth.users (id, email) VALUES ('11111111-1111-1111-1111-1111111145a1','ads@native.test');
INSERT INTO public.app (id, owner_id, slug, display_name) VALUES
  ('aaaaaaaa-0000-0000-0000-0000000045a1','11111111-1111-1111-1111-1111111145a1','native-ads','Native Ads');

DO $$
DECLARE t record;
BEGIN
  SELECT * INTO t FROM public.template WHERE id = 'native_ad';
  IF t.id IS NULL OR t.allowed_displays <> '{inline}' OR t.min_sdk_version <> '5.0.0' THEN
    RAISE EXCEPTION 'FAIL: native_ad template missing or wrong: %', t;
  END IF;
  IF NOT extensions.jsonb_matches_schema(t.payload_schema::json, t.default_payload) THEN
    RAISE EXCEPTION 'FAIL: default payload does not satisfy the schema';
  END IF;

  -- An inline native ad saves.
  INSERT INTO public.config (app_id, template_id, payload, display, screens, max_impressions, cooldown_hours)
  VALUES ('aaaaaaaa-0000-0000-0000-0000000045a1', 'native_ad',
          '{"format":"banner","headline":"Pro, 50% off","cta_label":"Get it","cta_action":"premium","accent_color":"#6750A4"}',
          'inline', '{home_feed}', 0, 0);

  -- Inline stays refused for every other template (010's protection).
  BEGIN
    INSERT INTO public.config (app_id, template_id, payload, display)
    VALUES ('aaaaaaaa-0000-0000-0000-0000000045a1', 'announcement', '{"title":"t","body":"b"}', 'inline');
    RAISE EXCEPTION 'FAIL: announcement accepted inline';
  EXCEPTION WHEN raise_exception OR check_violation THEN
    IF SQLERRM LIKE 'FAIL:%' THEN RAISE; END IF;
  END;

  -- A native ad cannot be an overlay.
  BEGIN
    INSERT INTO public.config (app_id, template_id, payload, display)
    VALUES ('aaaaaaaa-0000-0000-0000-0000000045a1', 'native_ad', '{"format":"card","headline":"h"}', 'dialog');
    RAISE EXCEPTION 'FAIL: native_ad accepted dialog';
  EXCEPTION WHEN raise_exception OR check_violation THEN
    IF SQLERRM LIKE 'FAIL:%' THEN RAISE; END IF;
  END;

  -- The payload is checked: an unknown format and a bad colour are refused.
  BEGIN
    INSERT INTO public.config (app_id, template_id, payload, display)
    VALUES ('aaaaaaaa-0000-0000-0000-0000000045a1', 'native_ad', '{"format":"popup","headline":"h"}', 'inline');
    RAISE EXCEPTION 'FAIL: unknown format accepted';
  EXCEPTION WHEN raise_exception OR check_violation THEN
    IF SQLERRM LIKE 'FAIL:%' THEN RAISE; END IF;
  END;
  BEGIN
    INSERT INTO public.config (app_id, template_id, payload, display)
    VALUES ('aaaaaaaa-0000-0000-0000-0000000045a1', 'native_ad', '{"format":"card","headline":"h","accent_color":"purple"}', 'inline');
    RAISE EXCEPTION 'FAIL: bad colour accepted';
  EXCEPTION WHEN raise_exception OR check_violation THEN
    IF SQLERRM LIKE 'FAIL:%' THEN RAISE; END IF;
  END;

  RAISE NOTICE 'PASS: native_ad template present (inline only, min SDK 5.0.0, default payload valid); inline ad saves; inline refused for other templates; native_ad refuses overlays; bad format/colour refused';
END $$;
ROLLBACK;
