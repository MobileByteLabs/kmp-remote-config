-- 052 — Supabase security-advisor findings (splinter, run against prod 2026-12-01).
--
-- function_search_path_mutable (WARN ×6): these functions resolved names through the CALLER's
-- search_path, so a role able to create objects earlier on that path could shadow what they call.
-- Pinned. The two key generators call pgcrypto unqualified, so their path includes `extensions`.
ALTER FUNCTION public.touch_updated_at()                SET search_path = public, pg_temp;
ALTER FUNCTION public.semver_key(text)                  SET search_path = public, pg_temp;
ALTER FUNCTION public.jsonb_matches_type(jsonb, text)   SET search_path = public, pg_temp;
ALTER FUNCTION public.config_template_coherence()       SET search_path = public, extensions, pg_temp;
ALTER FUNCTION public.generate_publishable_key(text)    SET search_path = public, extensions, pg_temp;
ALTER FUNCTION public.generate_access_token()           SET search_path = public, extensions, pg_temp;

-- auth_rls_initplan (WARN ×6): `auth.uid()` in a policy is re-evaluated per row; `(select auth.uid())`
-- is evaluated once per statement. Same predicate, same result — only the plan changes.
ALTER POLICY app_select ON public.app
  USING (public.is_app_member(id) OR owner_id = (SELECT auth.uid()));
ALTER POLICY app_insert ON public.app
  WITH CHECK (owner_id = (SELECT auth.uid()));
ALTER POLICY app_invitation_write ON public.app_invitation
  WITH CHECK (public.has_app_role(app_id, ARRAY['owner']) AND invited_by = (SELECT auth.uid()));
ALTER POLICY access_token_own ON public.access_token
  USING (user_id = (SELECT auth.uid())) WITH CHECK (user_id = (SELECT auth.uid()));
ALTER POLICY access_token_app_own ON public.access_token_app
  USING (EXISTS (SELECT 1 FROM public.access_token t WHERE t.id = access_token_app.token_id AND t.user_id = (SELECT auth.uid())))
  WITH CHECK (EXISTS (SELECT 1 FROM public.access_token t WHERE t.id = access_token_app.token_id AND t.user_id = (SELECT auth.uid())));
ALTER POLICY profile_select ON public.profile
  USING (user_id = (SELECT auth.uid())
         OR EXISTS (SELECT 1 FROM public.app_member mine JOIN public.app_member theirs ON theirs.app_id = mine.app_id
                     WHERE mine.user_id = (SELECT auth.uid()) AND theirs.user_id = profile.user_id));
