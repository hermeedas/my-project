-- Application-role only. Existing conversations and messages are not modified.
CREATE TABLE IF NOT EXISTS public.chat_participant_state (
  conversation_id text NOT NULL REFERENCES public.conversations(id) ON DELETE CASCADE,
  user_id text NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  archived boolean NOT NULL DEFAULT false,
  hidden_through timestamptz,
  share_presence boolean NOT NULL DEFAULT false,
  PRIMARY KEY (conversation_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_chat_state_user ON public.chat_participant_state(user_id);
CREATE TABLE IF NOT EXISTS public.chat_hidden_messages (
  message_id uuid NOT NULL REFERENCES public.messages(id) ON DELETE CASCADE,
  user_id text NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  PRIMARY KEY (message_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_chat_hidden_user ON public.chat_hidden_messages(user_id);
CREATE TABLE IF NOT EXISTS public.chat_presence_leases (
  conversation_id text NOT NULL REFERENCES public.conversations(id) ON DELETE CASCADE,
  session_id text NOT NULL REFERENCES public.sessions(id) ON DELETE CASCADE,
  seen_at timestamptz NOT NULL,
  typing_at timestamptz,
  PRIMARY KEY (conversation_id, session_id)
);
CREATE INDEX IF NOT EXISTS idx_chat_presence_session ON public.chat_presence_leases(session_id);
ALTER TABLE public.chat_participant_state ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.chat_hidden_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.chat_presence_leases ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.chat_participant_state, public.chat_hidden_messages, public.chat_presence_leases FROM PUBLIC, authenticated;

-- These participant-private tables are accessed only from a verified chat
-- request. RLS owner checks are backed by the signed transaction identity.
CREATE OR REPLACE FUNCTION public.karixo_rls_chat_presence_can_read(p_conversation_id text, p_session_id text)
RETURNS boolean LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.chat_presence_leases AS lease
    JOIN public.sessions AS session ON session.id = lease.session_id
    JOIN public.chat_participant_state AS target_state
      ON target_state.conversation_id = lease.conversation_id AND target_state.user_id = session.user_id
    JOIN public.chat_participant_state AS actor_state
      ON actor_state.conversation_id = lease.conversation_id AND actor_state.user_id = public.karixo_rls_user_id()
    WHERE lease.conversation_id = p_conversation_id AND lease.session_id = p_session_id
      AND public.karixo_rls_chat_is_participant(lease.conversation_id)
      AND (session.user_id = public.karixo_rls_user_id() OR (target_state.share_presence AND actor_state.share_presence))
  )
$$;
CREATE OR REPLACE FUNCTION public.karixo_rls_chat_presence_enabled(p_conversation_id text, p_user_id text)
RETURNS boolean LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT public.karixo_rls_chat_is_participant(p_conversation_id)
    AND EXISTS (
      SELECT 1 FROM public.conversations AS conversation
      LEFT JOIN public.specialist_profiles AS specialist ON specialist.id = conversation.specialist_id
      JOIN public.chat_participant_state AS state ON state.conversation_id = conversation.id
        AND state.user_id = p_user_id AND state.share_presence
      WHERE conversation.id = p_conversation_id
        AND p_user_id IN (conversation.customer_id, specialist.user_id)
    )
$$;
CREATE OR REPLACE FUNCTION public.karixo_rls_chat_presence_can_write(p_conversation_id text, p_session_id text)
RETURNS boolean LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.sessions AS session
    JOIN public.chat_participant_state AS state ON state.conversation_id = p_conversation_id
      AND state.user_id = session.user_id AND state.share_presence
    WHERE session.id = p_session_id AND session.user_id = public.karixo_rls_user_id()
      AND public.karixo_rls_chat_is_participant(p_conversation_id)
  )
$$;
REVOKE ALL ON FUNCTION public.karixo_rls_chat_presence_can_read(text,text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.karixo_rls_chat_presence_enabled(text,text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.karixo_rls_chat_presence_can_write(text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.karixo_rls_chat_presence_can_read(text,text) TO karixo_runtime;
GRANT EXECUTE ON FUNCTION public.karixo_rls_chat_presence_enabled(text,text) TO karixo_runtime;
GRANT EXECUTE ON FUNCTION public.karixo_rls_chat_presence_can_write(text,text) TO karixo_runtime;
DROP POLICY IF EXISTS karixo_chat_state_owner_read ON public.chat_participant_state;
DROP POLICY IF EXISTS karixo_chat_state_owner_insert ON public.chat_participant_state;
DROP POLICY IF EXISTS karixo_chat_state_owner_update ON public.chat_participant_state;
DROP POLICY IF EXISTS karixo_chat_hidden_owner_read ON public.chat_hidden_messages;
DROP POLICY IF EXISTS karixo_chat_hidden_owner_insert ON public.chat_hidden_messages;
DROP POLICY IF EXISTS karixo_chat_presence_read ON public.chat_presence_leases;
DROP POLICY IF EXISTS karixo_chat_presence_insert ON public.chat_presence_leases;
DROP POLICY IF EXISTS karixo_chat_presence_update ON public.chat_presence_leases;
DROP POLICY IF EXISTS karixo_chat_presence_delete ON public.chat_presence_leases;
CREATE POLICY karixo_chat_state_owner_read ON public.chat_participant_state FOR SELECT TO karixo_runtime
  USING (user_id = public.karixo_rls_user_id() AND public.karixo_rls_chat_is_participant(conversation_id));
CREATE POLICY karixo_chat_state_owner_insert ON public.chat_participant_state FOR INSERT TO karixo_runtime
  WITH CHECK (user_id = public.karixo_rls_user_id() AND public.karixo_rls_chat_is_participant(conversation_id));
CREATE POLICY karixo_chat_state_owner_update ON public.chat_participant_state FOR UPDATE TO karixo_runtime
  USING (user_id = public.karixo_rls_user_id() AND public.karixo_rls_chat_is_participant(conversation_id))
  WITH CHECK (user_id = public.karixo_rls_user_id() AND public.karixo_rls_chat_is_participant(conversation_id));
CREATE POLICY karixo_chat_hidden_owner_read ON public.chat_hidden_messages FOR SELECT TO karixo_runtime
  USING (user_id = public.karixo_rls_user_id() AND EXISTS (SELECT 1 FROM public.messages m
    WHERE m.id = message_id AND public.karixo_rls_chat_is_participant(m.conversation_id)));
CREATE POLICY karixo_chat_hidden_owner_insert ON public.chat_hidden_messages FOR INSERT TO karixo_runtime
  WITH CHECK (user_id = public.karixo_rls_user_id() AND EXISTS (SELECT 1 FROM public.messages m
    WHERE m.id = message_id AND public.karixo_rls_chat_is_participant(m.conversation_id)));
CREATE POLICY karixo_chat_presence_read ON public.chat_presence_leases FOR SELECT TO karixo_runtime
  USING (public.karixo_rls_chat_presence_can_read(conversation_id, session_id));
CREATE POLICY karixo_chat_presence_insert ON public.chat_presence_leases FOR INSERT TO karixo_runtime
  WITH CHECK (public.karixo_rls_chat_presence_can_write(conversation_id, session_id));
CREATE POLICY karixo_chat_presence_update ON public.chat_presence_leases FOR UPDATE TO karixo_runtime
  USING (public.karixo_rls_chat_presence_can_write(conversation_id, session_id))
  WITH CHECK (public.karixo_rls_chat_presence_can_write(conversation_id, session_id));
CREATE POLICY karixo_chat_presence_delete ON public.chat_presence_leases FOR DELETE TO karixo_runtime
  USING (public.karixo_rls_chat_is_participant(conversation_id) AND EXISTS (SELECT 1 FROM public.sessions s
    WHERE s.id = session_id AND s.user_id = public.karixo_rls_user_id()));
-- The presence UI needs only active peer session metadata (not token hashes).
-- This row policy exposes a peer session only where the participant-pair
-- presence predicate confirms both sides opted in.
DROP POLICY IF EXISTS karixo_sessions_chat_presence_select ON public.sessions;
CREATE POLICY karixo_sessions_chat_presence_select ON public.sessions FOR SELECT TO karixo_runtime
  USING (EXISTS (SELECT 1 FROM public.chat_presence_leases lease
    WHERE lease.session_id=sessions.id
      AND public.karixo_rls_chat_presence_can_read(lease.conversation_id,lease.session_id)));
REVOKE ALL ON public.chat_participant_state, public.chat_hidden_messages, public.chat_presence_leases FROM karixo_runtime;
GRANT SELECT, INSERT, UPDATE ON public.chat_participant_state TO karixo_runtime;
GRANT SELECT, INSERT ON public.chat_hidden_messages TO karixo_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.chat_presence_leases TO karixo_runtime;
DO $chat_state_backend$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname='karixo_backend_api') THEN
    GRANT EXECUTE ON FUNCTION public.karixo_rls_chat_presence_can_read(text,text) TO karixo_backend_api;
    GRANT EXECUTE ON FUNCTION public.karixo_rls_chat_presence_enabled(text,text) TO karixo_backend_api;
    GRANT EXECUTE ON FUNCTION public.karixo_rls_chat_presence_can_write(text,text) TO karixo_backend_api;
    EXECUTE 'DROP POLICY IF EXISTS karixo_chat_state_owner_read_backend ON public.chat_participant_state';
    EXECUTE 'DROP POLICY IF EXISTS karixo_chat_state_owner_insert_backend ON public.chat_participant_state';
    EXECUTE 'DROP POLICY IF EXISTS karixo_chat_state_owner_update_backend ON public.chat_participant_state';
    EXECUTE 'DROP POLICY IF EXISTS karixo_chat_hidden_owner_read_backend ON public.chat_hidden_messages';
    EXECUTE 'DROP POLICY IF EXISTS karixo_chat_hidden_owner_insert_backend ON public.chat_hidden_messages';
    EXECUTE 'DROP POLICY IF EXISTS karixo_chat_presence_read_backend ON public.chat_presence_leases';
    EXECUTE 'DROP POLICY IF EXISTS karixo_chat_presence_insert_backend ON public.chat_presence_leases';
    EXECUTE 'DROP POLICY IF EXISTS karixo_chat_presence_update_backend ON public.chat_presence_leases';
    EXECUTE 'DROP POLICY IF EXISTS karixo_chat_presence_delete_backend ON public.chat_presence_leases';
    EXECUTE 'CREATE POLICY karixo_chat_state_owner_read_backend ON public.chat_participant_state FOR SELECT TO karixo_backend_api USING (user_id=public.karixo_rls_user_id() AND public.karixo_rls_chat_is_participant(conversation_id))';
    EXECUTE 'CREATE POLICY karixo_chat_state_owner_insert_backend ON public.chat_participant_state FOR INSERT TO karixo_backend_api WITH CHECK (user_id=public.karixo_rls_user_id() AND public.karixo_rls_chat_is_participant(conversation_id))';
    EXECUTE 'CREATE POLICY karixo_chat_state_owner_update_backend ON public.chat_participant_state FOR UPDATE TO karixo_backend_api USING (user_id=public.karixo_rls_user_id() AND public.karixo_rls_chat_is_participant(conversation_id)) WITH CHECK (user_id=public.karixo_rls_user_id() AND public.karixo_rls_chat_is_participant(conversation_id))';
    EXECUTE 'CREATE POLICY karixo_chat_hidden_owner_read_backend ON public.chat_hidden_messages FOR SELECT TO karixo_backend_api USING (user_id=public.karixo_rls_user_id() AND EXISTS (SELECT 1 FROM public.messages m WHERE m.id=message_id AND public.karixo_rls_chat_is_participant(m.conversation_id)))';
    EXECUTE 'CREATE POLICY karixo_chat_hidden_owner_insert_backend ON public.chat_hidden_messages FOR INSERT TO karixo_backend_api WITH CHECK (user_id=public.karixo_rls_user_id() AND EXISTS (SELECT 1 FROM public.messages m WHERE m.id=message_id AND public.karixo_rls_chat_is_participant(m.conversation_id)))';
    EXECUTE 'CREATE POLICY karixo_chat_presence_read_backend ON public.chat_presence_leases FOR SELECT TO karixo_backend_api USING (public.karixo_rls_chat_presence_can_read(conversation_id,session_id))';
    EXECUTE 'CREATE POLICY karixo_chat_presence_insert_backend ON public.chat_presence_leases FOR INSERT TO karixo_backend_api WITH CHECK (public.karixo_rls_chat_presence_can_write(conversation_id,session_id))';
    EXECUTE 'CREATE POLICY karixo_chat_presence_update_backend ON public.chat_presence_leases FOR UPDATE TO karixo_backend_api USING (public.karixo_rls_chat_presence_can_write(conversation_id,session_id)) WITH CHECK (public.karixo_rls_chat_presence_can_write(conversation_id,session_id))';
    EXECUTE 'CREATE POLICY karixo_chat_presence_delete_backend ON public.chat_presence_leases FOR DELETE TO karixo_backend_api USING (public.karixo_rls_chat_is_participant(conversation_id) AND EXISTS (SELECT 1 FROM public.sessions s WHERE s.id=session_id AND s.user_id=public.karixo_rls_user_id()))';
    EXECUTE 'DROP POLICY IF EXISTS karixo_sessions_chat_presence_select_backend ON public.sessions';
    EXECUTE 'CREATE POLICY karixo_sessions_chat_presence_select_backend ON public.sessions FOR SELECT TO karixo_backend_api USING (EXISTS (SELECT 1 FROM public.chat_presence_leases lease WHERE lease.session_id=sessions.id AND public.karixo_rls_chat_presence_can_read(lease.conversation_id,lease.session_id)))';
    GRANT SELECT, INSERT, UPDATE ON public.chat_participant_state TO karixo_backend_api;
    GRANT SELECT, INSERT ON public.chat_hidden_messages TO karixo_backend_api;
    GRANT SELECT, INSERT, UPDATE, DELETE ON public.chat_presence_leases TO karixo_backend_api;
  END IF;
END
$chat_state_backend$;
ALTER TABLE public.messages ADD COLUMN IF NOT EXISTS delivered_at timestamptz;
GRANT UPDATE (delivered_at) ON TABLE public.messages TO karixo_runtime;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname='karixo_backend_api') THEN
    GRANT UPDATE (delivered_at) ON TABLE public.messages TO karixo_backend_api;
  END IF;
END $$;
-- Apply the same personal filter to authenticated realtime/PostgREST reads.
CREATE OR REPLACE FUNCTION public.chat_message_visible_to_claim(message_id uuid, thread_id text, sent_at timestamptz)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT EXISTS (SELECT 1 FROM public.conversations c
    LEFT JOIN public.specialist_profiles p ON p.id = c.specialist_id
    LEFT JOIN public.users u ON u.id = p.user_id AND u.role = 'specialist'
    JOIN public.users actor ON actor.id = (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')
    WHERE c.id = $2 AND actor.id IN (c.customer_id, u.id)
      AND actor.is_active AND actor.suspended_at IS NULL AND actor.deleted_at IS NULL)
  AND NOT EXISTS (SELECT 1 FROM public.chat_hidden_messages h
    WHERE h.message_id = $1 AND h.user_id = (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub'))
  AND NOT EXISTS (SELECT 1 FROM public.chat_participant_state s
    WHERE s.conversation_id = $2 AND $3 <= s.hidden_through
      AND s.user_id = (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub'))
$$;
REVOKE ALL ON FUNCTION public.chat_message_visible_to_claim(uuid, text, timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.chat_message_visible_to_claim(uuid, text, timestamptz) TO authenticated;
DROP POLICY IF EXISTS messages_respect_personal_visibility ON public.messages;
CREATE POLICY messages_respect_personal_visibility ON public.messages AS RESTRICTIVE FOR SELECT TO authenticated
  USING (public.chat_message_visible_to_claim(id, conversation_id, created_at));
