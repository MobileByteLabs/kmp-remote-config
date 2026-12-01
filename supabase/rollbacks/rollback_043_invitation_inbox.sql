DROP FUNCTION IF EXISTS public.invitation_respond(uuid, boolean);
DROP FUNCTION IF EXISTS public.my_invitations();
DROP INDEX IF EXISTS public.idx_app_invitation_pending;
CREATE UNIQUE INDEX IF NOT EXISTS idx_app_invitation_pending ON public.app_invitation (app_id, email) WHERE accepted_at IS NULL AND revoked_at IS NULL;
ALTER TABLE public.app_invitation DROP COLUMN IF EXISTS declined_at;
-- invitation_accept_pending keeps the 043 body (the 023 one never ran without error).
NOTIFY pgrst, 'reload schema';
