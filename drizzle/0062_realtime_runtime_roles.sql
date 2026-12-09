-- Secure Realtime policies and a non-owner runtime database role.
--
-- Provision karixo_runtime, karixo_migrator and authenticated with
-- deploy/runflare/postgres-roles.sql BEFORE running this migration on a fresh
-- Runflare PostgreSQL target. The migrator owns the application schema; the
-- web process uses karixo_runtime and gets DML, but no DDL or role privileges.
--
-- SECURITY DEFINER is narrowly scoped to membership lookup: it reads the
-- private dependency tables as their owner while authenticated has no direct
-- privilege on those tables. The function derives the subject from verified
-- JWT claims; callers cannot supply another user's subject.

--> statement-breakpoint
DO $$
DECLARE
  auth_role record;
  runtime_role record;
BEGIN
  SELECT rolsuper, rolbypassrls, rolcanlogin, rolcreatedb, rolcreaterole INTO auth_role
    FROM pg_catalog.pg_roles WHERE rolname = 'authenticated';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'required NOLOGIN role authenticated must be provisioned by DBA';
  END IF;
  IF auth_role.rolsuper OR auth_role.rolbypassrls OR auth_role.rolcanlogin OR
     auth_role.rolcreatedb OR auth_role.rolcreaterole THEN
    RAISE EXCEPTION 'authenticated role must be NOLOGIN, NOSUPERUSER, NOBYPASSRLS, NOCREATEDB and NOCREATEROLE';
  END IF;

  SELECT rolsuper, rolbypassrls, rolcreatedb, rolcreaterole, rolcanlogin INTO runtime_role
    FROM pg_catalog.pg_roles WHERE rolname = 'karixo_runtime';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'required least-privilege role karixo_runtime must be provisioned by DBA';
  END IF;
  IF runtime_role.rolsuper OR runtime_role.rolbypassrls OR runtime_role.rolcreatedb OR
     runtime_role.rolcreaterole OR NOT runtime_role.rolcanlogin THEN
    RAISE EXCEPTION 'karixo_runtime must be LOGIN, NOSUPERUSER, NOBYPASSRLS, NOCREATEDB and NOCREATEROLE';
  END IF;
  IF EXISTS (
    SELECT 1 FROM pg_catalog.pg_auth_members m
    WHERE m.member = (SELECT oid FROM pg_catalog.pg_roles WHERE rolname='karixo_runtime')
       OR m.member = (SELECT oid FROM pg_catalog.pg_roles WHERE rolname='authenticated')
  ) THEN
    RAISE EXCEPTION 'karixo_runtime/authenticated must not inherit or SET ROLE through memberships';
  END IF;
  IF EXISTS (
    SELECT 1 FROM pg_catalog.pg_database d
    WHERE d.datname = current_database()
      AND d.datdba IN (
        SELECT oid FROM pg_catalog.pg_roles WHERE rolname IN ('karixo_runtime', 'authenticated')
      )
  ) OR EXISTS (
    SELECT 1 FROM pg_catalog.pg_namespace n
    WHERE n.nspname = 'public'
      AND n.nspowner IN (
        SELECT oid FROM pg_catalog.pg_roles WHERE rolname IN ('karixo_runtime', 'authenticated')
      )
  ) OR EXISTS (
    SELECT 1 FROM pg_catalog.pg_class c
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public'
      AND c.relowner IN (
        SELECT oid FROM pg_catalog.pg_roles WHERE rolname IN ('karixo_runtime', 'authenticated')
      )
  ) THEN
    RAISE EXCEPTION 'karixo_runtime/authenticated must not own database, schema or public relations';
  END IF;
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.realtime_message_visible(p_conversation_id text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $function$
  SELECT EXISTS (
    SELECT 1
      FROM public.conversations AS c
     WHERE c.id::text = p_conversation_id
       AND (
         c.customer_id = (pg_catalog.current_setting('request.jwt.claims', true)::jsonb ->> 'sub')
         OR EXISTS (
           SELECT 1
             FROM public.specialist_profiles AS p
            WHERE p.id = c.specialist_id
              AND p.user_id = (pg_catalog.current_setting('request.jwt.claims', true)::jsonb ->> 'sub')
         )
       )
  )
$function$;--> statement-breakpoint
REVOKE ALL PRIVILEGES ON FUNCTION public.realtime_message_visible(text) FROM PUBLIC;--> statement-breakpoint
REVOKE ALL PRIVILEGES ON FUNCTION public.realtime_message_visible(text) FROM authenticated;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.realtime_message_visible(text) TO authenticated;--> statement-breakpoint
REVOKE ALL PRIVILEGES ON TABLE public.conversations, public.specialist_profiles FROM PUBLIC, authenticated;--> statement-breakpoint
REVOKE ALL PRIVILEGES ON TABLE public.messages, public.notifications FROM PUBLIC, authenticated;--> statement-breakpoint
REVOKE CREATE ON SCHEMA public FROM PUBLIC, authenticated, karixo_runtime;--> statement-breakpoint
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL PRIVILEGES ON TABLE public.conversations, public.specialist_profiles, public.messages, public.notifications FROM anon;
  END IF;
END
$$;--> statement-breakpoint
GRANT USAGE ON SCHEMA public TO authenticated;--> statement-breakpoint
GRANT SELECT ON TABLE public.messages, public.notifications TO authenticated;--> statement-breakpoint
DROP POLICY IF EXISTS messages_select_participant ON public.messages;--> statement-breakpoint
CREATE POLICY messages_select_participant
  ON public.messages FOR SELECT TO authenticated
  USING (public.realtime_message_visible(conversation_id));--> statement-breakpoint
DROP POLICY IF EXISTS karixo_runtime_access ON public.messages;--> statement-breakpoint
CREATE POLICY karixo_runtime_access
  ON public.messages FOR ALL TO karixo_runtime USING (true) WITH CHECK (true);--> statement-breakpoint
DROP POLICY IF EXISTS karixo_runtime_access ON public.notifications;--> statement-breakpoint
CREATE POLICY karixo_runtime_access
  ON public.notifications FOR ALL TO karixo_runtime USING (true) WITH CHECK (true);--> statement-breakpoint
GRANT USAGE ON SCHEMA public TO karixo_runtime;--> statement-breakpoint
-- Explicit application relation allowlist derived from migrations through 0061.
-- Deliberately exclude _karixo_migrations and _karixo_managed_migration_state.
-- New tables receive no runtime access unless their migration adds a reviewed
-- grant; there are intentionally no broad ALTER DEFAULT PRIVILEGES grants.
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
  public.account_deletions,
  public.admin_activity_logs,
  public.appeals,
  public.audit_logs,
  public.auth_step_ups,
  public.availability_exceptions,
  public.availability_rules,
  public.booking_events,
  public.booking_risk_assessments,
  public.booking_settings,
  public.bookings,
  public.cancellation_policies,
  public.categories,
  public.chat_security_logs,
  public.cities,
  public.client_profiles,
  public.conversations,
  public.customer_booking_stats,
  public.direct_upload_intents,
  public.disputes,
  public.escrows,
  public.favorites,
  public.feature_flags,
  public.fee_policies,
  public.financial_adjustments,
  public.financial_audit_logs,
  public.identity_billing_control,
  public.identity_invoice_items,
  public.identity_invoices,
  public.identity_tariffs,
  public.ledger_entries,
  public.messages,
  public.notifications,
  public.offers,
  public.otp_challenges,
  public.payment_attempts,
  public.payment_methods,
  public.payment_milestones,
  public.payment_plans,
  public.payment_policies,
  public.payments,
  public.permissions,
  public.provinces,
  public.rate_limit_buckets,
  public.reconciliation_records,
  public.recovery_codes,
  public.refunds,
  public.release_job_receipts,
  public.release_jobs,
  public.release_worker_heartbeat,
  public.reports,
  public.reputation_events,
  public.requests,
  public.reviews,
  public.risk_events,
  public.role_permissions,
  public.roles,
  public.scheduled_runs,
  public.service_booking_configs,
  public.service_contracts,
  public.services,
  public.sessions,
  public.settlements,
  public.slot_reservations,
  public.specialist_bank_cards,
  public.specialist_booking_stats,
  public.specialist_portfolio,
  public.specialist_profiles,
  public.specialist_service_qualifications,
  public.specialist_services,
  public.specialist_trust_badges,
  public.staff_notifications,
  public.stored_files,
  public.system_settings,
  public.system_users,
  public.ticket_events,
  public.ticket_messages,
  public.tickets,
  public.totp_secrets,
  public.transactions,
  public.user_activity_logs,
  public.user_blocks,
  public.user_roles,
  public.user_webauthn_credentials,
  public.users,
  public.verification_documents,
  public.verification_events,
  public.wallets,
  public.webauthn_challenges TO karixo_runtime;--> statement-breakpoint
-- Ledger and financial audit records are append-only in production services.
-- Keep reads/inserts, but make accidental or compromised-runtime edits/deletes
-- fail at the database boundary as well as in the service layer.
REVOKE UPDATE, DELETE ON TABLE public.ledger_entries, public.financial_audit_logs FROM karixo_runtime;
