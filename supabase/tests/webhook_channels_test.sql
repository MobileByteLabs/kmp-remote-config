-- 042 — chat webhook destinations: per-kind validation, readable messages, tokens kept in Vault.
-- ROLLBACKs; pg_net only sends after COMMIT, so nothing leaves the DB.
BEGIN;
INSERT INTO auth.users (id, email) VALUES ('11111111-1111-1111-1111-11111111ab01','owner@chat.test');
INSERT INTO public.app (id, owner_id, slug, display_name)
VALUES ('aaaaaaaa-0000-0000-0000-00000000ab01','11111111-1111-1111-1111-11111111ab01','app-chat','Chat App');

CREATE TEMP VIEW sent AS
  SELECT q.id, q.url, convert_from(q.body, 'utf8')::jsonb AS body, q.headers FROM net.http_request_queue q;

DO $$
DECLARE app uuid := 'aaaaaaaa-0000-0000-0000-00000000ab01'; wh record; s record; before bigint;
BEGIN
  PERFORM set_config('request.jwt.claims', '{"sub":"11111111-1111-1111-1111-11111111ab01","role":"authenticated"}', true);

  -- Each kind checks its own shape.
  BEGIN PERFORM public.webhook_create_channel(app, 'slack', 'https://example.com/hook', ARRAY['publish']); RAISE EXCEPTION 'FAIL: non-Slack URL accepted';
  EXCEPTION WHEN check_violation THEN NULL; END;
  BEGIN PERFORM public.webhook_create_channel(app, 'telegram', NULL, ARRAY['publish'], NULL, '123'); RAISE EXCEPTION 'FAIL: telegram without token';
  EXCEPTION WHEN check_violation THEN NULL; END;
  BEGIN PERFORM public.webhook_create_channel(app, 'whatsapp', NULL, ARRAY['publish'], 'tok', 'bad'); RAISE EXCEPTION 'FAIL: bad WhatsApp target';
  EXCEPTION WHEN check_violation THEN NULL; END;
  BEGIN PERFORM public.webhook_create_channel(app, 'sms', 'https://x.test', ARRAY['publish']); RAISE EXCEPTION 'FAIL: unknown kind';
  EXCEPTION WHEN check_violation THEN NULL; END;

  SELECT * INTO wh FROM public.webhook_create_channel(app, 'slack', 'https://hooks.slack.com/services/T/B/X', ARRAY['publish'], NULL, NULL, 'eng');
  IF wh.secret IS NOT NULL THEN RAISE EXCEPTION 'FAIL: a chat webhook returned a signing secret'; END IF;
  PERFORM public.webhook_create_channel(app, 'discord', 'https://discord.com/api/webhooks/1/abc', ARRAY['publish']);
  PERFORM public.webhook_create_channel(app, 'teams', 'https://prod.example.logic.azure.com/workflows/1', ARRAY['publish']);
  PERFORM public.webhook_create_channel(app, 'telegram', NULL, ARRAY['publish'], 'BOT:TOKEN', '-100200');
  PERFORM public.webhook_create_channel(app, 'whatsapp', NULL, ARRAY['publish'], 'EAAG-token', '1234567:919876543210');
  IF EXISTS (SELECT 1 FROM public.webhook WHERE app_id = app AND (url LIKE '%BOT:TOKEN%' OR target LIKE '%EAAG%')) THEN
    RAISE EXCEPTION 'FAIL: a token was stored in a readable column';
  END IF;

  INSERT INTO public.parameter (app_id, key, type, default_value) VALUES (app, 'banner_copy', 'string', '"TOP-SECRET-VALUE"');
  PERFORM public.publish(app, 'launch copy');
  SELECT coalesce(max(id), 0) INTO before FROM sent;
  PERFORM set_config('request.jwt.claims', '{"role":"service_role"}', true);
  PERFORM public.webhook_dispatch();

  SELECT * INTO s FROM sent WHERE url = 'https://hooks.slack.com/services/T/B/X';
  IF s.body->>'text' NOT LIKE '%Chat App (prod) — v1 published: launch copy%' OR s.body->>'text' NOT LIKE '%Changed: banner_copy%' THEN
    RAISE EXCEPTION 'FAIL: slack message %', s.body; END IF;
  IF s.body::text LIKE '%TOP-SECRET-VALUE%' THEN RAISE EXCEPTION 'FAIL: a value leaked into a chat message'; END IF;
  SELECT * INTO s FROM sent WHERE url LIKE 'https://discord.com/%';
  IF s.body->>'content' IS NULL THEN RAISE EXCEPTION 'FAIL: discord body %', s.body; END IF;
  SELECT * INTO s FROM sent WHERE url LIKE '%logic.azure.com%';
  IF s.body #>> '{attachments,0,contentType}' <> 'application/vnd.microsoft.card.adaptive' THEN RAISE EXCEPTION 'FAIL: teams card %', s.body; END IF;
  SELECT * INTO s FROM sent WHERE url = 'https://api.telegram.org/botBOT:TOKEN/sendMessage';
  IF s.body->>'chat_id' <> '-100200' THEN RAISE EXCEPTION 'FAIL: telegram %', s.body; END IF;
  SELECT * INTO s FROM sent WHERE url = 'https://graph.facebook.com/v21.0/1234567/messages';
  IF s.body->>'to' <> '919876543210' OR s.headers->>'Authorization' <> 'Bearer EAAG-token' OR s.body #>> '{text,body}' IS NULL THEN
    RAISE EXCEPTION 'FAIL: whatsapp % %', s.body, s.headers; END IF;

  RAISE NOTICE 'PASS: slack/discord/teams/telegram/whatsapp validated per kind, post readable messages without values, tokens only in Vault';
END $$;
ROLLBACK;
