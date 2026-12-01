-- 051 — a signed-in user cannot read another tenant's resolved parameters through resolve_parameters,
-- nor revoke another user's access token by naming them. Runs in a transaction and ROLLBACKs.
BEGIN;

INSERT INTO auth.users (id, email) VALUES
  ('00000000-0000-0000-0000-000000051a01', 'sec-owner@test.local'),
  ('00000000-0000-0000-0000-000000051a02', 'sec-stranger@test.local');
INSERT INTO public.app (id, owner_id, slug, display_name)
VALUES ('00000000-0000-0000-0000-000000051b01', '00000000-0000-0000-0000-000000051a01', 'sec-app', 'Sec');
INSERT INTO public.config_version (app_id, environment, version, content, parameters)
VALUES ('00000000-0000-0000-0000-000000051b01', 'prod', 1, '[]'::jsonb,
        '[{"key":"secret_flag","type":"string","default_value":"tenant-a-only","overrides":[]}]'::jsonb);

DO $$
DECLARE app uuid := '00000000-0000-0000-0000-000000051b01'; o jsonb; tok uuid;
BEGIN
  SELECT id INTO tok FROM public.access_token_create('00000000-0000-0000-0000-000000051a01','owner token',30,NULL,ARRAY['read']);

  -- The owner (a member) reads; a stranger is refused; service_role (edge functions) still reads.
  PERFORM set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000051a01","role":"authenticated"}', true);
  o := public.resolve_parameters(app, '{}'::jsonb, 'prod');
  IF o ->> 'secret_flag' IS DISTINCT FROM 'tenant-a-only' THEN RAISE EXCEPTION 'FAIL: a member could not resolve %', o; END IF;

  PERFORM set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000051a02","role":"authenticated"}', true);
  BEGIN
    o := public.resolve_parameters(app, '{}'::jsonb, 'prod');
    RAISE EXCEPTION 'FAIL: a non-member read another tenant''s parameters: %', o;
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;

  -- The stranger names the owner to revoke the owner's token: refused, token still live.
  BEGIN
    PERFORM public.access_token_revoke(tok, '00000000-0000-0000-0000-000000051a01');
    RAISE EXCEPTION 'FAIL: a user revoked another user''s token';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  IF (SELECT revoked_at FROM public.access_token WHERE id = tok) IS NOT NULL THEN RAISE EXCEPTION 'FAIL: token revoked'; END IF;

  PERFORM set_config('request.jwt.claims', '{"role":"service_role"}', true);
  o := public.resolve_parameters(app, '{}'::jsonb, 'prod');
  IF o ->> 'secret_flag' IS DISTINCT FROM 'tenant-a-only' THEN RAISE EXCEPTION 'FAIL: service_role could not resolve'; END IF;

  -- The owner still revokes their own.
  PERFORM set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000051a01","role":"authenticated"}', true);
  PERFORM public.access_token_revoke(tok, '00000000-0000-0000-0000-000000051a01');
  IF (SELECT revoked_at FROM public.access_token WHERE id = tok) IS NULL THEN RAISE EXCEPTION 'FAIL: owner could not revoke own token'; END IF;

  RAISE NOTICE 'PASS: resolve_parameters refuses non-members; tokens revocable only by their owner; service_role unaffected';
END $$;
ROLLBACK;
