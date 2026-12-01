-- Rollback 044: owners can again demote the last owner.
DROP TRIGGER IF EXISTS trg_app_member_keep_owner ON public.app_member;
DROP FUNCTION IF EXISTS public.app_member_keep_owner();
