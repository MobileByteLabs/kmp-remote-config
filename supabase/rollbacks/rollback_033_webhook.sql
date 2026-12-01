-- Reverts 033. Deletes every webhook and its Vault secret.
SELECT cron.unschedule(jobid) FROM cron.job WHERE jobname = 'rconfig-webhook-dispatch';
DROP TRIGGER IF EXISTS trg_webhook_enqueue ON public.config_version;
DELETE FROM vault.secrets WHERE name LIKE 'rconfig-webhook-%';
DROP FUNCTION IF EXISTS public.webhook_dispatch(), public.webhook_record_result(uuid, int), public.webhook_enqueue_version(),
  public.webhook_send_test(uuid), public.webhook_delete(uuid), public.webhook_rotate_secret(uuid),
  public.webhook_create(uuid, text, text[]), public.webhook_new_secret(), public.webhook_signature(text, bigint, text);
DROP TABLE IF EXISTS public.webhook_delivery, public.webhook;
