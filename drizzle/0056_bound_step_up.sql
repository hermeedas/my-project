-- Existing grants are deliberately not backfilled: a user ID does not prove a session.
ALTER TABLE public.auth_step_ups
  ADD COLUMN session_id text REFERENCES public.sessions(id) ON DELETE CASCADE,
  ADD COLUMN role_at_verification text,
  ADD COLUMN intent_hash varchar(64),
  ADD COLUMN consumed_at timestamptz,
  ADD CONSTRAINT auth_step_up_binding_check CHECK (
    (session_id IS NULL AND role_at_verification IS NULL AND intent_hash IS NULL AND consumed_at IS NULL)
    OR (session_id IS NOT NULL AND role_at_verification IS NOT NULL AND (intent_hash IS NOT NULL OR consumed_at IS NULL))
  );
--> statement-breakpoint
CREATE INDEX idx_auth_step_ups_session_scope ON public.auth_step_ups(session_id,intent_hash,expires_at);
--> statement-breakpoint
ALTER TABLE public.webauthn_challenges ADD COLUMN step_up_binding varchar(64);
--> statement-breakpoint
ALTER TABLE public.totp_secrets ADD COLUMN last_step_up_counter bigint;
