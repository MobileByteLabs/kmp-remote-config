-- ============================================================
-- 041 — Firebase-style app registration + key rotation (rconfig-firebase-parity / 12 T1-T2).
--
-- A product registers each platform it ships on: the Android package with its signing-certificate
-- fingerprints, the iOS bundle id, the desktop id, the web id with its allowed origins. A
-- (platform, package) pair belongs to ONE product across every account — like a Play package name,
-- a second claim is refused. Requests are checked against the registration in the edge functions
-- (_shared/identity.ts); a product with nothing registered keeps the per-key checks it had.
--
-- Keys: one per environment, rotated rather than piled up. Rotating issues the replacement and
-- keeps the old key working until `expires_at` (a grace period for apps already in users' hands).
-- ============================================================

CREATE TABLE IF NOT EXISTS public.app_platform (
    id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    app_id            uuid NOT NULL REFERENCES public.app(id) ON DELETE CASCADE,
    platform          text NOT NULL CHECK (platform IN ('android','ios','desktop','web')),
    bundle_id         text NOT NULL CHECK (bundle_id ~ '^[A-Za-z0-9][A-Za-z0-9._-]{1,254}$'),
    -- Android: SHA-1 and/or SHA-256 of each signing certificate (debug, upload, Play app signing),
    -- stored as uppercase colon-separated hex.
    cert_fingerprints text[] NOT NULL DEFAULT '{}',
    -- iOS: Apple team id, for reference and App Attest.
    team_id           text,
    -- Web: allowed page origins (https://app.example.com). Browsers set Origin; scripts cannot.
    origins           text[] NOT NULL DEFAULT '{}',
    created_at        timestamptz NOT NULL DEFAULT now(),
    -- The ownership rule: one product per (platform, package), across all accounts.
    CONSTRAINT app_platform_owned_once UNIQUE (platform, bundle_id)
);
CREATE INDEX IF NOT EXISTS app_platform_app ON public.app_platform (app_id);

ALTER TABLE public.app_platform ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS app_platform_select ON public.app_platform;
CREATE POLICY app_platform_select ON public.app_platform FOR SELECT TO authenticated
    USING (public.is_app_member(app_id));
DROP POLICY IF EXISTS app_platform_write ON public.app_platform;
CREATE POLICY app_platform_write ON public.app_platform FOR ALL TO authenticated
    USING (public.has_app_role(app_id, ARRAY['owner','editor']))
    WITH CHECK (public.has_app_role(app_id, ARRAY['owner','editor']));
REVOKE ALL ON public.app_platform FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.app_platform TO authenticated;
GRANT ALL ON public.app_platform TO service_role;

DROP TRIGGER IF EXISTS trg_audit ON public.app_platform;
CREATE TRIGGER trg_audit AFTER INSERT OR UPDATE OR DELETE ON public.app_platform
    FOR EACH ROW EXECUTE FUNCTION public.audit_row_change();

-- Fingerprints are compared normalised; store them that way whatever the operator pasted.
CREATE OR REPLACE FUNCTION public.app_platform_normalise() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE fp text; out text[] := '{}'; hex text;
BEGIN
    FOREACH fp IN ARRAY COALESCE(NEW.cert_fingerprints, '{}') LOOP
        hex := upper(regexp_replace(fp, '[^0-9A-Fa-f]', '', 'g'));
        IF length(hex) NOT IN (40, 64) THEN
            RAISE EXCEPTION 'fingerprint must be a SHA-1 (40 hex) or SHA-256 (64 hex), got % hex digits', length(hex)
                USING ERRCODE = 'check_violation';
        END IF;
        out := out || regexp_replace(hex, '(..)(?!$)', '\1:', 'g');
    END LOOP;
    NEW.cert_fingerprints := (SELECT COALESCE(array_agg(DISTINCT x), '{}') FROM unnest(out) x);
    RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_app_platform_normalise ON public.app_platform;
CREATE TRIGGER trg_app_platform_normalise BEFORE INSERT OR UPDATE ON public.app_platform
    FOR EACH ROW EXECUTE FUNCTION public.app_platform_normalise();
REVOKE EXECUTE ON FUNCTION public.app_platform_normalise() FROM PUBLIC, anon, authenticated;

-- Backfill: every product's existing key bundle ids become its registrations, per declared platform,
-- so the stricter check starts from exactly what devices already send. First claimant wins.
INSERT INTO public.app_platform (app_id, platform, bundle_id)
SELECT DISTINCT ON (p.platform, k.bundle_id) k.app_id, p.platform, k.bundle_id
  FROM public.app_key k
  JOIN public.app a ON a.id = k.app_id
  CROSS JOIN LATERAL unnest(CASE WHEN cardinality(a.platforms) > 0 THEN a.platforms
                                 ELSE ARRAY['android','ios','desktop','web'] END) p(platform)
 WHERE k.revoked_at IS NULL AND k.bundle_id IS NOT NULL AND p.platform IN ('android','ios','desktop','web')
 ORDER BY p.platform, k.bundle_id, k.created_at
ON CONFLICT (platform, bundle_id) DO NOTHING;

-- ── keys: rotation ─────────────────────────────────────────────────────────────
ALTER TABLE public.app_key ADD COLUMN IF NOT EXISTS expires_at timestamptz;
ALTER TABLE public.app_key ADD COLUMN IF NOT EXISTS replaced_by uuid REFERENCES public.app_key(id);

-- Issues the replacement (same environment, binding and limits) and lets the old key run until the
-- grace period ends. Returns the new key. Owner/editor only.
CREATE OR REPLACE FUNCTION public.rotate_app_key(p_key uuid, p_grace_hours int DEFAULT 168) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions, pg_temp AS $$
DECLARE old public.app_key; v_new text; v_id uuid;
BEGIN
    SELECT * INTO old FROM public.app_key WHERE id = p_key AND revoked_at IS NULL;
    IF old.id IS NULL THEN RAISE EXCEPTION 'key not found or revoked' USING ERRCODE = 'no_data_found'; END IF;
    IF NOT public.has_app_role(old.app_id, ARRAY['owner','editor']) THEN
        RAISE EXCEPTION 'only an owner or editor can rotate keys' USING ERRCODE = 'insufficient_privilege';
    END IF;
    IF old.replaced_by IS NOT NULL THEN
        RAISE EXCEPTION 'this key was already rotated' USING ERRCODE = 'check_violation';
    END IF;
    IF p_grace_hours < 0 OR p_grace_hours > 24 * 90 THEN
        RAISE EXCEPTION 'grace period must be between 0 and 90 days' USING ERRCODE = 'check_violation';
    END IF;
    v_new := public.generate_publishable_key('live');
    INSERT INTO public.app_key (app_id, key, label, environment, target_environment, platform, bundle_id,
                                cert_digests, attestation_policy, rate_limit_per_min)
    VALUES (old.app_id, v_new, old.label, 'live', old.target_environment, old.platform, old.bundle_id,
            old.cert_digests, CASE WHEN old.attestation_policy = 'off' THEN 'preferred' ELSE old.attestation_policy END,
            old.rate_limit_per_min)
    RETURNING id INTO v_id;
    UPDATE public.app_key
       SET replaced_by = v_id,
           expires_at = now() + make_interval(hours => p_grace_hours),
           revoked_at = CASE WHEN p_grace_hours = 0 THEN now() ELSE NULL END
     WHERE id = old.id;
    RETURN v_new;
END $$;
REVOKE EXECUTE ON FUNCTION public.rotate_app_key(uuid, int) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rotate_app_key(uuid, int) TO authenticated, service_role;

-- Expired keys are revoked nightly so the list and the lookups stay honest.
CREATE OR REPLACE FUNCTION public.revoke_expired_keys() RETURNS int
LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
    WITH r AS (UPDATE public.app_key SET revoked_at = expires_at
                WHERE revoked_at IS NULL AND expires_at IS NOT NULL AND expires_at <= now() RETURNING 1)
    SELECT count(*)::int FROM r
$$;
REVOKE EXECUTE ON FUNCTION public.revoke_expired_keys() FROM PUBLIC, anon, authenticated;
SELECT cron.unschedule(jobid) FROM cron.job WHERE jobname = 'rconfig-revoke-expired-keys';
SELECT cron.schedule('rconfig-revoke-expired-keys', '20 3 * * *', 'SELECT public.revoke_expired_keys()');

NOTIFY pgrst, 'reload schema';
