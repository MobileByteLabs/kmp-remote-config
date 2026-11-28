-- Reverts 030 — note this re-breaks dashboard parameter authoring (see 030's header).
REVOKE EXECUTE ON FUNCTION public.jsonb_matches_type(jsonb, text) FROM authenticated;
