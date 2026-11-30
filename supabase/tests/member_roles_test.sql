-- 044 — owners change roles; a product always keeps an owner; the creator's role is theirs.
BEGIN;
INSERT INTO auth.users (id, email) VALUES
  ('11111111-1111-1111-1111-1111111144a1','creator@roles.test'),
  ('11111111-1111-1111-1111-1111111144b1','coowner@roles.test'),
  ('11111111-1111-1111-1111-1111111144c1','editor@roles.test');
INSERT INTO public.app (id, owner_id, slug, display_name) VALUES
  ('aaaaaaaa-0000-0000-0000-0000000044a1','11111111-1111-1111-1111-1111111144a1','roles-one','Roles One'),
  ('aaaaaaaa-0000-0000-0000-0000000044a2','11111111-1111-1111-1111-1111111144a1','roles-two','Roles Two');
-- The app insert trigger made the creator an owner of both.
INSERT INTO public.app_member (app_id, user_id, role) VALUES
  ('aaaaaaaa-0000-0000-0000-0000000044a1','11111111-1111-1111-1111-1111111144b1','editor'),
  ('aaaaaaaa-0000-0000-0000-0000000044a1','11111111-1111-1111-1111-1111111144c1','viewer');

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"11111111-1111-1111-1111-1111111144a1","role":"authenticated"}', true);
DO $$
DECLARE n int;
BEGIN
  -- An owner promotes and demotes.
  UPDATE public.app_member SET role = 'owner' WHERE app_id = 'aaaaaaaa-0000-0000-0000-0000000044a1' AND user_id = '11111111-1111-1111-1111-1111111144b1';
  UPDATE public.app_member SET role = 'editor' WHERE app_id = 'aaaaaaaa-0000-0000-0000-0000000044a1' AND user_id = '11111111-1111-1111-1111-1111111144c1';
  SELECT count(*) INTO n FROM public.app_member WHERE app_id = 'aaaaaaaa-0000-0000-0000-0000000044a1' AND role IN ('owner','editor');
  IF n <> 3 THEN RAISE EXCEPTION 'FAIL: role changes applied to % rows', n; END IF;

  -- The only owner of Roles Two cannot step down.
  BEGIN
    UPDATE public.app_member SET role = 'editor' WHERE app_id = 'aaaaaaaa-0000-0000-0000-0000000044a2' AND user_id = '11111111-1111-1111-1111-1111111144a1';
    RAISE EXCEPTION 'FAIL: last owner demoted';
  EXCEPTION WHEN check_violation THEN NULL; END;
  -- …nor be removed.
  BEGIN
    DELETE FROM public.app_member WHERE app_id = 'aaaaaaaa-0000-0000-0000-0000000044a2' AND user_id = '11111111-1111-1111-1111-1111111144a1';
    RAISE EXCEPTION 'FAIL: last owner removed';
  EXCEPTION WHEN check_violation THEN NULL; END;
END $$;

-- The co-owner cannot demote the creator (takeover), but can change everyone else.
SELECT set_config('request.jwt.claims', '{"sub":"11111111-1111-1111-1111-1111111144b1","role":"authenticated"}', true);
DO $$ BEGIN
  BEGIN
    UPDATE public.app_member SET role = 'viewer' WHERE app_id = 'aaaaaaaa-0000-0000-0000-0000000044a1' AND user_id = '11111111-1111-1111-1111-1111111144a1';
    RAISE EXCEPTION 'FAIL: co-owner demoted the creator';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  UPDATE public.app_member SET role = 'viewer' WHERE app_id = 'aaaaaaaa-0000-0000-0000-0000000044a1' AND user_id = '11111111-1111-1111-1111-1111111144c1';
  IF NOT EXISTS (SELECT 1 FROM public.app_member WHERE user_id = '11111111-1111-1111-1111-1111111144c1' AND role = 'viewer') THEN
    RAISE EXCEPTION 'FAIL: co-owner could not change a member';
  END IF;
END $$;

-- The creator can hand ownership over and step down themselves.
SELECT set_config('request.jwt.claims', '{"sub":"11111111-1111-1111-1111-1111111144a1","role":"authenticated"}', true);
DO $$ BEGIN
  UPDATE public.app_member SET role = 'editor' WHERE app_id = 'aaaaaaaa-0000-0000-0000-0000000044a1' AND user_id = '11111111-1111-1111-1111-1111111144a1';
  IF NOT EXISTS (SELECT 1 FROM public.app_member WHERE app_id = 'aaaaaaaa-0000-0000-0000-0000000044a1' AND user_id = '11111111-1111-1111-1111-1111111144a1' AND role = 'editor') THEN
    RAISE EXCEPTION 'FAIL: creator could not step down while another owner exists';
  END IF;
END $$;

-- A non-owner changes nothing: RLS filters the row away, so 0 rows update.
SELECT set_config('request.jwt.claims', '{"sub":"11111111-1111-1111-1111-1111111144c1","role":"authenticated"}', true);
DO $$
DECLARE n int;
BEGIN
  WITH u AS (UPDATE public.app_member SET role = 'owner' WHERE user_id = '11111111-1111-1111-1111-1111111144c1' RETURNING 1)
  SELECT count(*) INTO n FROM u;
  IF n <> 0 THEN RAISE EXCEPTION 'FAIL: viewer promoted themselves'; END IF;
END $$;

-- Deleting a product still cascades its owners away.
RESET ROLE;
DO $$ BEGIN
  DELETE FROM public.app WHERE id = 'aaaaaaaa-0000-0000-0000-0000000044a2';
  IF EXISTS (SELECT 1 FROM public.app_member WHERE app_id = 'aaaaaaaa-0000-0000-0000-0000000044a2') THEN
    RAISE EXCEPTION 'FAIL: app delete left members';
  END IF;
  RAISE NOTICE 'PASS: owners promote/demote; last owner cannot be demoted or removed; co-owners cannot demote the creator; the creator can step down; non-owners change nothing; app delete cascades';
END $$;
ROLLBACK;
