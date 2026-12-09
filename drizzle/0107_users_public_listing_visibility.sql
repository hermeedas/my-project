-- Restore the unauthenticated marketplace directory without widening the
-- `users` privacy boundary.
--
-- ── The defect ─────────────────────────────────────────────────────────────
-- 0102 made every `users` read identity-bound. Seven public surfaces
-- inner-join `users` to project the display name and avatar of a listed
-- specialist:
--   GET  /api/explore/specialists        (src/app/api/explore/specialists/route.ts)
--   GET  /api/explore/specialists/[id]   (src/app/api/explore/specialists/[id]/route.ts)
--   GET  /api/specialists                (src/app/api/specialists/route.ts)
--   GET  /api/specialists/[id]/availability
--   specialist search / sitemap          (src/services/search/specialistSearch.ts)
--   public SEO gate                      (src/services/seo/serviceSeo.ts)
--   agent marketplace lookup             (src/core/agent/KarixoAgentCore.ts)
-- A public visitor has no transaction identity, so `karixo_rls_user_id()` is
-- NULL, every 0102 branch evaluates false, and each join returns zero rows:
-- discovery rendered empty. Measured on a live fixture — the directory query
-- returned 0 rows for an unscoped `karixo_runtime` connection while the table
-- owner saw the same rows.
--
-- ── Why the obvious fix was rejected ───────────────────────────────────────
-- The tempting change is a fifth SELECT branch on `users`:
--   OR public.karixo_rls_user_publicly_listed(id)
-- That was built and measured, and it leaks. `users` has 22 columns, and RLS
-- is row-level, so an anonymous `karixo_runtime` connection could then read
-- `phone`, `email`, `last_login_at` and 19 other columns for every listed
-- specialist — data the marketplace has never published. Verified directly:
-- an unbound connection selected the phone number of every listed specialist.
-- A route that happens to project four columns does not make the other
-- eighteen unreachable.
--
-- ── The fix: a narrow public projection, matching 0088 ─────────────────────
-- 0088 already solved this exact problem for `requests` with
-- `karixo_marketplace_requests`: a `security_barrier` view owned by the
-- migrator (which owns the table, so it is not subject to the table's RLS),
-- restricting rows to the public conditions and projecting only the columns
-- the marketplace publishes. This migration adds the sibling view for
-- specialists and leaves the `users` policy exactly as 0106 left it.
--
-- `karixo_marketplace_specialist_accounts` exposes ONLY the four user-derived
-- public fields, keyed by user id, for accounts that are actually listed.
-- Phone, email, login timestamps and every other column stay unreachable to
-- an unbound connection. The public routes join this view instead of `users`.
--
-- Not widened, deliberately:
--   * Review authors. `reviews` is a public table and the UI already falls
--     back to «کارفرمای کاریکسو» when the reviewer row is hidden
--     (src/components/specialist/SpecialistProfileInteractive.tsx).
--   * Contact fields. The 0079 contact-unlock gate is untouched.
--
-- ── Performance ────────────────────────────────────────────────────────────
-- A function-qualified RLS table also destroys the join plan: PostgreSQL will
-- not choose a Hash Join across an opaque RLS predicate and falls back to a
-- Nested Loop. Measured on a 3,002-profile fixture, unscoped connection, the
-- public directory query:
--   RLS disabled (pre-0102)   Hash Join      92 buffers      ~3 ms
--   0102 policy               Nested Loop  147,354 buffers  ~2,600 ms
--   with a public RLS branch  Nested Loop  147,380 buffers  ~2,830 ms
-- Routing the public directory through a plain view keeps the Hash Join and
-- removes the per-row predicate entirely, so the directory is fast again
-- without loosening anything.
--
-- `karixo_rls_active_staff()` (0076) is additionally given the identity guard
-- its siblings already had. Its unguarded body ran `EXISTS (SELECT 1 FROM
-- users …)` on every candidate row even when no identity was bound, paying a
-- query per row to compare `u.id = NULL`. Returning false immediately is
-- semantically identical — no identity can be staff — and removes that waste
-- from every remaining identity-scoped `users` read.
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.karixo_rls_active_staff()
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $function$
DECLARE v_subject text;
BEGIN
  -- No bound identity can be staff, so answer before touching `users`.
  v_subject := public.karixo_rls_user_id();
  IF v_subject IS NULL THEN
    RETURN false;
  END IF;
  RETURN EXISTS (
    SELECT 1 FROM public.users u
     WHERE u.id = v_subject
       AND u.role::text IN ('moderator','support_agent','financial_manager','admin','super_admin')
       AND u.is_active AND u.deleted_at IS NULL AND u.suspended_at IS NULL
  );
END
$function$;--> statement-breakpoint
CREATE OR REPLACE VIEW public.karixo_marketplace_specialist_accounts
WITH (security_barrier=true) AS
  SELECT u.id AS user_id, u.first_name, u.last_name, u.avatar_url, u.is_active
    FROM public.users u
   WHERE u.role::text = 'specialist'
     AND u.is_active
     AND u.deleted_at IS NULL
     AND u.suspended_at IS NULL
     AND EXISTS (
       SELECT 1 FROM public.specialist_profiles sp
        WHERE sp.user_id = u.id
          AND sp.verification_status::text IN ('approved','verified')
          AND sp.is_available
          -- Mirror DEVELOPMENT_ONLY_SPECIALIST_PROFILE_IDS and
          -- isDevelopmentOnlySpecialistId() so seeded demo and future
          -- test-account profiles never become publicly readable.
          AND sp.id !~ '^spc_.*_dev$'
          AND sp.id NOT IN (
            'spc_001','spc_002','spc_003','spc_004','spc_005','spc_006','spc_007',
            'spc_008','spc_009','spc_010','spc_011','spc_012','spc_013','spc_014',
            'spc_015','spc_016','spc_verified_dev','spc_unverified_dev'
          )
     );--> statement-breakpoint
REVOKE ALL ON public.karixo_marketplace_specialist_accounts FROM PUBLIC, authenticated;--> statement-breakpoint
GRANT SELECT ON public.karixo_marketplace_specialist_accounts TO karixo_runtime;--> statement-breakpoint
DO $marketplace_specialist_backend$
BEGIN
  IF EXISTS(SELECT 1 FROM pg_catalog.pg_roles WHERE rolname='karixo_backend_api') THEN
    GRANT SELECT ON public.karixo_marketplace_specialist_accounts TO karixo_backend_api;
  END IF;
END
$marketplace_specialist_backend$;--> statement-breakpoint
-- The `users` SELECT policy is restored to its 0106 shape. It is restated here
-- rather than left implicit so this migration is self-contained and so the
-- boundary is auditable from one file: no public branch is added.
DROP POLICY IF EXISTS karixo_users_self_or_staff_select ON public.users;--> statement-breakpoint
CREATE POLICY karixo_users_self_or_staff_select ON public.users FOR SELECT TO karixo_runtime
  USING (id = public.karixo_rls_user_id()
     OR public.karixo_rls_active_staff()
     OR public.karixo_rls_user_chat_counterpart_visible(id)
     OR public.karixo_rls_user_marketplace_counterpart_visible(id));