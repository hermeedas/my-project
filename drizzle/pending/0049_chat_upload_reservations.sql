-- Candidate: only pending/uncertain upload attempts, never a download catalog.
-- Keep evidence even if an account is removed; IDs and keys are never recycled.
CREATE TABLE IF NOT EXISTS public.chat_upload_reservations (
  object_key text PRIMARY KEY CHECK (object_key ~ '^chat/(minio/v1/)?[a-f0-9]{32}\.(jpg|png|webp|gif|pdf)$'),
  owner_user_id text NOT NULL,
  byte_size integer NOT NULL CHECK (byte_size BETWEEN 1 AND 10485760),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
--> statement-breakpoint
ALTER TABLE public.chat_upload_reservations ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON TABLE public.chat_upload_reservations FROM PUBLIC, authenticated;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_chat_upload_reservations_owner ON public.chat_upload_reservations(owner_user_id);
--> statement-breakpoint
DROP POLICY IF EXISTS chat_upload_reservation_owner_select ON public.chat_upload_reservations;
DROP POLICY IF EXISTS chat_upload_reservation_owner_insert ON public.chat_upload_reservations;
DROP POLICY IF EXISTS chat_upload_reservation_owner_delete ON public.chat_upload_reservations;
CREATE POLICY chat_upload_reservation_owner_select ON public.chat_upload_reservations FOR SELECT TO karixo_runtime
  USING (owner_user_id = public.karixo_rls_user_id());
--> statement-breakpoint
CREATE POLICY chat_upload_reservation_owner_insert ON public.chat_upload_reservations FOR INSERT TO karixo_runtime
  WITH CHECK (owner_user_id = public.karixo_rls_user_id());
--> statement-breakpoint
CREATE POLICY chat_upload_reservation_owner_delete ON public.chat_upload_reservations FOR DELETE TO karixo_runtime
  USING (owner_user_id = public.karixo_rls_user_id());
--> statement-breakpoint
REVOKE ALL ON TABLE public.chat_upload_reservations FROM karixo_runtime;
--> statement-breakpoint
GRANT SELECT, INSERT, DELETE ON TABLE public.chat_upload_reservations TO karixo_runtime;
--> statement-breakpoint
DO $chat_quota_backend$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname='karixo_backend_api') THEN
    EXECUTE 'DROP POLICY IF EXISTS chat_upload_reservation_owner_select_backend ON public.chat_upload_reservations';
    EXECUTE 'DROP POLICY IF EXISTS chat_upload_reservation_owner_insert_backend ON public.chat_upload_reservations';
    EXECUTE 'DROP POLICY IF EXISTS chat_upload_reservation_owner_delete_backend ON public.chat_upload_reservations';
    EXECUTE 'CREATE POLICY chat_upload_reservation_owner_select_backend ON public.chat_upload_reservations FOR SELECT TO karixo_backend_api USING (owner_user_id=public.karixo_rls_user_id())';
    EXECUTE 'CREATE POLICY chat_upload_reservation_owner_insert_backend ON public.chat_upload_reservations FOR INSERT TO karixo_backend_api WITH CHECK (owner_user_id=public.karixo_rls_user_id())';
    EXECUTE 'CREATE POLICY chat_upload_reservation_owner_delete_backend ON public.chat_upload_reservations FOR DELETE TO karixo_backend_api USING (owner_user_id=public.karixo_rls_user_id())';
    GRANT SELECT, INSERT, DELETE ON TABLE public.chat_upload_reservations TO karixo_backend_api;
  END IF;
END
$chat_quota_backend$;
