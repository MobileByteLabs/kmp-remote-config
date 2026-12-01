-- 054 — editing what a device sees bumps config.version; targeting and schedule edits do not. ROLLBACKs.
BEGIN;
INSERT INTO auth.users (id, email) VALUES ('00000000-0000-0000-0000-000000054a01', 'version@test.local');
INSERT INTO public.app (id, owner_id, slug, display_name)
VALUES ('aaaaaaaa-0000-0000-0000-000000054a01', '00000000-0000-0000-0000-000000054a01', 'version-app', 'Version App');

DO $$
DECLARE cid uuid; v int;
BEGIN
  INSERT INTO public.config (app_id, template_id, payload, display)
  VALUES ('aaaaaaaa-0000-0000-0000-000000054a01', 'announcement', '{"title":"Hi","body":"There"}', 'dialog')
  RETURNING id INTO cid;
  SELECT version INTO v FROM public.config WHERE id = cid;
  IF v <> 1 THEN RAISE EXCEPTION 'FAIL: a new config starts at version %, not 1', v; END IF;

  -- Not content: priority, schedule, enabled, rollout. A dismissed config must not come back.
  UPDATE public.config SET priority = 50, is_enabled = true, rollout_percentage = 40,
         ends_at = now() + interval '7 days' WHERE id = cid;
  SELECT version INTO v FROM public.config WHERE id = cid;
  IF v <> 1 THEN RAISE EXCEPTION 'FAIL: a targeting/schedule edit bumped the version to %', v; END IF;

  -- Content: the payload, then the display — each is a new version.
  UPDATE public.config SET payload = '{"title":"Hi again","body":"There"}' WHERE id = cid;
  SELECT version INTO v FROM public.config WHERE id = cid;
  IF v <> 2 THEN RAISE EXCEPTION 'FAIL: a payload edit left the version at %', v; END IF;

  UPDATE public.config SET display = 'bottom_sheet' WHERE id = cid;
  SELECT version INTO v FROM public.config WHERE id = cid;
  IF v <> 3 THEN RAISE EXCEPTION 'FAIL: a display edit left the version at %', v; END IF;

  -- Saving identical content is not an edit.
  UPDATE public.config SET payload = '{"title":"Hi again","body":"There"}' WHERE id = cid;
  SELECT version INTO v FROM public.config WHERE id = cid;
  IF v <> 3 THEN RAISE EXCEPTION 'FAIL: re-saving the same payload bumped the version to %', v; END IF;

  RAISE NOTICE 'PASS config_version_test';
END $$;
ROLLBACK;
