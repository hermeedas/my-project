-- OTP challenges and server sessions are the sole supported one-time-code
-- and session stores. Remove dormant plaintext/obsolete token slots from the
-- account row so they cannot be populated or exposed by generic user queries.
--> statement-breakpoint
ALTER TABLE public.users
  DROP COLUMN IF EXISTS otp_code,
  DROP COLUMN IF EXISTS otp_expires_at,
  DROP COLUMN IF EXISTS refresh_token;
