-- 047 — native ad sizes. Each format allows its own set, modelled on familiar ad units:
--   banner  standard (320×50) · large (320×100) · full_width (edge to edge) · leaderboard (728×90)
--   compact medium · small · large
--   card    large (full-width 16:9) · small (thumbnail beside text) · medium (300×250 rectangle)
--   media   landscape 4:3 · square 1:1 · wide 16:9 · portrait 4:5
-- `size` is optional; the SDK draws each format's first size when it is absent, which is how every
-- ad rendered before sizes existed. The schema refuses a size the format does not allow, so an
-- undesigned combination can never be authored.
-- The lists mirror NativeAdFormat.sizes (cmp-remote-config NativeAds.kt) and the dashboard's
-- NATIVE_AD_SIZES; dashboard __tests__/native-ad.test.ts reads this file to keep them equal.

UPDATE public.template SET payload_schema = '{"type":"object","required":["format","headline"],
  "properties":{
    "format":{"type":"string","enum":["banner","compact","card","media"]},
    "size":{"type":"string","enum":["standard","large","full_width","leaderboard","small","medium","square","landscape","wide","portrait"]},
    "headline":{"type":"string","maxLength":60},
    "body":{"type":"string","maxLength":160},
    "image_url":{"type":"string","format":"uri"},
    "icon_url":{"type":"string","format":"uri"},
    "cta_label":{"type":"string","maxLength":24},
    "cta_action":{"type":"string"},
    "advertiser":{"type":"string","maxLength":40},
    "sponsored_label":{"type":"string","maxLength":20},
    "accent_color":{"type":"string","pattern":"^#([0-9a-fA-F]{6}|[0-9a-fA-F]{8})$"}
  },
  "allOf":[
    {"if":{"properties":{"format":{"const":"banner"}}},"then":{"properties":{"size":{"enum":["standard","large","full_width","leaderboard"]}}}},
    {"if":{"properties":{"format":{"const":"compact"}}},"then":{"properties":{"size":{"enum":["medium","small","large"]}}}},
    {"if":{"properties":{"format":{"const":"card"}}},"then":{"properties":{"size":{"enum":["large","small","medium"]}}}},
    {"if":{"properties":{"format":{"const":"media"}}},"then":{"properties":{"size":{"enum":["landscape","square","wide","portrait"]}}}}
  ]}',
  default_payload = default_payload || '{"size":"large"}'
WHERE id = 'native_ad';
