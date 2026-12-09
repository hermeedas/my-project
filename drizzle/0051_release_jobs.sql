-- Additive queue/outbox. Keep records for audit and idempotency; no DELETE grant
-- is needed by runtime. PostgreSQL row locks and the effect share one transaction.
CREATE TABLE public.release_jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind text NOT NULL CHECK (kind IN ('release_probe')),
  dedupe_key text NOT NULL UNIQUE CHECK (dedupe_key ~ '^[a-z0-9][a-z0-9:_-]{7,127}$'),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','succeeded','dead')),
  run_after timestamptz NOT NULL DEFAULT now(),
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 5),
  last_error_code varchar(32),
  created_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz
);
--> statement-breakpoint
CREATE INDEX release_jobs_run_idx ON public.release_jobs (run_after, id) WHERE status = 'pending';
--> statement-breakpoint
CREATE TABLE public.release_job_receipts (
  job_id uuid PRIMARY KEY REFERENCES public.release_jobs(id),
  recorded_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE public.release_worker_heartbeat (
  singleton boolean PRIMARY KEY CHECK (singleton),
  release_sha text NOT NULL CHECK (release_sha ~ '^[a-f0-9]{40}$'),
  seen_at timestamptz NOT NULL
);
