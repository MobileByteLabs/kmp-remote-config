-- Rollback 047: drop sizes from the native_ad schema (re-apply 045's schema). Payloads keep any size; it is ignored.
UPDATE public.template SET payload_schema = '{"type":"object","required":["format","headline"],"properties":{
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
  default_payload = default_payload - 'size'
WHERE id = 'native_ad';
