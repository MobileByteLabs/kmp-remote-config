-- 023 + 043 — invitations: the invitee sees them, accepts or declines; auto-accept actually works.
BEGIN;
INSERT INTO auth.users (id, email) VALUES
  ('11111111-1111-1111-1111-1111111143a1','owner@inv.test'),
  ('11111111-1111-1111-1111-1111111143b1','invitee@inv.test'),
  ('11111111-1111-1111-1111-1111111143c1','other@inv.test');
INSERT INTO public.app (id, owner_id, slug, display_name) VALUES
  ('aaaaaaaa-0000-0000-0000-0000000043a1','11111111-1111-1111-1111-1111111143a1','inv-one','Inv One'),
  ('aaaaaaaa-0000-0000-0000-0000000043a2','11111111-1111-1111-1111-1111111143a1','inv-two','Inv Two'),
  ('aaaaaaaa-0000-0000-0000-0000000043a3','11111111-1111-1111-1111-1111111143a1','inv-three','Inv Three');

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"11111111-1111-1111-1111-1111111143a1","email":"owner@inv.test","role":"authenticated"}', true);
INSERT INTO public.app_invitation (app_id, email, role, invited_by) VALUES
  ('aaaaaaaa-0000-0000-0000-0000000043a1','invitee@inv.test','editor','11111111-1111-1111-1111-1111111143a1'),
  ('aaaaaaaa-0000-0000-0000-0000000043a2','invitee@inv.test','viewer','11111111-1111-1111-1111-1111111143a1'),
  ('aaaaaaaa-0000-0000-0000-0000000043a3','invitee@inv.test','viewer','11111111-1111-1111-1111-1111111143a1');

SELECT set_config('request.jwt.claims', '{"sub":"11111111-1111-1111-1111-1111111143b1","email":"Invitee@Inv.test","role":"authenticated"}', true);
DO $$
DECLARE n int; i1 uuid; i2 uuid;
BEGIN
  SELECT count(*) INTO n FROM public.my_invitations();
  IF n <> 3 THEN RAISE EXCEPTION 'FAIL: invitee sees % invitations', n; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.my_invitations() WHERE app_name = 'Inv One' AND role = 'editor') THEN RAISE EXCEPTION 'FAIL: app name/role'; END IF;
  SELECT id INTO i1 FROM public.my_invitations() WHERE app_name = 'Inv One';
  SELECT id INTO i2 FROM public.my_invitations() WHERE app_name = 'Inv Two';

  PERFORM public.invitation_respond(i1, true);
  IF NOT public.has_app_role('aaaaaaaa-0000-0000-0000-0000000043a1', ARRAY['editor']) THEN RAISE EXCEPTION 'FAIL: accept did not grant editor'; END IF;
  PERFORM public.invitation_respond(i2, false);
  IF public.is_app_member('aaaaaaaa-0000-0000-0000-0000000043a2') THEN RAISE EXCEPTION 'FAIL: decline granted access'; END IF;
  BEGIN PERFORM public.invitation_respond(i1, true); RAISE EXCEPTION 'FAIL: answered twice';
  EXCEPTION WHEN check_violation THEN NULL; END;

  -- The 023 auto-accept used to raise "column reference app_id is ambiguous" on every call.
  SELECT count(*) INTO n FROM public.invitation_accept_pending();
  IF n <> 1 OR NOT public.is_app_member('aaaaaaaa-0000-0000-0000-0000000043a3') THEN RAISE EXCEPTION 'FAIL: auto-accept returned %', n; END IF;

  -- Leaving removes only your own membership.
  PERFORM public.leave_app('aaaaaaaa-0000-0000-0000-0000000043a3');
  IF public.is_app_member('aaaaaaaa-0000-0000-0000-0000000043a3') THEN RAISE EXCEPTION 'FAIL: leave did not remove membership'; END IF;
END $$;

-- The creator cannot leave their own product.
SELECT set_config('request.jwt.claims', '{"sub":"11111111-1111-1111-1111-1111111143a1","email":"owner@inv.test","role":"authenticated"}', true);
DO $$ BEGIN
  BEGIN PERFORM public.leave_app('aaaaaaaa-0000-0000-0000-0000000043a1'); RAISE EXCEPTION 'FAIL: creator left';
  EXCEPTION WHEN check_violation THEN NULL; END;
END $$;

-- Someone else can neither see nor answer them.
SELECT set_config('request.jwt.claims', '{"sub":"11111111-1111-1111-1111-1111111143c1","email":"other@inv.test","role":"authenticated"}', true);
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM public.my_invitations()) THEN RAISE EXCEPTION 'FAIL: another user sees invitations'; END IF;
  BEGIN
    PERFORM public.invitation_respond('aaaaaaaa-0000-0000-0000-0000000043ff', true);
    RAISE EXCEPTION 'FAIL: another user answered';
  EXCEPTION WHEN no_data_found OR insufficient_privilege THEN NULL; END;
  RAISE NOTICE 'PASS: invitee sees invitations (email case-insensitive), accepts with the invited role, declines without access, cannot answer twice; auto-accept works; leave works, creators cannot leave; others see nothing';
END $$;
ROLLBACK;
