-- Marketplace counterpart visibility for the users boundary (0102 companion).
--
-- The 0102 users SELECT policy exposes a row to the owner, active staff, or an
-- existing chat-conversation counterpart. The marketplace flows in
-- src/app/api/_lib/slice.ts (fetchRequestDetail, fetchRequestsForCaller,
-- fetchOffersForCaller) left-join users to render the specialist name/phone
-- for a request owner and the client name for a specialist who offered —
-- relationships that exist BEFORE any conversation, so 0102 turned those
-- names into silent NULLs (UI fallbacks such as «متخصص»).
--
-- This migration adds the participation predicate the 0102 design note
-- anticipated ("cross-user reads that are not participation-based go through
-- definer functions … instead of loosening RLS"): a SECURITY DEFINER helper
-- that returns true only for real marketplace relationships, wired into the
-- same users SELECT policy as the chat-counterpart branch:
--   1. the caller owns a request and the target is its selected specialist;
--   2. the caller owns a request and the target offered on it (offers.user_id
--      is the specialist's user id);
--   3. the caller offered on a request and the target owns it.
-- Every branch is index-driven (requests.user_id, offers.request_id,
-- offers.user_id, specialist_profiles.user_id unique). No column grants
-- change; the users table carries no credential material (0074), and the
-- contact phone in these flows remains gated by the app-layer contact-unlock
-- rule in fetchRequestDetail.
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.karixo_rls_user_marketplace_counterpart_visible(p_target_id text)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $function$
DECLARE v_subject text;
BEGIN
  v_subject := public.karixo_rls_user_id();
  IF v_subject IS NULL OR p_target_id IS NULL OR p_target_id = '' OR p_target_id = v_subject THEN
    RETURN false;
  END IF;
  -- 1) selected specialist on one of the caller's own requests
  IF EXISTS (
    SELECT 1 FROM public.requests r
      JOIN public.specialist_profiles sp ON sp.id = r.selected_specialist_id
     WHERE r.user_id = v_subject AND sp.user_id = p_target_id
  ) THEN
    RETURN true;
  END IF;
  -- 2) an offer on one of the caller's own requests
  IF EXISTS (
    SELECT 1 FROM public.offers o
      JOIN public.requests r ON r.id = o.request_id
     WHERE r.user_id = v_subject AND o.user_id = p_target_id
  ) THEN
    RETURN true;
  END IF;
  -- 3) the caller offered on a request owned by the target
  RETURN EXISTS (
    SELECT 1 FROM public.offers o
      JOIN public.requests r ON r.id = o.request_id
     WHERE o.user_id = v_subject AND r.user_id = p_target_id
  );
END
$function$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.karixo_rls_user_marketplace_counterpart_visible(text) FROM PUBLIC, authenticated;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.karixo_rls_user_marketplace_counterpart_visible(text) TO karixo_runtime;--> statement-breakpoint
DROP POLICY IF EXISTS karixo_users_self_or_staff_select ON public.users;--> statement-breakpoint
CREATE POLICY karixo_users_self_or_staff_select ON public.users FOR SELECT TO karixo_runtime
  USING (id = public.karixo_rls_user_id()
     OR public.karixo_rls_active_staff()
     OR public.karixo_rls_user_chat_counterpart_visible(id)
     OR public.karixo_rls_user_marketplace_counterpart_visible(id));