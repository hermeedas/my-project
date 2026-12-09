-- Untrusted bytes arrive under an isolated provider prefix. Only a successful
-- server scan + publication can register a downloadable stored_files row.
CREATE TABLE public.direct_upload_intents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_user_id text NOT NULL REFERENCES public.users(id),
  folder text NOT NULL CHECK (folder IN ('avatars','portfolios','requests')),
  object_key text NOT NULL UNIQUE,
  content_type text NOT NULL,
  byte_size integer NOT NULL CHECK (byte_size BETWEEN 12 AND 10485760),
  sha256 char(64) NOT NULL CHECK (sha256 ~ '^[a-f0-9]{64}$'),
  expires_at timestamptz NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','processing','published','rejected','unconfirmed')),
  stored_file_id uuid REFERENCES public.stored_files(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX idx_direct_upload_intents_owner ON public.direct_upload_intents (owner_user_id);
--> statement-breakpoint
CREATE INDEX idx_direct_upload_intents_stored_file ON public.direct_upload_intents (stored_file_id);
