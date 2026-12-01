-- Restores 033's dispatcher/delete; drops the channel columns (chat webhooks are deleted first).
DELETE FROM vault.secrets WHERE id IN (SELECT token_id FROM public.webhook WHERE token_id IS NOT NULL);
DELETE FROM public.webhook WHERE kind <> 'generic';
DROP FUNCTION IF EXISTS public.webhook_create_channel(uuid, text, text, text[], text, text, text, text);
DROP FUNCTION IF EXISTS public.webhook_request(text, text, text, text, jsonb, text, text, text, uuid);
DROP FUNCTION IF EXISTS public.webhook_message(jsonb, text);
ALTER TABLE public.webhook DROP CONSTRAINT IF EXISTS webhook_kind_known;
ALTER TABLE public.webhook DROP COLUMN IF EXISTS kind, DROP COLUMN IF EXISTS target, DROP COLUMN IF EXISTS token_id, DROP COLUMN IF EXISTS label;
-- Then re-run the webhook_dispatch / webhook_delete definitions from 033_webhook.sql.
NOTIFY pgrst, 'reload schema';
