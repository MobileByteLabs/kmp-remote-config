-- 055 — an app is registered the moment it gets a key; registration is no longer optional.
--
-- 041 added app_platform (which package, on which platform, signed by which certificate may use a
-- product's key) but nothing created the rows: the dashboard wizard and `onboard_app` both minted
-- keys and stopped, and /v1-configs treated "no registration" as "no check". So an app onboarded
-- the normal way was unprotected until its operator found the Platforms page — found integrating
-- Reels Downloader (2026-12-01), which served any caller holding its key.
--
-- The key already carries everything a registration needs (bundle id, platform, Android digests),
-- so issuing one registers the app. A trigger rather than an edit to each onboarding path: there
-- are two today (dashboard, rconfig_api) and neither can forget it this way.
CREATE OR REPLACE FUNCTION public.app_key_register_platform() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
    v_platform text;
    v_owner    uuid;
    v_prints   text[];
BEGIN
    IF NEW.bundle_id IS NULL OR NEW.revoked_at IS NOT NULL THEN RETURN NEW; END IF;

    -- Only real fingerprints (SHA-1 or SHA-256) carry over; app_platform_normalise (041) formats
    -- them and rejects anything else, and a malformed digest on a key must not block the key.
    SELECT coalesce(array_agg(DISTINCT d), '{}') INTO v_prints
      FROM unnest(coalesce(NEW.cert_digests, '{}')) AS d
     WHERE length(regexp_replace(d, '[^0-9A-Fa-f]', '', 'g')) IN (40, 64);

    -- A key pinned to a platform registers that one; a shared key registers every platform the app ships on.
    FOR v_platform IN
        SELECT DISTINCT CASE p WHEN 'wasm' THEN 'web' ELSE p END
          FROM unnest(CASE WHEN NEW.platform IS NOT NULL THEN ARRAY[NEW.platform]
                           ELSE (SELECT platforms FROM public.app WHERE id = NEW.app_id) END) AS p
         WHERE p IN ('android', 'ios', 'desktop', 'web', 'wasm')
    LOOP
        SELECT app_id INTO v_owner FROM public.app_platform WHERE platform = v_platform AND bundle_id = NEW.bundle_id;
        IF v_owner IS NULL THEN
            INSERT INTO public.app_platform (app_id, platform, bundle_id, cert_fingerprints)
            VALUES (NEW.app_id, v_platform, NEW.bundle_id, CASE WHEN v_platform = 'android' THEN v_prints ELSE '{}' END);
        ELSIF v_owner <> NEW.app_id THEN
            -- Ownership works like a Play package name (041): one product per (platform, package).
            RAISE EXCEPTION '% is already registered for % by another product', NEW.bundle_id, v_platform
                USING ERRCODE = 'unique_violation';
        ELSIF v_platform = 'android' AND cardinality(v_prints) > 0 THEN
            UPDATE public.app_platform
               SET cert_fingerprints = ARRAY(SELECT DISTINCT f FROM unnest(cert_fingerprints || v_prints) AS f)
             WHERE platform = v_platform AND bundle_id = NEW.bundle_id;
        END IF;
    END LOOP;
    RETURN NEW;
END $$;
REVOKE EXECUTE ON FUNCTION public.app_key_register_platform() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS app_key_register_platform ON public.app_key;
CREATE TRIGGER app_key_register_platform AFTER INSERT ON public.app_key
    FOR EACH ROW EXECUTE FUNCTION public.app_key_register_platform();

-- Apps that already have keys but no registration: register them from those keys, oldest first,
-- so the new refusal in /v1-configs (identity.ts) does not cut off a working app. A package
-- another product already owns is skipped — that app's operator resolves it on the Platforms page.
DO $$
DECLARE k record;
BEGIN
    FOR k IN
        SELECT ak.* FROM public.app_key ak
         WHERE ak.bundle_id IS NOT NULL AND ak.revoked_at IS NULL
           AND NOT EXISTS (SELECT 1 FROM public.app_platform ap WHERE ap.app_id = ak.app_id)
         ORDER BY ak.created_at
    LOOP
        BEGIN
            INSERT INTO public.app_platform (app_id, platform, bundle_id, cert_fingerprints)
            SELECT k.app_id, q.platform, k.bundle_id,
                   CASE WHEN q.platform = 'android' THEN coalesce((
                       SELECT array_agg(DISTINCT d) FROM unnest(coalesce(k.cert_digests, '{}')) AS d
                        WHERE length(regexp_replace(d, '[^0-9A-Fa-f]', '', 'g')) IN (40, 64)), '{}') ELSE '{}' END
              FROM (SELECT DISTINCT CASE p WHEN 'wasm' THEN 'web' ELSE p END AS platform
                      FROM unnest(CASE WHEN k.platform IS NOT NULL THEN ARRAY[k.platform]
                                       ELSE (SELECT platforms FROM public.app WHERE id = k.app_id) END) AS p
                     WHERE p IN ('android', 'ios', 'desktop', 'web', 'wasm')) q
            ON CONFLICT (platform, bundle_id) DO NOTHING;
        EXCEPTION WHEN others THEN
            RAISE NOTICE '055: could not register app % from key %: %', k.app_id, k.id, SQLERRM;
        END;
    END LOOP;
END $$;
