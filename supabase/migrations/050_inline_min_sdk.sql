-- 050 — `inline` only on templates that require SDK 5.0.0 or later.
--
-- 010 refused `inline` outright because the SDK of the day drew it as a modal dialog. 045 allowed it
-- again for native ads, which SDK 5.0.0+ renders only in RConfigNativeAd slots — but allowed it on
-- EVERY template, so a template with an older min_sdk_version could declare `inline` and reach apps
-- that still draw it as a dialog. The display is renderable exactly when the template's minimum SDK
-- is 5 or later, so that is the rule. Major-version pattern rather than an int[] cast, so an
-- unusual version string is refused cleanly instead of erroring.
ALTER TABLE public.template DROP CONSTRAINT IF EXISTS template_inline_needs_sdk5;
ALTER TABLE public.template ADD CONSTRAINT template_inline_needs_sdk5
    CHECK (NOT ('inline' = ANY (allowed_displays)) OR min_sdk_version ~ '^([5-9]|[1-9][0-9]+)\.');
