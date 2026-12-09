-- KARIXO Migration 0029: Realtime RLS policies (P1 Supabase Realtime)
-- Additive, NO FORCE ROW LEVEL SECURITY, no data migration, no new tables.
--
-- Purpose: Supabase Realtime (Postgres Changes) delivers WAL changes to the
-- browser only when RLS permits the row for the JWT's subject. These SELECT
-- policies make that delivery participant-scoped:
--   * messages      → only rows whose conversation the caller belongs to
--                     (customer_id = caller, or specialist profile = caller)
--   * notifications → only the caller's own rows
--
-- Security properties (must hold in every environment):
--   * No FORCE RLS → the app's pool role (owner/service role) BYPASSES RLS and
--     keeps its full read/write access; REST routes and all existing guards
--     are untouched. Policies apply only to the `authenticated` role (the one
--     Realtime uses for custom JWTs minted by /api/realtime/token).
--   * The subject is read from the JWT claims GUC that Supabase sets from the
--     verified custom JWT (current_setting('request.jwt.claims')) — equivalent
--     to auth.uid() but portable to any Postgres (local dev included).
--   * No write policy is created: realtime never mutates state; REST remains
--     the system of record.
--
-- Requires (ops, owner-side): add `messages` + `notifications` to the
-- `supabase_realtime` publication in the Supabase dashboard/SQL, and confirm
-- the app's DATABASE_URL role bypasses RLS (owner/service role).

--> statement-breakpoint
DO $$
BEGIN
	-- Supabase pre-creates the `authenticated` role; local/dev Postgres does
	-- not. Creating it (when missing) keeps the policy target valid on both
	-- so the migration applies cleanly everywhere. No privileges are granted.
	IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
		CREATE ROLE authenticated NOLOGIN;
	END IF;
END
$$;--> statement-breakpoint
ALTER TABLE "messages" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "notifications" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
DO $$
BEGIN
	IF NOT EXISTS (
		SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'messages' AND policyname = 'messages_select_participant'
	) THEN
		CREATE POLICY "messages_select_participant"
			ON "messages"
			FOR SELECT
			TO authenticated
			USING (
				"conversation_id" IN (
					SELECT c."id" FROM "conversations" c
					WHERE c."customer_id" = (current_setting('request.jwt.claims', true)::jsonb ->> 'sub')
					   OR c."specialist_id" IN (
							SELECT p."id" FROM "specialist_profiles" p
							WHERE p."user_id" = (current_setting('request.jwt.claims', true)::jsonb ->> 'sub')
					   )
				)
			);
	END IF;
END
$$;--> statement-breakpoint
DO $$
BEGIN
	IF NOT EXISTS (
		SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'notifications' AND policyname = 'notifications_select_owner'
	) THEN
		CREATE POLICY "notifications_select_owner"
			ON "notifications"
			FOR SELECT
			TO authenticated
			USING (
				"user_id" = (current_setting('request.jwt.claims', true)::jsonb ->> 'sub')
			);
	END IF;
END
$$;
