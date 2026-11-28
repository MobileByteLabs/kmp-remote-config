-- ============================================================
-- 030 — let signed-in operators pass the parameter type CHECK.
--
-- parameter.parameter_default_matches_type is CHECK (jsonb_matches_type(default_value, type)).
-- Postgres runs a CHECK's functions with the CALLER's privileges, and 018 revoked this function
-- from `authenticated` as a resolver internal. Result: every dashboard parameter insert/update —
-- create, edit default, set group — failed with "permission denied for function
-- jsonb_matches_type". Found 2026-11-28 on the live dashboard; every SQL test before
-- tests/parameter_authoring_test.sql ran as the superuser and could not see it.
--
-- Safe to grant: IMMUTABLE, not SECURITY DEFINER, reads no table — it answers "is this JSON value
-- of this declared type", nothing more.
-- ============================================================
REVOKE EXECUTE ON FUNCTION public.jsonb_matches_type(jsonb, text) FROM PUBLIC, anon;
GRANT  EXECUTE ON FUNCTION public.jsonb_matches_type(jsonb, text) TO authenticated, service_role;
