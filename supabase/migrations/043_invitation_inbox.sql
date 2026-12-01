-- ============================================================
-- 043 — invitations the invitee can see and answer (rconfig-firebase-parity / 12 T6).
--
-- 023 auto-accepted on sign-in through invitation_accept_pending(), which never worked: its
-- RETURNS TABLE (app_id, role) columns made `ON CONFLICT (app_id, user_id)` ambiguous, every call
-- raised, and the sign-in callback swallowed the error. Fixed below — and sign-in no longer accepts
-- silently: the invitee sees each invitation (product, role, who invited them) and accepts or
-- declines it.
-- ============================================================

ALTER TABLE public.app_invitation ADD COLUMN IF NOT EXISTS declined_at timestamptz;

CREATE OR REPLACE FUNCTION public.invitation_accept_pending()
RETURNS TABLE (app_id uuid, role text)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
#variable_conflict use_column
DECLARE v_email text; v_uid uuid;
BEGIN
  v_uid := auth.uid();
  IF v_uid IS NULL THEN RETURN; END IF;
  v_email := nullif(trim(lower(auth.jwt() ->> 'email')), '');
  IF v_email IS NULL THEN RETURN; END IF;
  RETURN QUERY
  WITH claimable AS (
    SELECT i.id, i.app_id, i.role FROM public.app_invitation i
     WHERE i.email = v_email AND i.accepted_at IS NULL AND i.revoked_at IS NULL AND i.declined_at IS NULL
       AND i.expires_at > now()
    FOR UPDATE SKIP LOCKED
  ), granted AS (
    INSERT INTO public.app_member (app_id, user_id, role)
    SELECT c.app_id, v_uid, c.role FROM claimable c
    ON CONFLICT (app_id, user_id) DO NOTHING
    RETURNING public.app_member.app_id
  ), consumed AS (
    UPDATE public.app_invitation i SET accepted_at = now(), accepted_by = v_uid
      FROM claimable c WHERE i.id = c.id
    RETURNING i.app_id, i.role
  )
  SELECT c.app_id, c.role FROM consumed c;
END $$;

-- What the signed-in person has been invited to. They are not a member yet, so RLS hides the
-- product row from them; this returns just what an invitation needs to show.
CREATE OR REPLACE FUNCTION public.my_invitations()
RETURNS TABLE (id uuid, app_id uuid, app_name text, role text, invited_by text, created_at timestamptz, expires_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
    SELECT i.id, i.app_id, a.display_name, i.role, COALESCE(p.email, 'a teammate'), i.created_at, i.expires_at
      FROM public.app_invitation i
      JOIN public.app a ON a.id = i.app_id
      LEFT JOIN public.profile p ON p.user_id = i.invited_by
     WHERE i.email = nullif(trim(lower(auth.jwt() ->> 'email')), '')
       AND i.accepted_at IS NULL AND i.revoked_at IS NULL AND i.declined_at IS NULL AND i.expires_at > now()
     ORDER BY i.created_at DESC
$$;

-- Accept → membership with the invited role (an existing membership is kept, never demoted).
-- Decline → the invitation is closed and the owner sees it declined.
CREATE OR REPLACE FUNCTION public.invitation_respond(p_invitation uuid, p_accept boolean) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
#variable_conflict use_column
DECLARE inv public.app_invitation; v_uid uuid := auth.uid();
        v_email text := nullif(trim(lower(auth.jwt() ->> 'email')), '');
BEGIN
    SELECT * INTO inv FROM public.app_invitation WHERE id = p_invitation FOR UPDATE;
    IF inv.id IS NULL OR v_uid IS NULL OR inv.email IS DISTINCT FROM v_email THEN
        RAISE EXCEPTION 'invitation not found' USING ERRCODE = 'no_data_found';
    END IF;
    IF inv.accepted_at IS NOT NULL OR inv.revoked_at IS NOT NULL OR inv.declined_at IS NOT NULL OR inv.expires_at <= now() THEN
        RAISE EXCEPTION 'this invitation is no longer open' USING ERRCODE = 'check_violation';
    END IF;
    IF p_accept THEN
        INSERT INTO public.app_member (app_id, user_id, role) VALUES (inv.app_id, v_uid, inv.role)
        ON CONFLICT (app_id, user_id) DO NOTHING;
        UPDATE public.app_invitation SET accepted_at = now(), accepted_by = v_uid WHERE id = inv.id;
    ELSE
        UPDATE public.app_invitation SET declined_at = now() WHERE id = inv.id;
    END IF;
    RETURN inv.app_id;
END $$;

-- The pending-invitation uniqueness must also release a declined invitation, so it can be re-sent.
DROP INDEX IF EXISTS public.idx_app_invitation_pending;
CREATE UNIQUE INDEX IF NOT EXISTS idx_app_invitation_pending
    ON public.app_invitation (app_id, email) WHERE accepted_at IS NULL AND revoked_at IS NULL AND declined_at IS NULL;

-- Leave a product you were added to. Its creator cannot (a product must not be left ownerless);
-- they delete the product instead.
CREATE OR REPLACE FUNCTION public.leave_app(p_app uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
    IF auth.uid() IS NULL THEN RAISE EXCEPTION 'not signed in' USING ERRCODE = 'insufficient_privilege'; END IF;
    IF EXISTS (SELECT 1 FROM public.app WHERE id = p_app AND owner_id = auth.uid()) THEN
        RAISE EXCEPTION 'you created this product — delete it instead of leaving' USING ERRCODE = 'check_violation';
    END IF;
    DELETE FROM public.app_member WHERE app_id = p_app AND user_id = auth.uid();
END $$;

REVOKE EXECUTE ON FUNCTION public.leave_app(uuid) FROM PUBLIC, anon;
GRANT  EXECUTE ON FUNCTION public.leave_app(uuid) TO authenticated;
REVOKE EXECUTE ON FUNCTION public.invitation_accept_pending() FROM PUBLIC, anon;
GRANT  EXECUTE ON FUNCTION public.invitation_accept_pending() TO authenticated;
REVOKE EXECUTE ON FUNCTION public.my_invitations() FROM PUBLIC, anon;
GRANT  EXECUTE ON FUNCTION public.my_invitations() TO authenticated;
REVOKE EXECUTE ON FUNCTION public.invitation_respond(uuid, boolean) FROM PUBLIC, anon;
GRANT  EXECUTE ON FUNCTION public.invitation_respond(uuid, boolean) TO authenticated;
NOTIFY pgrst, 'reload schema';
