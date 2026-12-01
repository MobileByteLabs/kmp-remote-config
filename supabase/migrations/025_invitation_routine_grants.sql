-- ============================================================
-- 025 — close the PUBLIC EXECUTE that 023 left on its two routines.
--
-- 023 created profile_sync() and invitation_accept_pending() with only a GRANT to
-- authenticated. 007's header warns that a routine added after the sweep must carry its own
-- REVOKE/GRANT pair, because Supabase's supabase_admin default-ACL row lands every new
-- function with `=X/postgres` (PUBLIC) — and 023 skipped the REVOKE. Measured on the live
-- plane 2026-11-28: both had proacl {=X/postgres,…}, so anon held EXECUTE by inheritance and
-- harness_test.sql's "anon can EXECUTE 0 routines" assertion was red.
--
-- Not exploitable as shipped (anon has no USAGE on public, and both functions RETURN early
-- when auth.uid() is null), but the posture is "zero anon routines", not "zero reachable".
--
-- authenticated KEEPS EXECUTE: dashboard/app/auth/callback/route.ts calls both as the
-- signed-in operator right after the OAuth exchange.
-- ============================================================

REVOKE EXECUTE ON FUNCTION public.profile_sync()              FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.invitation_accept_pending() FROM PUBLIC, anon;
GRANT  EXECUTE ON FUNCTION public.profile_sync()              TO authenticated;
GRANT  EXECUTE ON FUNCTION public.invitation_accept_pending() TO authenticated;
