-- Stage 1 of the users boundary: runtime application code has no legitimate
-- hard-delete path. Account closure anonymizes/deactivates the row and revokes
-- sessions; FK cascades are therefore not a runtime capability. Keep SELECT,
-- INSERT and UPDATE for compatibility until the reviewed read/write paths have
-- purpose-bound replacements and row/column policies.
--> statement-breakpoint
REVOKE DELETE ON TABLE public.users FROM PUBLIC,authenticated,karixo_runtime;--> statement-breakpoint
DO $users_runtime_delete_boundary$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname='karixo_backend_api') THEN
    REVOKE DELETE ON TABLE public.users FROM karixo_backend_api;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname='karixo_identity_job') THEN
    REVOKE DELETE ON TABLE public.users FROM karixo_identity_job;
  END IF;
END
$users_runtime_delete_boundary$;
