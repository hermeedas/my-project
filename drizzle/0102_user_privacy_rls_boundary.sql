-- User-privacy RLS boundary for the identity-adjacent tables.
--
-- Audit finding this closes: `users`, `user_roles`, `user_webauthn_credentials`,
-- `user_blocks` and `user_activity_logs` had no row-level security at all, so
-- karixo_runtime could read (and partly write) every user's private rows with
-- no identity context — and `user_roles` was writable, which is a privilege-
-- escalation path. The same pass covers the sibling auth-state tables found by
-- the fresh catalog audit: `auth_step_ups`, `webauthn_challenges`,
-- `account_deletions` and `system_users`.
--
-- Design (consistent with 0063/0076/0077/0078):
--   * Policies are role-scoped TO karixo_runtime; the migration owner
--     (karixo_migrator) keeps its owner bypass for SECURITY DEFINER functions,
--     so every existing definer path (auth bootstrap, profile creation,
--     cleanup) is unaffected.
--   * No policy grants a blanket read. Visibility is: own rows, active staff,
--     or (users only) an existing chat-conversation counterpart. Cross-user
--     reads that are not participation-based go through definer functions
--     (0103) that verify a server-side HMAC proof instead of loosening RLS.
--   * Fail-closed: with no valid transaction-bound identity every policy below
--     evaluates to NULL/false, so an unscoped connection sees zero rows.
--   * karixo_identity_job retains its SELECT-only user lane (column grants
--     restrict it to id/phone/role/identity_role_epoch/is_active/is_verified/
--     deleted_at/suspended_at). Migration 0109 supplies its row-lock RPC; the
--     job receives no UPDATE privilege on users.
--   * Grants are narrowed where no code path needs them (webauthn hard DELETE,
--     account_deletions DELETE); soft-delete/processing flows are unaffected.

--> statement-breakpoint
-- Chat counterpart visibility: true when the transaction-bound caller and the
-- target user share a conversation (customer side ↔ specialist side). This is
-- SECURITY DEFINER and owned by the migration owner, so its reads of
-- conversations/specialist_profiles bypass RLS and cannot recurse into the
-- users policies that call it.
CREATE OR REPLACE FUNCTION public.karixo_rls_user_chat_counterpart_visible(p_target_id text)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $function$
DECLARE
  v_subject text;
BEGIN
  v_subject := public.karixo_rls_user_id();
  IF v_subject IS NULL OR p_target_id IS NULL OR p_target_id = '' OR p_target_id = v_subject THEN
    RETURN false;
  END IF;
  RETURN EXISTS (
    SELECT 1
      FROM public.conversations c
      JOIN public.specialist_profiles sp ON sp.id = c.specialist_id
     WHERE (c.customer_id = v_subject AND sp.user_id = p_target_id)
        OR (c.customer_id = p_target_id AND sp.user_id = v_subject)
  );
END
$function$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.karixo_rls_user_chat_counterpart_visible(text) FROM PUBLIC, authenticated;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.karixo_rls_user_chat_counterpart_visible(text) TO karixo_runtime;--> statement-breakpoint
-- Report-target existence for the user-facing report flow. The caller must be
-- identity-bound (an unscoped connection gets false); the target must not be
-- deleted. This keeps "does this user exist" out of the users SELECT policy,
-- which would otherwise have to expose every row to every identity.
CREATE OR REPLACE FUNCTION public.karixo_rls_report_target_visible(p_target_id text)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $function$
BEGIN
  IF public.karixo_rls_user_id() IS NULL OR p_target_id IS NULL OR p_target_id = '' THEN
    RETURN false;
  END IF;
  RETURN EXISTS (SELECT 1 FROM public.users u WHERE u.id = p_target_id AND u.deleted_at IS NULL);
END
$function$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.karixo_rls_report_target_visible(text) FROM PUBLIC, authenticated;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.karixo_rls_report_target_visible(text) TO karixo_runtime;--> statement-breakpoint
-- Bounded retention cleanup for user activity logs. The runtime role never
-- holds DELETE on the table; the definer function fixes the cutoff predicate
-- and uses SKIP LOCKED for concurrent schedulers (0066 notifications precedent).
CREATE OR REPLACE FUNCTION public.karixo_rls_prune_user_activity_logs(p_cutoff timestamptz, p_limit integer)
RETURNS integer
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $function$
DECLARE
  removed integer;
BEGIN
  IF p_cutoff IS NULL OR p_limit IS NULL OR p_limit < 1 OR p_limit > 10000 THEN
    RAISE EXCEPTION 'invalid activity log cleanup batch' USING ERRCODE='22023';
  END IF;
  WITH candidates AS (
    SELECT id FROM public.user_activity_logs
    WHERE created_at < p_cutoff
    ORDER BY created_at, id LIMIT p_limit FOR UPDATE SKIP LOCKED
  ), removed_rows AS (
    DELETE FROM public.user_activity_logs l USING candidates c WHERE l.id = c.id RETURNING 1
  ) SELECT count(*)::integer INTO removed FROM removed_rows;
  RETURN coalesce(removed, 0);
END
$function$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.karixo_rls_prune_user_activity_logs(timestamptz,integer) FROM PUBLIC, authenticated;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.karixo_rls_prune_user_activity_logs(timestamptz,integer) TO karixo_runtime;--> statement-breakpoint
DO $activity_cleanup_worker$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname='karixo_worker') THEN
    GRANT EXECUTE ON FUNCTION public.karixo_rls_prune_user_activity_logs(timestamptz,integer) TO karixo_worker;
  END IF;
END
$activity_cleanup_worker$;--> statement-breakpoint
-- Expired step-up cleanup: the runtime role keeps no DELETE on auth_step_ups;
-- the definer function removes only expired rows in a bounded batch.
CREATE OR REPLACE FUNCTION public.karixo_rls_prune_expired_step_ups(p_limit integer)
RETURNS integer
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $function$
DECLARE
  removed integer;
BEGIN
  IF p_limit IS NULL OR p_limit < 1 OR p_limit > 10000 THEN
    RAISE EXCEPTION 'invalid step-up cleanup batch' USING ERRCODE='22023';
  END IF;
  WITH candidates AS (
    SELECT id FROM public.auth_step_ups
    WHERE expires_at <= clock_timestamp()
    ORDER BY expires_at, id LIMIT p_limit FOR UPDATE SKIP LOCKED
  ), removed_rows AS (
    DELETE FROM public.auth_step_ups s USING candidates c WHERE s.id = c.id RETURNING 1
  ) SELECT count(*)::integer INTO removed FROM removed_rows;
  RETURN coalesce(removed, 0);
END
$function$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.karixo_rls_prune_expired_step_ups(integer) FROM PUBLIC, authenticated;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.karixo_rls_prune_expired_step_ups(integer) TO karixo_runtime;--> statement-breakpoint
DO $stepup_cleanup_worker$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname='karixo_worker') THEN
    GRANT EXECUTE ON FUNCTION public.karixo_rls_prune_expired_step_ups(integer) TO karixo_worker;
  END IF;
END
$stepup_cleanup_worker$;--> statement-breakpoint

-- ── users ───────────────────────────────────────────────────────────────────
ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY IF EXISTS karixo_users_self_or_staff_select ON public.users;--> statement-breakpoint
CREATE POLICY karixo_users_self_or_staff_select ON public.users FOR SELECT TO karixo_runtime
  USING (id = public.karixo_rls_user_id()
     OR public.karixo_rls_active_staff()
     OR public.karixo_rls_user_chat_counterpart_visible(id));--> statement-breakpoint
DROP POLICY IF EXISTS karixo_users_self_insert ON public.users;--> statement-breakpoint
CREATE POLICY karixo_users_self_insert ON public.users FOR INSERT TO karixo_runtime
  WITH CHECK (id = public.karixo_rls_user_id() OR public.karixo_rls_active_staff());--> statement-breakpoint
DROP POLICY IF EXISTS karixo_users_self_or_staff_update ON public.users;--> statement-breakpoint
CREATE POLICY karixo_users_self_or_staff_update ON public.users FOR UPDATE TO karixo_runtime
  USING (id = public.karixo_rls_user_id() OR public.karixo_rls_active_staff())
  WITH CHECK (id = public.karixo_rls_user_id() OR public.karixo_rls_active_staff());--> statement-breakpoint
-- The identity billing worker keeps its current effective access: its column
-- grants (0067-era identity-billing provisioning) already restrict it to
-- id/phone/role/identity_role_epoch/is_active/is_verified/deleted_at/
-- suspended_at. The job uses a narrowly-scoped SECURITY DEFINER row-lock RPC
-- (0109) instead of UPDATE(id), so this policy is SELECT-only.
DO $users_identity_job$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname='karixo_identity_job') THEN
    DROP POLICY IF EXISTS karixo_users_identity_job_select ON public.users;
    CREATE POLICY karixo_users_identity_job_select ON public.users FOR SELECT TO karixo_identity_job USING (true);
  END IF;
END
$users_identity_job$;--> statement-breakpoint

-- ── user_roles (RBAC assignments) ───────────────────────────────────────────
-- Writes are staff-only: a non-staff identity that could insert its own
-- user_roles row would escalate to any permission set. Self-read keeps
-- resolvePermissionsForUser working.
ALTER TABLE public.user_roles ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY IF EXISTS karixo_user_roles_self_or_staff_select ON public.user_roles;--> statement-breakpoint
CREATE POLICY karixo_user_roles_self_or_staff_select ON public.user_roles FOR SELECT TO karixo_runtime
  USING (user_id = public.karixo_rls_user_id() OR public.karixo_rls_active_staff());--> statement-breakpoint
DROP POLICY IF EXISTS karixo_user_roles_staff_insert ON public.user_roles;--> statement-breakpoint
CREATE POLICY karixo_user_roles_staff_insert ON public.user_roles FOR INSERT TO karixo_runtime
  WITH CHECK (public.karixo_rls_active_staff());--> statement-breakpoint
DROP POLICY IF EXISTS karixo_user_roles_staff_update ON public.user_roles;--> statement-breakpoint
CREATE POLICY karixo_user_roles_staff_update ON public.user_roles FOR UPDATE TO karixo_runtime
  USING (public.karixo_rls_active_staff())
  WITH CHECK (public.karixo_rls_active_staff());--> statement-breakpoint
DROP POLICY IF EXISTS karixo_user_roles_staff_delete ON public.user_roles;--> statement-breakpoint
CREATE POLICY karixo_user_roles_staff_delete ON public.user_roles FOR DELETE TO karixo_runtime
  USING (public.karixo_rls_active_staff());--> statement-breakpoint

-- ── user_webauthn_credentials ───────────────────────────────────────────────
-- Owner-only. Pre-authentication passkey login reads through the signed
-- definer functions in 0103; revocation stays a soft delete, so the runtime
-- role never needs hard DELETE.
ALTER TABLE public.user_webauthn_credentials ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY IF EXISTS karixo_user_webauthn_owner_select ON public.user_webauthn_credentials;--> statement-breakpoint
CREATE POLICY karixo_user_webauthn_owner_select ON public.user_webauthn_credentials FOR SELECT TO karixo_runtime
  USING (user_id = public.karixo_rls_user_id());--> statement-breakpoint
DROP POLICY IF EXISTS karixo_user_webauthn_owner_insert ON public.user_webauthn_credentials;--> statement-breakpoint
CREATE POLICY karixo_user_webauthn_owner_insert ON public.user_webauthn_credentials FOR INSERT TO karixo_runtime
  WITH CHECK (user_id = public.karixo_rls_user_id());--> statement-breakpoint
DROP POLICY IF EXISTS karixo_user_webauthn_owner_update ON public.user_webauthn_credentials;--> statement-breakpoint
CREATE POLICY karixo_user_webauthn_owner_update ON public.user_webauthn_credentials FOR UPDATE TO karixo_runtime
  USING (user_id = public.karixo_rls_user_id())
  WITH CHECK (user_id = public.karixo_rls_user_id());--> statement-breakpoint
REVOKE DELETE ON TABLE public.user_webauthn_credentials FROM karixo_runtime;--> statement-breakpoint

-- ── user_blocks ─────────────────────────────────────────────────────────────
-- Both directions of a block are visible to the two people in it (chat-access
-- checks the pair), writes are blocker-only (chat-block.ts), staff may read
-- for moderation/audit.
ALTER TABLE public.user_blocks ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY IF EXISTS karixo_user_blocks_participant_select ON public.user_blocks;--> statement-breakpoint
CREATE POLICY karixo_user_blocks_participant_select ON public.user_blocks FOR SELECT TO karixo_runtime
  USING (blocker_id = public.karixo_rls_user_id()
     OR blocked_id = public.karixo_rls_user_id()
     OR public.karixo_rls_active_staff());--> statement-breakpoint
DROP POLICY IF EXISTS karixo_user_blocks_self_insert ON public.user_blocks;--> statement-breakpoint
CREATE POLICY karixo_user_blocks_self_insert ON public.user_blocks FOR INSERT TO karixo_runtime
  WITH CHECK (blocker_id = public.karixo_rls_user_id());--> statement-breakpoint
DROP POLICY IF EXISTS karixo_user_blocks_self_update ON public.user_blocks;--> statement-breakpoint
CREATE POLICY karixo_user_blocks_self_update ON public.user_blocks FOR UPDATE TO karixo_runtime
  USING (blocker_id = public.karixo_rls_user_id())
  WITH CHECK (blocker_id = public.karixo_rls_user_id());--> statement-breakpoint
DROP POLICY IF EXISTS karixo_user_blocks_self_delete ON public.user_blocks;--> statement-breakpoint
CREATE POLICY karixo_user_blocks_self_delete ON public.user_blocks FOR DELETE TO karixo_runtime
  USING (blocker_id = public.karixo_rls_user_id());--> statement-breakpoint

-- ── user_activity_logs ──────────────────────────────────────────────────────
-- Own rows + staff audit reads. The 'unknown' subject is the pre-session
-- login-failure marker written before any account is resolved; it carries no
-- user data and cannot impersonate a resolved identity. Retention deletes go
-- through the definer prune function above (runtime holds no DELETE).
ALTER TABLE public.user_activity_logs ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY IF EXISTS karixo_user_activity_self_or_staff_select ON public.user_activity_logs;--> statement-breakpoint
CREATE POLICY karixo_user_activity_self_or_staff_select ON public.user_activity_logs FOR SELECT TO karixo_runtime
  USING (user_id = public.karixo_rls_user_id() OR public.karixo_rls_active_staff());--> statement-breakpoint
DROP POLICY IF EXISTS karixo_user_activity_self_insert ON public.user_activity_logs;--> statement-breakpoint
CREATE POLICY karixo_user_activity_self_insert ON public.user_activity_logs FOR INSERT TO karixo_runtime
  WITH CHECK (user_id = public.karixo_rls_user_id() OR user_id = 'unknown');--> statement-breakpoint

-- ── auth_step_ups ───────────────────────────────────────────────────────────
-- Step-up assurance records are consumed only by their own subject (the
-- staff/member who proved the second factor); raw pool queries in
-- step-up-service.ts join users+sessions as the same subject and stay
-- policy-compatible. Expiry cleanup uses the definer prune function.
ALTER TABLE public.auth_step_ups ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY IF EXISTS karixo_auth_step_ups_owner_select ON public.auth_step_ups;--> statement-breakpoint
CREATE POLICY karixo_auth_step_ups_owner_select ON public.auth_step_ups FOR SELECT TO karixo_runtime
  USING (user_id = public.karixo_rls_user_id());--> statement-breakpoint
DROP POLICY IF EXISTS karixo_auth_step_ups_owner_insert ON public.auth_step_ups;--> statement-breakpoint
CREATE POLICY karixo_auth_step_ups_owner_insert ON public.auth_step_ups FOR INSERT TO karixo_runtime
  WITH CHECK (user_id = public.karixo_rls_user_id());--> statement-breakpoint
DROP POLICY IF EXISTS karixo_auth_step_ups_owner_update ON public.auth_step_ups;--> statement-breakpoint
CREATE POLICY karixo_auth_step_ups_owner_update ON public.auth_step_ups FOR UPDATE TO karixo_runtime
  USING (user_id = public.karixo_rls_user_id())
  WITH CHECK (user_id = public.karixo_rls_user_id());--> statement-breakpoint
REVOKE DELETE ON TABLE public.auth_step_ups FROM karixo_runtime;--> statement-breakpoint

-- ── webauthn_challenges ─────────────────────────────────────────────────────
-- Full layer-1 lockdown: every issue/consume path (pre-auth login included)
-- goes through the signed definer functions in 0103, exactly like
-- otp_challenges (0078) and user_auth_credentials. RLS is enabled with no
-- policies so that even a future accidental grant stays deny-by-default.
REVOKE ALL ON TABLE public.webauthn_challenges FROM PUBLIC, authenticated, karixo_runtime;--> statement-breakpoint
ALTER TABLE public.webauthn_challenges ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

-- ── account_deletions ───────────────────────────────────────────────────────
-- The account holder creates and updates their own deletion request
-- (profile/delete route runs inside withRlsUserTransaction); staff/admin
-- flows may read and finalize. No application code path hard-deletes rows.
ALTER TABLE public.account_deletions ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY IF EXISTS karixo_account_deletions_self_or_staff_select ON public.account_deletions;--> statement-breakpoint
CREATE POLICY karixo_account_deletions_self_or_staff_select ON public.account_deletions FOR SELECT TO karixo_runtime
  USING (user_id = public.karixo_rls_user_id() OR public.karixo_rls_active_staff());--> statement-breakpoint
DROP POLICY IF EXISTS karixo_account_deletions_self_insert ON public.account_deletions;--> statement-breakpoint
CREATE POLICY karixo_account_deletions_self_insert ON public.account_deletions FOR INSERT TO karixo_runtime
  WITH CHECK (user_id = public.karixo_rls_user_id());--> statement-breakpoint
DROP POLICY IF EXISTS karixo_account_deletions_self_or_staff_update ON public.account_deletions;--> statement-breakpoint
CREATE POLICY karixo_account_deletions_self_or_staff_update ON public.account_deletions FOR UPDATE TO karixo_runtime
  USING (user_id = public.karixo_rls_user_id() OR public.karixo_rls_active_staff())
  WITH CHECK (user_id = public.karixo_rls_user_id() OR public.karixo_rls_active_staff());--> statement-breakpoint
REVOKE DELETE ON TABLE public.account_deletions FROM karixo_runtime;--> statement-breakpoint

-- ── system_users ────────────────────────────────────────────────────────────
-- Staff directory only. Active-staff identities manage it (admin routes run
-- inside the verified identity scope); ordinary users never touch it.
ALTER TABLE public.system_users ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY IF EXISTS karixo_system_users_staff_select ON public.system_users;--> statement-breakpoint
CREATE POLICY karixo_system_users_staff_select ON public.system_users FOR SELECT TO karixo_runtime
  USING (public.karixo_rls_active_staff());--> statement-breakpoint
DROP POLICY IF EXISTS karixo_system_users_staff_insert ON public.system_users;--> statement-breakpoint
CREATE POLICY karixo_system_users_staff_insert ON public.system_users FOR INSERT TO karixo_runtime
  WITH CHECK (public.karixo_rls_active_staff());--> statement-breakpoint
DROP POLICY IF EXISTS karixo_system_users_staff_update ON public.system_users;--> statement-breakpoint
CREATE POLICY karixo_system_users_staff_update ON public.system_users FOR UPDATE TO karixo_runtime
  USING (public.karixo_rls_active_staff())
  WITH CHECK (public.karixo_rls_active_staff());--> statement-breakpoint
DROP POLICY IF EXISTS karixo_system_users_staff_delete ON public.system_users;--> statement-breakpoint
CREATE POLICY karixo_system_users_staff_delete ON public.system_users FOR DELETE TO karixo_runtime
  USING (public.karixo_rls_active_staff());