-- Extend the existing durable queue; no new queue or financial/provider jobs.
ALTER TABLE public.release_jobs DROP CONSTRAINT release_jobs_kind_check,
  ADD CONSTRAINT release_jobs_kind_check CHECK (kind IN (
    'release_probe','auto_release','otp_challenge_cleanup','slot_reservation_cleanup',
    'request_expiry','retention_cleanup','retention_cleanup_heavy'
  ));
--> statement-breakpoint
ALTER TABLE public.release_worker_heartbeat
  ADD COLUMN queue_overdue boolean NOT NULL DEFAULT false,
  ADD COLUMN queue_recent_failure boolean NOT NULL DEFAULT false;
