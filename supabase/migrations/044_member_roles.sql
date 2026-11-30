-- 044 — owners change members' roles; every product keeps an owner.
--
-- Owners could already UPDATE app_member through the app_member_write policy, but nothing stopped
-- the last owner being demoted or removed — by a role change, by leave_app (which only guards the
-- creator), or by a delete. A product with no owner can never be administered again.
--
-- The rule lives in a trigger, not in a new RPC: every path that writes app_member — the dashboard,
-- leave_app, the admin API, a hand-written query — goes through it.

CREATE OR REPLACE FUNCTION public.app_member_keep_owner() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
    -- Only losing an owner matters.
    IF OLD.role <> 'owner' OR (TG_OP = 'UPDATE' AND NEW.role = 'owner' AND NEW.app_id = OLD.app_id) THEN
        RETURN COALESCE(NEW, OLD);
    END IF;
    -- Deleting the product cascades its members; there is nothing left to protect.
    IF NOT EXISTS (SELECT 1 FROM public.app WHERE id = OLD.app_id) THEN
        RETURN COALESCE(NEW, OLD);
    END IF;
    -- Serialise per product: two owners demoting each other at once must not both succeed.
    PERFORM 1 FROM public.app WHERE id = OLD.app_id FOR UPDATE;
    IF NOT EXISTS (SELECT 1 FROM public.app_member
                   WHERE app_id = OLD.app_id AND role = 'owner' AND user_id <> OLD.user_id) THEN
        RAISE EXCEPTION 'a product needs at least one owner — make someone else an owner first'
            USING ERRCODE = 'check_violation';
    END IF;
    -- The creator's own role is theirs to change: a co-owner cannot demote or remove them.
    IF auth.uid() IS DISTINCT FROM OLD.user_id
       AND EXISTS (SELECT 1 FROM public.app WHERE id = OLD.app_id AND owner_id = OLD.user_id) THEN
        RAISE EXCEPTION 'only the person who created this product can change their own role'
            USING ERRCODE = 'insufficient_privilege';
    END IF;
    RETURN COALESCE(NEW, OLD);
END $$;

REVOKE ALL ON FUNCTION public.app_member_keep_owner() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_app_member_keep_owner ON public.app_member;
CREATE TRIGGER trg_app_member_keep_owner
    BEFORE UPDATE OR DELETE ON public.app_member
    FOR EACH ROW EXECUTE FUNCTION public.app_member_keep_owner();
