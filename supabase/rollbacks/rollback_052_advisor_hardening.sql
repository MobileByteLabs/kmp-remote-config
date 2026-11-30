-- Rollback 052 — unpins search_path and restores the per-row auth.uid() policy expressions.
ALTER FUNCTION public.touch_updated_at()              RESET search_path;
ALTER FUNCTION public.semver_key(text)                RESET search_path;
ALTER FUNCTION public.jsonb_matches_type(jsonb, text) RESET search_path;
ALTER FUNCTION public.config_template_coherence()     RESET search_path;
ALTER FUNCTION public.generate_publishable_key(text)  RESET search_path;
ALTER FUNCTION public.generate_access_token()         RESET search_path;
ALTER POLICY app_select ON public.app USING (public.is_app_member(id) OR owner_id = auth.uid());
ALTER POLICY app_insert ON public.app WITH CHECK (owner_id = auth.uid());
ALTER POLICY app_invitation_write ON public.app_invitation WITH CHECK (public.has_app_role(app_id, ARRAY['owner']) AND invited_by = auth.uid());
ALTER POLICY access_token_own ON public.access_token USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());
ALTER POLICY access_token_app_own ON public.access_token_app
  USING (EXISTS (SELECT 1 FROM public.access_token t WHERE t.id = access_token_app.token_id AND t.user_id = auth.uid()))
  WITH CHECK (EXISTS (SELECT 1 FROM public.access_token t WHERE t.id = access_token_app.token_id AND t.user_id = auth.uid()));
ALTER POLICY profile_select ON public.profile
  USING (user_id = auth.uid() OR EXISTS (SELECT 1 FROM public.app_member mine JOIN public.app_member theirs ON theirs.app_id = mine.app_id
                                          WHERE mine.user_id = auth.uid() AND theirs.user_id = profile.user_id));
