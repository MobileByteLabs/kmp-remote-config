-- 045 — native ads: a config shown in a slot the app places in its layout (`inline`), not an overlay.
--
-- 010 removed `inline` because the SDK of the day rendered it as a modal dialog. The SDK now draws
-- inline items ONLY in `RConfigNativeAd(placement)` and the overlay hosts skip them, so `inline` is
-- renderable again — for native_ad alone. Every other template still refuses it through
-- config_template_coherence (display ∈ allowed_displays), so 010's protection holds for them.
--
-- Older SDKs never receive a native_ad: min_sdk_version gates it server-side (sdkCanRender).
-- The placement is the config's `screens`: a slot fetches with screen = its placement.

ALTER TABLE public.template DROP CONSTRAINT IF EXISTS template_displays_renderable;
ALTER TABLE public.template ADD CONSTRAINT template_displays_renderable
    CHECK (allowed_displays <@ ARRAY['dialog','bottom_sheet','banner','fullscreen','inline','none']::text[]);

ALTER TABLE public.config DROP CONSTRAINT IF EXISTS config_display_renderable;
ALTER TABLE public.config ADD CONSTRAINT config_display_renderable
    CHECK (display IN ('dialog','bottom_sheet','banner','fullscreen','inline','none'));

INSERT INTO public.template
    (id, display_name, description, allowed_displays, min_sdk_version, requires_ack, renders_ui, is_builtin, visibility,
     payload_schema, default_payload)
VALUES (
    'native_ad', 'Native ad',
    'An ad in a slot your layout places — banner strip, list row, card or media hero — shown only where and to whom remote config says',
    '{inline}', '5.0.0', false, true, true, 'private',
    '{"type":"object","required":["format","headline"],"properties":{
        "format":{"type":"string","enum":["banner","compact","card","media"]},
        "headline":{"type":"string","maxLength":60},
        "body":{"type":"string","maxLength":160},
        "image_url":{"type":"string","format":"uri"},
        "icon_url":{"type":"string","format":"uri"},
        "cta_label":{"type":"string","maxLength":24},
        "cta_action":{"type":"string"},
        "advertiser":{"type":"string","maxLength":40},
        "sponsored_label":{"type":"string","maxLength":20},
        "accent_color":{"type":"string","pattern":"^#([0-9a-fA-F]{6}|[0-9a-fA-F]{8})$"}
    }}',
    '{"format":"card","headline":"Try Pro free for 7 days","body":"Unlimited exports, no watermark and priority support.","cta_label":"Start free trial","cta_action":"premium","sponsored_label":"Sponsored"}'
)
ON CONFLICT (id) DO UPDATE SET
    display_name = EXCLUDED.display_name, description = EXCLUDED.description,
    allowed_displays = EXCLUDED.allowed_displays, min_sdk_version = EXCLUDED.min_sdk_version,
    payload_schema = EXCLUDED.payload_schema, default_payload = EXCLUDED.default_payload;
