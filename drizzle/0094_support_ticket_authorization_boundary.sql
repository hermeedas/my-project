-- Support/ticket records need database-enforced ownership, staff permission,
-- append-only conversation/audit rows, and a separate participant boundary for
-- the arbitration case linked from a dispute ticket.
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.karixo_rls_ticket_request_visible(p_request_id text,p_user_id text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path=pg_catalog,public,pg_temp AS $function$
  SELECT EXISTS (
    SELECT 1 FROM public.requests r
    WHERE r.id=p_request_id AND (
      r.user_id=p_user_id
      OR EXISTS(SELECT 1 FROM public.specialist_profiles sp
        WHERE sp.id=r.selected_specialist_id AND sp.user_id=p_user_id)
      OR EXISTS(SELECT 1 FROM public.offers o JOIN public.specialist_profiles sp ON sp.id=o.specialist_id
        WHERE o.request_id=r.id AND sp.user_id=p_user_id)
    )
  )
$function$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.karixo_rls_ticket_request_visible(text,text) FROM PUBLIC,authenticated;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.karixo_rls_ticket_request_visible(text,text) TO karixo_runtime;--> statement-breakpoint
DO $ticket_request_helper_backend$
BEGIN
  IF EXISTS(SELECT 1 FROM pg_catalog.pg_roles WHERE rolname='karixo_backend_api') THEN
    GRANT EXECUTE ON FUNCTION public.karixo_rls_ticket_request_visible(text,text) TO karixo_backend_api;
  END IF;
END
$ticket_request_helper_backend$;--> statement-breakpoint

-- Preserve the existing private-file rules and add one narrow ticket-message
-- association. A private attachment becomes readable to the ticket owner (or
-- authorized support staff) only when it is linked from a visible message.
CREATE OR REPLACE FUNCTION public.karixo_rls_stored_file_visible(
  p_id uuid,p_owner_user_id text,p_bucket text,p_folder text,p_content_type text,p_visibility text
)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path=pg_catalog,public,pg_temp AS $function$
  SELECT CASE
    WHEN p_id IS NULL OR p_owner_user_id IS NULL THEN false
    WHEN p_visibility='public' THEN (
      (p_bucket='avatars' AND lower(p_folder) IN ('avatar','avatars','profile') AND p_content_type LIKE 'image/%')
      OR (p_bucket='portfolios' AND lower(p_folder) IN ('portfolio','portfolios') AND p_content_type LIKE 'image/%')
      OR (p_bucket='attachments' AND lower(p_folder) IN ('general','attachments','attachment','request','requests')
        AND p_content_type IN ('image/jpeg','image/png','image/webp','image/gif','application/pdf'))
    )
    WHEN p_visibility<>'private' THEN false
    WHEN p_owner_user_id=public.karixo_rls_user_id() THEN true
    WHEN p_bucket='attachments' AND EXISTS (
      SELECT 1 FROM public.ticket_messages tm JOIN public.tickets t ON t.id=tm.ticket_id
      WHERE tm.attachments @> jsonb_build_array('/api/files/'||p_id::text)
        AND ((t.user_id=public.karixo_rls_user_id() AND NOT tm.is_internal)
          OR public.karixo_rls_has_permission('support.tickets.manage'))
    ) THEN true
    WHEN lower(p_folder)='chat' THEN false
    WHEN p_bucket='attachments' AND EXISTS (
      SELECT 1 FROM public.specialist_profiles sp
      JOIN public.requests r ON r.user_id=p_owner_user_id
      LEFT JOIN public.offers o ON o.request_id=r.id AND o.specialist_id=sp.id
      WHERE sp.user_id=public.karixo_rls_user_id()
        AND r.attachments @> jsonb_build_array('/api/files/'||p_id::text)
        AND (r.status::text IN ('waiting_for_offers','offers_received')
          OR r.selected_specialist_id=sp.id OR o.id IS NOT NULL)
    ) THEN true
    WHEN p_bucket='documents' AND lower(p_folder) IN ('verification','documents','document','files')
      AND public.karixo_rls_has_permission('admin.specialists.verify')
      AND EXISTS (
        SELECT 1 FROM public.verification_documents d
        JOIN public.specialist_profiles sp ON sp.id=d.specialist_id
        WHERE d.file_url='/api/files/'||p_id::text AND sp.user_id=p_owner_user_id
      ) THEN true
    ELSE false
  END
$function$;--> statement-breakpoint

-- Fresh customer tickets are server-timestamped, routed from the canonical
-- category/team vocabulary, and cannot smuggle in staff lifecycle state.
CREATE OR REPLACE FUNCTION public.karixo_rls_ticket_write_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,public,pg_temp AS $function$
DECLARE actor text; actor_role text; effective_role text; staff_allowed boolean;
  auto_proof text; proof_parts text[]; proof_payload text; next_status text;
BEGIN
  effective_role:=nullif(current_setting('role',true),'none');
  IF effective_role IS NULL OR effective_role='' THEN effective_role:=session_user; END IF;
  IF effective_role NOT IN ('karixo_runtime','karixo_backend_api') THEN RETURN CASE WHEN TG_OP='DELETE' THEN OLD ELSE NEW END; END IF;

  actor:=public.karixo_rls_user_id();
  IF actor IS NULL THEN RAISE EXCEPTION 'verified ticket identity required' USING ERRCODE='42501'; END IF;
  SELECT u.role::text INTO actor_role FROM public.users u
    WHERE u.id=actor AND u.is_active AND u.deleted_at IS NULL AND u.suspended_at IS NULL;
  IF actor_role IS NULL THEN RAISE EXCEPTION 'active ticket actor required' USING ERRCODE='42501'; END IF;
  staff_allowed:=public.karixo_rls_has_permission('support.tickets.manage');

  IF TG_OP='INSERT' THEN
    IF NEW.user_id IS DISTINCT FROM actor OR NEW.status::text<>'open' OR NEW.assigned_to IS NOT NULL
      OR NEW.subject IS NULL OR length(btrim(NEW.subject)) NOT BETWEEN 4 AND 500
      OR NEW.description IS NULL OR length(btrim(NEW.description)) NOT BETWEEN 10 AND 5000
      OR NEW.category IS NULL OR NEW.category NOT IN ('technical','financial','dispute','verification','account','order','other')
      OR NEW.priority IS NULL OR NEW.priority NOT IN ('low','normal','high','urgent')
      OR NEW.team IS NULL OR NEW.team NOT IN ('support','finance','moderation','admin') THEN
      RAISE EXCEPTION 'invalid initial ticket state' USING ERRCODE='42501';
    END IF;
    IF NEW.priority='urgent' OR (NEW.category='other' AND NEW.priority='high') THEN
      RAISE EXCEPTION 'ticket priority exceeds customer category limit' USING ERRCODE='42501';
    END IF;
    IF NEW.team IS DISTINCT FROM (CASE NEW.category
      WHEN 'financial' THEN 'finance' WHEN 'dispute' THEN 'moderation' ELSE 'support' END) THEN
      RAISE EXCEPTION 'ticket team must follow its category' USING ERRCODE='42501';
    END IF;
    IF NEW.related_request_id IS NOT NULL AND NOT (
      public.karixo_rls_ticket_request_visible(NEW.related_request_id,actor)
      OR staff_allowed OR public.karixo_rls_has_permission('requests.view')) THEN
      RAISE EXCEPTION 'ticket request is outside caller scope' USING ERRCODE='42501';
    END IF;
    IF NEW.category='dispute' AND (NEW.related_request_id IS NULL OR actor_role NOT IN ('client','specialist')
      OR NOT public.karixo_rls_ticket_request_visible(NEW.related_request_id,actor)) THEN
      RAISE EXCEPTION 'disputes must be filed by a request participant' USING ERRCODE='42501';
    END IF;
    NEW.created_at:=clock_timestamp();
    NEW.updated_at:=NEW.created_at;
    NEW.assigned_at:=NULL;
    NEW.first_response_at:=NULL;
    NEW.resolved_at:=NULL;
    NEW.closed_at:=NULL;
    NEW.last_message_at:=NEW.created_at;
    NEW.last_customer_message_at:=NEW.created_at;
    NEW.last_staff_message_at:=NULL;
    NEW.sla_due_at:=NEW.created_at + CASE NEW.priority
      WHEN 'urgent' THEN interval '2 hours' WHEN 'high' THEN interval '8 hours'
      WHEN 'low' THEN interval '72 hours' ELSE interval '24 hours' END;
    RETURN NEW;
  END IF;

  IF TG_OP<>'UPDATE' THEN RETURN NEW; END IF;
  IF NEW.id IS DISTINCT FROM OLD.id OR NEW.user_id IS DISTINCT FROM OLD.user_id
    OR NEW.subject IS DISTINCT FROM OLD.subject OR NEW.description IS DISTINCT FROM OLD.description
    OR NEW.related_request_id IS DISTINCT FROM OLD.related_request_id OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'ticket identity and original content are immutable' USING ERRCODE='42501';
  END IF;

  -- The assignment router is a narrowly signed server operation; customer SQL
  -- cannot assign their own case or manufacture a system routing event.
  auto_proof:=current_setting('karixo.ticket_auto_assign',true);
  IF auto_proof IS NOT NULL AND auto_proof<>'' THEN
    proof_parts:=string_to_array(auto_proof,'|');
    IF cardinality(proof_parts)=6 AND proof_parts[1]='karixo-ticket-auto-assign'
      AND proof_parts[2]=OLD.id::text AND proof_parts[3]=coalesce(NEW.assigned_to,'')
      AND proof_parts[4]=txid_current()::text AND OLD.assigned_to IS NULL AND OLD.status::text='open'
      AND NEW.status::text='in_progress' AND NEW.assigned_at IS NOT NULL
      AND NEW.updated_at=NEW.assigned_at
      AND NEW.priority IS NOT DISTINCT FROM OLD.priority AND NEW.category IS NOT DISTINCT FROM OLD.category
      AND NEW.team IS NOT DISTINCT FROM OLD.team AND NEW.user_id IS NOT DISTINCT FROM OLD.user_id
      AND NEW.subject IS NOT DISTINCT FROM OLD.subject AND NEW.description IS NOT DISTINCT FROM OLD.description
      AND NEW.related_request_id IS NOT DISTINCT FROM OLD.related_request_id
      AND NEW.first_response_at IS NOT DISTINCT FROM OLD.first_response_at
      AND NEW.resolved_at IS NOT DISTINCT FROM OLD.resolved_at AND NEW.closed_at IS NOT DISTINCT FROM OLD.closed_at
      AND NEW.last_message_at IS NOT DISTINCT FROM OLD.last_message_at
      AND NEW.last_customer_message_at IS NOT DISTINCT FROM OLD.last_customer_message_at
      AND NEW.last_staff_message_at IS NOT DISTINCT FROM OLD.last_staff_message_at
      AND NEW.sla_due_at IS NOT DISTINCT FROM OLD.sla_due_at THEN
      proof_payload:=array_to_string(proof_parts[1:5],'|');
      IF public.karixo_rls_verify_signature(proof_payload,proof_parts[6])
        AND (OLD.user_id=actor OR staff_allowed) THEN RETURN NEW; END IF;
    END IF;
  END IF;

  IF staff_allowed THEN
    IF NEW.category NOT IN ('technical','financial','dispute','verification','account','order','other')
      OR NEW.priority NOT IN ('low','normal','high','urgent')
      OR NEW.team NOT IN ('support','finance','moderation','admin') THEN
      RAISE EXCEPTION 'invalid ticket classification' USING ERRCODE='23514';
    END IF;
    IF NEW.status IS DISTINCT FROM OLD.status THEN
      IF NOT (
        (OLD.status::text='open' AND NEW.status::text IN ('in_progress','waiting_user','resolved','closed')) OR
        (OLD.status::text='in_progress' AND NEW.status::text IN ('waiting_user','resolved','closed')) OR
        (OLD.status::text='waiting_user' AND NEW.status::text IN ('open','in_progress','resolved','closed')) OR
        (OLD.status::text='resolved' AND NEW.status::text IN ('closed','in_progress','open')) OR
        (OLD.status::text='closed' AND NEW.status::text IN ('open','in_progress'))
      ) THEN RAISE EXCEPTION 'invalid ticket status transition' USING ERRCODE='23514'; END IF;
      IF NOT EXISTS(SELECT 1 FROM public.ticket_events e WHERE e.ticket_id=OLD.id AND e.actor_id=actor
        AND e.visibility='public' AND e.type IN ('status','reply','claimed','assigned','released')
        AND e.from_value=OLD.status::text AND e.to_value=NEW.status::text) THEN
        RAISE EXCEPTION 'status transition requires its ticket event' USING ERRCODE='23514';
      END IF;
    END IF;
    IF NEW.assigned_to IS DISTINCT FROM OLD.assigned_to THEN
      IF NEW.assigned_to IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.users u
        WHERE u.id=NEW.assigned_to AND u.is_active AND u.deleted_at IS NULL AND u.suspended_at IS NULL
          AND u.role::text IN ('support_agent','admin','super_admin')) THEN
        RAISE EXCEPTION 'ticket assignee is not eligible' USING ERRCODE='23514';
      END IF;
      IF NOT EXISTS(SELECT 1 FROM public.ticket_events e WHERE e.ticket_id=OLD.id AND e.actor_id=actor
        AND e.visibility='staff' AND e.type IN ('assigned','claimed','released')
        AND e.from_value IS NOT DISTINCT FROM OLD.assigned_to
        AND e.to_value IS NOT DISTINCT FROM NEW.assigned_to) THEN
        RAISE EXCEPTION 'assignment change requires its staff event' USING ERRCODE='23514';
      END IF;
    END IF;
    IF NEW.priority IS DISTINCT FROM OLD.priority AND NOT EXISTS(SELECT 1 FROM public.ticket_events e
      WHERE e.ticket_id=OLD.id AND e.actor_id=actor AND e.type='priority' AND e.from_value=OLD.priority AND e.to_value=NEW.priority AND e.visibility='public') THEN
      RAISE EXCEPTION 'priority change requires its ticket event' USING ERRCODE='23514';
    END IF;
    IF NEW.category IS DISTINCT FROM OLD.category AND NOT EXISTS(SELECT 1 FROM public.ticket_events e
      WHERE e.ticket_id=OLD.id AND e.actor_id=actor AND e.type='category' AND e.from_value=OLD.category AND e.to_value=NEW.category AND e.visibility='public') THEN
      RAISE EXCEPTION 'category change requires its ticket event' USING ERRCODE='23514';
    END IF;
    IF NEW.team IS DISTINCT FROM OLD.team AND NOT EXISTS(SELECT 1 FROM public.ticket_events e
      WHERE e.ticket_id=OLD.id AND e.actor_id=actor AND e.type='team' AND e.from_value=OLD.team AND e.to_value=NEW.team AND e.visibility='staff') THEN
      RAISE EXCEPTION 'team change requires its staff event' USING ERRCODE='23514';
    END IF;
    IF NEW.last_message_at IS DISTINCT FROM OLD.last_message_at THEN
      IF NOT EXISTS(SELECT 1 FROM public.ticket_messages m WHERE m.ticket_id=OLD.id AND m.sender_id=actor
        AND m.created_at=NEW.last_message_at AND (m.is_internal OR m.sender_id<>OLD.user_id)) THEN
        RAISE EXCEPTION 'ticket activity timestamp requires an authored message' USING ERRCODE='23514';
      END IF;
    END IF;
    IF NEW.last_staff_message_at IS DISTINCT FROM OLD.last_staff_message_at
      AND NOT EXISTS(SELECT 1 FROM public.ticket_messages m WHERE m.ticket_id=OLD.id AND m.sender_id=actor
        AND NOT m.is_internal AND m.created_at=NEW.last_staff_message_at) THEN
      RAISE EXCEPTION 'staff reply timestamp requires a public message' USING ERRCODE='23514';
    END IF;
  ELSIF OLD.user_id=actor THEN
    IF NEW.assigned_to IS DISTINCT FROM OLD.assigned_to OR NEW.assigned_at IS DISTINCT FROM OLD.assigned_at
      OR NEW.priority IS DISTINCT FROM OLD.priority OR NEW.category IS DISTINCT FROM OLD.category
      OR NEW.team IS DISTINCT FROM OLD.team OR NEW.first_response_at IS DISTINCT FROM OLD.first_response_at
      OR NEW.last_staff_message_at IS DISTINCT FROM OLD.last_staff_message_at OR NEW.sla_due_at IS DISTINCT FROM OLD.sla_due_at
      OR NEW.last_message_at IS NULL OR NEW.last_message_at<=OLD.last_message_at
      OR NEW.last_customer_message_at IS DISTINCT FROM NEW.last_message_at OR NEW.updated_at IS DISTINCT FROM NEW.last_message_at
      OR (OLD.status::text IN ('waiting_user','resolved','closed') AND NEW.status::text<>'open')
      OR (OLD.status::text NOT IN ('waiting_user','resolved','closed') AND NEW.status IS DISTINCT FROM OLD.status)
      OR (OLD.status::text='resolved' AND NEW.resolved_at IS NOT NULL)
      OR (OLD.status::text='closed' AND NEW.closed_at IS NOT NULL)
      OR (OLD.status::text NOT IN ('resolved','closed') AND NEW.resolved_at IS DISTINCT FROM OLD.resolved_at)
      OR (OLD.status::text NOT IN ('resolved','closed') AND NEW.closed_at IS DISTINCT FROM OLD.closed_at)
      OR NOT EXISTS(SELECT 1 FROM public.ticket_messages m WHERE m.ticket_id=OLD.id AND m.sender_id=actor
        AND NOT m.is_internal AND m.created_at=NEW.last_message_at)
      OR NOT EXISTS(SELECT 1 FROM public.ticket_events e WHERE e.ticket_id=OLD.id AND e.actor_id=actor
        AND e.type='reply' AND e.visibility='public' AND e.from_value=OLD.status::text) THEN
      RAISE EXCEPTION 'customer ticket updates require an authenticated public reply' USING ERRCODE='42501';
    END IF;
  ELSE
    RAISE EXCEPTION 'ticket owner or authorized staff required' USING ERRCODE='42501';
  END IF;
  RETURN NEW;
END
$function$;--> statement-breakpoint
DROP TRIGGER IF EXISTS karixo_ticket_write_guard ON public.tickets;--> statement-breakpoint
CREATE TRIGGER karixo_ticket_write_guard BEFORE INSERT OR UPDATE ON public.tickets
FOR EACH ROW EXECUTE FUNCTION public.karixo_rls_ticket_write_guard();--> statement-breakpoint
REVOKE ALL ON FUNCTION public.karixo_rls_ticket_write_guard() FROM PUBLIC,authenticated,karixo_runtime;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.karixo_rls_ticket_message_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,public,pg_temp AS $function$
DECLARE actor text; actual_role text; effective_role text; attachment text; file_id uuid;
  t public.tickets%ROWTYPE;
BEGIN
  effective_role:=nullif(current_setting('role',true),'none');
  IF effective_role IS NULL OR effective_role='' THEN effective_role:=session_user; END IF;
  IF effective_role NOT IN ('karixo_runtime','karixo_backend_api') THEN RETURN CASE WHEN TG_OP='DELETE' THEN OLD ELSE NEW END; END IF;
  IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'ticket messages are append-only' USING ERRCODE='42501'; END IF;
  actor:=public.karixo_rls_user_id();
  IF actor IS NULL OR NEW.sender_id IS DISTINCT FROM actor THEN RAISE EXCEPTION 'message sender must be verified identity' USING ERRCODE='42501'; END IF;
  SELECT u.role::text INTO actual_role FROM public.users u WHERE u.id=actor AND u.is_active AND u.deleted_at IS NULL AND u.suspended_at IS NULL;
  IF actual_role IS NULL OR NEW.author_role IS DISTINCT FROM actual_role THEN RAISE EXCEPTION 'message author role is not authoritative' USING ERRCODE='42501'; END IF;
  SELECT * INTO t FROM public.tickets WHERE id=NEW.ticket_id;
  IF NOT FOUND OR (t.user_id<>actor AND NOT public.karixo_rls_has_permission('support.tickets.manage')) THEN
    RAISE EXCEPTION 'message ticket is outside caller scope' USING ERRCODE='42501';
  END IF;
  IF t.user_id=actor AND NOT public.karixo_rls_has_permission('support.tickets.manage') AND t.status::text='closed' THEN
    RAISE EXCEPTION 'closed tickets cannot receive customer replies' USING ERRCODE='23514';
  END IF;
  IF NEW.is_internal AND NOT public.karixo_rls_has_permission('support.tickets.manage') THEN
    RAISE EXCEPTION 'internal notes require support.tickets.manage' USING ERRCODE='42501';
  END IF;
  IF NEW.content IS NULL OR length(btrim(NEW.content)) NOT BETWEEN 2 AND 5000 THEN
    RAISE EXCEPTION 'ticket message content is outside the supported bounds' USING ERRCODE='23514';
  END IF;
  IF jsonb_typeof(NEW.attachments) IS DISTINCT FROM 'array' OR jsonb_array_length(NEW.attachments)>10 THEN
    RAISE EXCEPTION 'ticket attachment list is invalid' USING ERRCODE='23514';
  END IF;
  FOR attachment IN SELECT jsonb_array_elements_text(NEW.attachments) LOOP
    IF attachment !~ '^/api/files/[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-5][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}$' THEN
      RAISE EXCEPTION 'ticket attachments must use private stored-file IDs' USING ERRCODE='23514';
    END IF;
    file_id:=substring(attachment from '/api/files/([0-9a-fA-F-]{36})$')::uuid;
    IF NOT EXISTS(SELECT 1 FROM public.stored_files f WHERE f.id=file_id AND f.owner_user_id=actor
      AND f.bucket='attachments' AND f.visibility='private' AND lower(f.folder) IN ('general','attachments','attachment','request','requests')) THEN
      RAISE EXCEPTION 'ticket attachment must be a private file owned by its sender' USING ERRCODE='42501';
    END IF;
  END LOOP;
  IF NEW.created_at IS NULL OR NEW.created_at<clock_timestamp()-interval '1 minute'
    OR NEW.created_at>clock_timestamp()+interval '1 minute' THEN
    RAISE EXCEPTION 'ticket message timestamp is outside the server clock window' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END
$function$;--> statement-breakpoint
DROP TRIGGER IF EXISTS karixo_ticket_message_guard ON public.ticket_messages;--> statement-breakpoint
CREATE TRIGGER karixo_ticket_message_guard BEFORE INSERT OR UPDATE OR DELETE ON public.ticket_messages
FOR EACH ROW EXECUTE FUNCTION public.karixo_rls_ticket_message_guard();--> statement-breakpoint
REVOKE ALL ON FUNCTION public.karixo_rls_ticket_message_guard() FROM PUBLIC,authenticated,karixo_runtime;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.karixo_rls_ticket_message_commit_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,public,pg_temp AS $function$
DECLARE effective_role text;
BEGIN
  effective_role:=nullif(current_setting('role',true),'none');
  IF effective_role IS NULL OR effective_role='' THEN effective_role:=session_user; END IF;
  IF effective_role NOT IN ('karixo_runtime','karixo_backend_api') THEN RETURN NEW; END IF;
  IF NOT EXISTS(SELECT 1 FROM public.tickets t WHERE t.id=NEW.ticket_id AND t.last_message_at=NEW.created_at
      AND t.updated_at=NEW.created_at)
    OR NOT EXISTS(SELECT 1 FROM public.ticket_events e WHERE e.ticket_id=NEW.ticket_id
      AND e.actor_id=NEW.sender_id AND e.actor_role=NEW.author_role
      AND e.created_at=NEW.created_at
      AND e.type=CASE WHEN NEW.is_internal THEN 'internal_note' ELSE 'reply' END
      AND e.visibility=CASE WHEN NEW.is_internal THEN 'staff' ELSE 'public' END
      AND (NOT NEW.is_internal OR e.note=NEW.content)) THEN
    RAISE EXCEPTION 'ticket message, activity timestamps, and event must commit together' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END
$function$;--> statement-breakpoint
DROP TRIGGER IF EXISTS karixo_ticket_message_commit_guard ON public.ticket_messages;--> statement-breakpoint
CREATE CONSTRAINT TRIGGER karixo_ticket_message_commit_guard AFTER INSERT ON public.ticket_messages
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.karixo_rls_ticket_message_commit_guard();--> statement-breakpoint
REVOKE ALL ON FUNCTION public.karixo_rls_ticket_message_commit_guard() FROM PUBLIC,authenticated,karixo_runtime;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.karixo_rls_ticket_event_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,public,pg_temp AS $function$
DECLARE actor text; actual_role text; effective_role text; t public.tickets%ROWTYPE;
BEGIN
  effective_role:=nullif(current_setting('role',true),'none');
  IF effective_role IS NULL OR effective_role='' THEN effective_role:=session_user; END IF;
  IF effective_role NOT IN ('karixo_runtime','karixo_backend_api') THEN RETURN CASE WHEN TG_OP='DELETE' THEN OLD ELSE NEW END; END IF;
  IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'ticket events are append-only' USING ERRCODE='42501'; END IF;
  actor:=public.karixo_rls_user_id();
  IF actor IS NULL THEN RAISE EXCEPTION 'verified ticket event identity required' USING ERRCODE='42501'; END IF;
  SELECT * INTO t FROM public.tickets WHERE id=NEW.ticket_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'ticket event target missing' USING ERRCODE='23503'; END IF;
  IF NEW.actor_id IS NULL THEN
    IF t.user_id<>actor OR NEW.actor_role IS NOT NULL OR NEW.visibility<>'staff'
      OR NEW.type NOT IN ('assigned','released') OR NEW.note IS DISTINCT FROM 'ارجاع خودکار بر اساس بار کاری کارشناسان'
      OR (NEW.type='assigned' AND (t.assigned_to IS NULL OR NEW.to_value IS DISTINCT FROM t.assigned_to))
      OR (NEW.type='released' AND (t.assigned_to IS NOT NULL OR NEW.to_value IS NOT NULL))
      OR t.assigned_at IS NULL OR t.assigned_at<clock_timestamp()-interval '1 minute' THEN
      RAISE EXCEPTION 'invalid system ticket routing event' USING ERRCODE='42501';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.actor_id IS DISTINCT FROM actor THEN RAISE EXCEPTION 'ticket event actor must be verified identity' USING ERRCODE='42501'; END IF;
  SELECT u.role::text INTO actual_role FROM public.users u WHERE u.id=actor AND u.is_active AND u.deleted_at IS NULL AND u.suspended_at IS NULL;
  IF actual_role IS NULL OR NEW.actor_role IS DISTINCT FROM actual_role THEN RAISE EXCEPTION 'ticket event role is not authoritative' USING ERRCODE='42501'; END IF;
  IF public.karixo_rls_has_permission('support.tickets.manage') THEN
    IF NEW.type NOT IN ('created','assigned','claimed','released','status','priority','category','team','reply','internal_note','sla_breached','reopened')
      OR (NEW.type IN ('assigned','claimed','released','team','internal_note','sla_breached') AND NEW.visibility<>'staff')
      OR (NEW.type IN ('status','priority','category','reply','reopened','created') AND NEW.visibility<>'public') THEN
      RAISE EXCEPTION 'invalid staff ticket event visibility' USING ERRCODE='23514';
    END IF;
    IF NEW.type='internal_note' AND NOT EXISTS(SELECT 1 FROM public.ticket_messages m WHERE m.ticket_id=NEW.ticket_id
      AND m.sender_id=actor AND m.is_internal AND m.content=NEW.note AND m.created_at=NEW.created_at) THEN
      RAISE EXCEPTION 'internal note event must reference its message' USING ERRCODE='23514';
    END IF;
  ELSIF t.user_id=actor THEN
    IF NEW.type NOT IN ('created','reply','reopened') OR NEW.visibility<>'public'
      OR (NEW.type<>'created' AND NEW.note IS NOT NULL)
      OR (NEW.type='created' AND NEW.from_value IS NOT NULL AND NEW.from_value<>'')
      OR (NEW.type='reply' AND NOT EXISTS(SELECT 1 FROM public.ticket_messages m WHERE m.ticket_id=NEW.ticket_id
        AND m.sender_id=actor AND NOT m.is_internal AND m.created_at=NEW.created_at))
      OR (NEW.type='reopened' AND (NEW.from_value NOT IN ('waiting_user','resolved','closed') OR NEW.to_value<>'open'))
      OR (NEW.type='created' AND NEW.note IS NOT NULL AND NOT (t.category='dispute'
        AND NEW.note='پرونده داوری مرتبط نیز ایجاد شد')) THEN
      RAISE EXCEPTION 'customer ticket event is outside its public contract' USING ERRCODE='42501';
    END IF;
  ELSE
    RAISE EXCEPTION 'ticket owner or authorized staff required' USING ERRCODE='42501';
  END IF;
  RETURN NEW;
END
$function$;--> statement-breakpoint
DROP TRIGGER IF EXISTS karixo_ticket_event_guard ON public.ticket_events;--> statement-breakpoint
CREATE TRIGGER karixo_ticket_event_guard BEFORE INSERT OR UPDATE OR DELETE ON public.ticket_events
FOR EACH ROW EXECUTE FUNCTION public.karixo_rls_ticket_event_guard();--> statement-breakpoint
REVOKE ALL ON FUNCTION public.karixo_rls_ticket_event_guard() FROM PUBLIC,authenticated,karixo_runtime;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.karixo_rls_ticket_creation_commit_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,public,pg_temp AS $function$
DECLARE effective_role text; v_actor_role text;
BEGIN
  effective_role:=nullif(current_setting('role',true),'none');
  IF effective_role IS NULL OR effective_role='' THEN effective_role:=session_user; END IF;
  IF effective_role NOT IN ('karixo_runtime','karixo_backend_api') THEN RETURN NEW; END IF;
  SELECT u.role::text INTO v_actor_role FROM public.users u WHERE u.id=NEW.user_id;
  IF v_actor_role IS NULL OR NOT EXISTS(SELECT 1 FROM public.ticket_events e
    WHERE e.ticket_id=NEW.id AND e.actor_id=NEW.user_id AND e.actor_role=v_actor_role
      AND e.type='created' AND e.from_value IS NULL AND e.to_value=NEW.category
      AND e.visibility='public'
      AND (e.note IS NULL OR (NEW.category='dispute' AND e.note='پرونده داوری مرتبط نیز ایجاد شد'))) THEN
    RAISE EXCEPTION 'ticket creation and public creation event must commit together' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END
$function$;--> statement-breakpoint
CREATE CONSTRAINT TRIGGER karixo_ticket_creation_commit_guard AFTER INSERT ON public.tickets
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.karixo_rls_ticket_creation_commit_guard();--> statement-breakpoint
REVOKE ALL ON FUNCTION public.karixo_rls_ticket_creation_commit_guard() FROM PUBLIC,authenticated,karixo_runtime;--> statement-breakpoint

-- Replace broad row predicates with identity-verified, permission-aware
-- policies. App and backend roles cannot rewrite/delete message/event history.
DROP POLICY IF EXISTS karixo_ticket_messages_runtime_select ON public.ticket_messages;--> statement-breakpoint
DROP POLICY IF EXISTS karixo_ticket_messages_runtime_insert ON public.ticket_messages;--> statement-breakpoint
CREATE POLICY karixo_ticket_messages_runtime_select ON public.ticket_messages FOR SELECT TO karixo_runtime
  USING (public.karixo_rls_ticket_visible(ticket_id) AND (NOT is_internal OR public.karixo_rls_has_permission('support.tickets.manage')));--> statement-breakpoint
CREATE POLICY karixo_ticket_messages_runtime_insert ON public.ticket_messages FOR INSERT TO karixo_runtime
  WITH CHECK (sender_id=public.karixo_rls_user_id() AND public.karixo_rls_ticket_visible(ticket_id)
    AND (NOT is_internal OR public.karixo_rls_has_permission('support.tickets.manage')));--> statement-breakpoint
DROP POLICY IF EXISTS karixo_ticket_events_runtime_select ON public.ticket_events;--> statement-breakpoint
DROP POLICY IF EXISTS karixo_ticket_events_runtime_insert ON public.ticket_events;--> statement-breakpoint
CREATE POLICY karixo_ticket_events_runtime_select ON public.ticket_events FOR SELECT TO karixo_runtime
  USING (public.karixo_rls_ticket_visible(ticket_id) AND (visibility='public' OR public.karixo_rls_has_permission('support.tickets.manage')));--> statement-breakpoint
CREATE POLICY karixo_ticket_events_runtime_insert ON public.ticket_events FOR INSERT TO karixo_runtime
  WITH CHECK (public.karixo_rls_ticket_visible(ticket_id) AND (actor_id=public.karixo_rls_user_id()
    OR (actor_id IS NULL AND visibility='staff' AND type IN ('assigned','released'))));--> statement-breakpoint
DO $ticket_backend_policies$
BEGIN
  IF EXISTS(SELECT 1 FROM pg_catalog.pg_roles WHERE rolname='karixo_backend_api') THEN
    DROP POLICY IF EXISTS karixo_ticket_messages_backend_select ON public.ticket_messages;
    DROP POLICY IF EXISTS karixo_ticket_messages_backend_insert ON public.ticket_messages;
    DROP POLICY IF EXISTS karixo_ticket_events_backend_select ON public.ticket_events;
    DROP POLICY IF EXISTS karixo_ticket_events_backend_insert ON public.ticket_events;
    EXECUTE 'CREATE POLICY karixo_ticket_messages_backend_select ON public.ticket_messages FOR SELECT TO karixo_backend_api USING (public.karixo_rls_ticket_visible(ticket_id) AND (NOT is_internal OR public.karixo_rls_has_permission(''support.tickets.manage'')))';
    EXECUTE 'CREATE POLICY karixo_ticket_messages_backend_insert ON public.ticket_messages FOR INSERT TO karixo_backend_api WITH CHECK (sender_id=public.karixo_rls_user_id() AND public.karixo_rls_ticket_visible(ticket_id) AND (NOT is_internal OR public.karixo_rls_has_permission(''support.tickets.manage'')))';
    EXECUTE 'CREATE POLICY karixo_ticket_events_backend_select ON public.ticket_events FOR SELECT TO karixo_backend_api USING (public.karixo_rls_ticket_visible(ticket_id) AND (visibility=''public'' OR public.karixo_rls_has_permission(''support.tickets.manage'')))';
    EXECUTE 'CREATE POLICY karixo_ticket_events_backend_insert ON public.ticket_events FOR INSERT TO karixo_backend_api WITH CHECK (public.karixo_rls_ticket_visible(ticket_id) AND (actor_id=public.karixo_rls_user_id() OR (actor_id IS NULL AND visibility=''staff'' AND type IN (''assigned'',''released''))))';
  END IF;
END
$ticket_backend_policies$;--> statement-breakpoint

-- Disputes contain evidence, decisions, monetary context, and trust impacts;
-- only participants and the arbitration permission may inspect the row. The
-- maintenance worker receives only the request/status projection it needs to
-- keep an open dispute from being expired.
ALTER TABLE public.disputes ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY IF EXISTS karixo_disputes_runtime_select ON public.disputes;--> statement-breakpoint
DROP POLICY IF EXISTS karixo_disputes_runtime_insert ON public.disputes;--> statement-breakpoint
DROP POLICY IF EXISTS karixo_disputes_runtime_update ON public.disputes;--> statement-breakpoint
CREATE POLICY karixo_disputes_runtime_select ON public.disputes FOR SELECT TO karixo_runtime
  USING (filed_by_id=public.karixo_rls_user_id()
    OR public.karixo_rls_ticket_request_visible(request_id,public.karixo_rls_user_id())
    OR public.karixo_rls_has_permission('disputes.manage'));--> statement-breakpoint
CREATE POLICY karixo_disputes_runtime_insert ON public.disputes FOR INSERT TO karixo_runtime
  WITH CHECK (filed_by_id=public.karixo_rls_user_id()
    AND filed_by_role IN ('client','specialist')
    AND filed_by_role=(SELECT u.role::text FROM public.users u WHERE u.id=public.karixo_rls_user_id()
      AND u.is_active AND u.deleted_at IS NULL AND u.suspended_at IS NULL)
    AND public.karixo_rls_ticket_request_visible(request_id,public.karixo_rls_user_id())
    AND status::text='opened' AND decision IS NULL AND decided_by IS NULL AND decided_at IS NULL
    AND resolution IS NULL AND fault_type IS NULL AND trust_impact_customer=0 AND trust_impact_specialist=0
    AND evidence IS NOT NULL AND jsonb_typeof(evidence)='array'
    AND (transaction_id IS NULL OR EXISTS(SELECT 1 FROM public.transactions tr
      WHERE tr.id=transaction_id AND tr.request_id=request_id AND tr.type::text='payment' AND tr.status::text='paid')));--> statement-breakpoint
CREATE POLICY karixo_disputes_runtime_update ON public.disputes FOR UPDATE TO karixo_runtime
  USING (public.karixo_rls_has_permission('disputes.manage')) WITH CHECK (public.karixo_rls_has_permission('disputes.manage'));--> statement-breakpoint
REVOKE ALL ON public.disputes FROM PUBLIC,authenticated,karixo_runtime;--> statement-breakpoint
GRANT SELECT ON public.disputes TO karixo_runtime;--> statement-breakpoint
GRANT INSERT (id,request_id,transaction_id,filed_by_id,filed_by_role,reason,description,evidence,status,created_at,updated_at)
  ON public.disputes TO karixo_runtime;--> statement-breakpoint
GRANT UPDATE (status,decision,decided_by,decided_at,resolution,updated_at) ON public.disputes TO karixo_runtime;--> statement-breakpoint
DO $disputes_backend$
BEGIN
  IF EXISTS(SELECT 1 FROM pg_catalog.pg_roles WHERE rolname='karixo_backend_api') THEN
    DROP POLICY IF EXISTS karixo_disputes_backend_select ON public.disputes;
    DROP POLICY IF EXISTS karixo_disputes_backend_insert ON public.disputes;
    DROP POLICY IF EXISTS karixo_disputes_backend_update ON public.disputes;
    REVOKE ALL ON public.disputes FROM karixo_backend_api;
    GRANT EXECUTE ON FUNCTION public.karixo_rls_ticket_request_visible(text,text) TO karixo_backend_api;
    GRANT SELECT ON public.disputes TO karixo_backend_api;
    GRANT INSERT (id,request_id,transaction_id,filed_by_id,filed_by_role,reason,description,evidence,status,created_at,updated_at)
      ON public.disputes TO karixo_backend_api;
    GRANT UPDATE (status,decision,decided_by,decided_at,resolution,updated_at) ON public.disputes TO karixo_backend_api;
    EXECUTE 'CREATE POLICY karixo_disputes_backend_select ON public.disputes FOR SELECT TO karixo_backend_api USING (filed_by_id=public.karixo_rls_user_id() OR public.karixo_rls_ticket_request_visible(request_id,public.karixo_rls_user_id()) OR public.karixo_rls_has_permission(''disputes.manage''))';
    EXECUTE 'CREATE POLICY karixo_disputes_backend_insert ON public.disputes FOR INSERT TO karixo_backend_api WITH CHECK (filed_by_id=public.karixo_rls_user_id() AND filed_by_role IN (''client'',''specialist'') AND filed_by_role=(SELECT u.role::text FROM public.users u WHERE u.id=public.karixo_rls_user_id() AND u.is_active AND u.deleted_at IS NULL AND u.suspended_at IS NULL) AND public.karixo_rls_ticket_request_visible(request_id,public.karixo_rls_user_id()) AND status::text=''opened'' AND decision IS NULL AND decided_by IS NULL AND decided_at IS NULL AND resolution IS NULL AND fault_type IS NULL AND trust_impact_customer=0 AND trust_impact_specialist=0 AND evidence IS NOT NULL AND jsonb_typeof(evidence)=''array'' AND (transaction_id IS NULL OR EXISTS(SELECT 1 FROM public.transactions tr WHERE tr.id=transaction_id AND tr.request_id=request_id AND tr.type::text=''payment'' AND tr.status::text=''paid'')))';
    EXECUTE 'CREATE POLICY karixo_disputes_backend_update ON public.disputes FOR UPDATE TO karixo_backend_api USING (public.karixo_rls_has_permission(''disputes.manage'')) WITH CHECK (public.karixo_rls_has_permission(''disputes.manage''))';
  END IF;
END
$disputes_backend$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.karixo_rls_dispute_ticket_commit_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,public,pg_temp AS $function$
DECLARE effective_role text;
BEGIN
  effective_role:=nullif(current_setting('role',true),'none');
  IF effective_role IS NULL OR effective_role='' THEN effective_role:=session_user; END IF;
  IF effective_role NOT IN ('karixo_runtime','karixo_backend_api') THEN RETURN NEW; END IF;
  IF NOT EXISTS(SELECT 1 FROM public.tickets t
    WHERE t.user_id=NEW.filed_by_id AND t.category='dispute' AND t.related_request_id=NEW.request_id) THEN
    RAISE EXCEPTION 'arbitration case must be paired with its participant ticket' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END
$function$;--> statement-breakpoint
CREATE CONSTRAINT TRIGGER karixo_dispute_ticket_commit_guard AFTER INSERT ON public.disputes
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.karixo_rls_dispute_ticket_commit_guard();--> statement-breakpoint
REVOKE ALL ON FUNCTION public.karixo_rls_dispute_ticket_commit_guard() FROM PUBLIC,authenticated,karixo_runtime;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.karixo_rls_support_open_dispute_count()
RETURNS integer LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path=pg_catalog,public,pg_temp AS $function$
DECLARE result integer;
BEGIN
  IF NOT (public.karixo_rls_has_permission('support.tickets.manage') OR public.karixo_rls_has_permission('disputes.manage')) THEN
    RAISE EXCEPTION 'support or arbitration permission required' USING ERRCODE='42501';
  END IF;
  SELECT count(*)::integer INTO result FROM public.disputes WHERE status::text<>'closed';
  RETURN result;
END
$function$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.karixo_rls_support_open_dispute_count() FROM PUBLIC,authenticated;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.karixo_rls_support_open_dispute_count() TO karixo_runtime;--> statement-breakpoint
DO $dispute_count_backend$
BEGIN
  IF EXISTS(SELECT 1 FROM pg_catalog.pg_roles WHERE rolname='karixo_backend_api') THEN
    GRANT EXECUTE ON FUNCTION public.karixo_rls_support_open_dispute_count() TO karixo_backend_api;
  END IF;
END
$dispute_count_backend$;--> statement-breakpoint

-- Runtime RLS hides other users' tickets from the public caller, so an
-- application-side workload aggregate would silently report zero load for
-- every agent. Return only the single selected agent (never counts or ticket
-- details) from a narrowly scoped security-definer projection.
CREATE OR REPLACE FUNCTION public.karixo_rls_ticket_least_loaded_agent(p_ticket_id uuid)
RETURNS text LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path=pg_catalog,public,pg_temp AS $function$
DECLARE actor text; t public.tickets%ROWTYPE; result text;
BEGIN
  actor:=public.karixo_rls_user_id();
  IF actor IS NULL THEN RAISE EXCEPTION 'ticket routing identity required' USING ERRCODE='42501'; END IF;
  SELECT * INTO t FROM public.tickets WHERE tickets.id=p_ticket_id;
  IF NOT FOUND OR (t.user_id<>actor AND NOT public.karixo_rls_has_permission('support.tickets.manage'))
    OR t.assigned_to IS NOT NULL OR t.status::text NOT IN ('open','in_progress') THEN RETURN NULL; END IF;
  SELECT u.id INTO result
  FROM public.users u
  LEFT JOIN public.tickets active_ticket ON active_ticket.assigned_to=u.id
    AND active_ticket.status::text NOT IN ('resolved','closed')
  WHERE u.is_active AND u.deleted_at IS NULL AND u.suspended_at IS NULL
    AND (CASE WHEN t.team='admin' THEN u.role::text IN ('admin','super_admin')
      ELSE u.role::text IN ('support_agent','admin','super_admin') END)
  GROUP BY u.id
  ORDER BY COALESCE(SUM(CASE active_ticket.priority::text
      WHEN 'urgent' THEN 8 WHEN 'high' THEN 4 WHEN 'normal' THEN 2 ELSE 1 END),0),
    MAX(active_ticket.assigned_at) NULLS FIRST,u.id
  LIMIT 1;
  RETURN result;
END
$function$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.karixo_rls_ticket_least_loaded_agent(uuid) FROM PUBLIC,authenticated;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.karixo_rls_ticket_least_loaded_agent(uuid) TO karixo_runtime;--> statement-breakpoint
DO $ticket_load_backend$
BEGIN
  IF EXISTS(SELECT 1 FROM pg_catalog.pg_roles WHERE rolname='karixo_backend_api') THEN
    GRANT EXECUTE ON FUNCTION public.karixo_rls_ticket_least_loaded_agent(uuid) TO karixo_backend_api;
  END IF;
END
$ticket_load_backend$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.karixo_rls_ticket_auto_assign(
  p_ticket_id uuid,p_agent_id text,p_xid bigint,p_nonce uuid,p_signature text
)
RETURNS TABLE(id uuid,assigned_to text,assigned_at timestamptz,status text)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,public,pg_temp AS $function$
DECLARE actor text; payload text; t public.tickets%ROWTYPE; now_at timestamptz; previous_proof text;
BEGIN
  actor:=public.karixo_rls_user_id();
  IF actor IS NULL THEN RAISE EXCEPTION 'ticket routing identity required' USING ERRCODE='42501'; END IF;
  IF p_xid<>txid_current() THEN RAISE EXCEPTION 'ticket routing transaction mismatch' USING ERRCODE='42501'; END IF;
  payload:='karixo-ticket-auto-assign|'||p_ticket_id::text||'|'||coalesce(p_agent_id,'')||'|'||p_xid::text||'|'||p_nonce::text;
  IF NOT public.karixo_rls_verify_signature(payload,p_signature) THEN RAISE EXCEPTION 'invalid ticket routing signature' USING ERRCODE='42501'; END IF;
  SELECT * INTO t FROM public.tickets WHERE tickets.id=p_ticket_id FOR UPDATE;
  IF NOT FOUND OR (t.user_id<>actor AND NOT public.karixo_rls_has_permission('support.tickets.manage'))
    OR t.assigned_to IS NOT NULL OR t.status::text NOT IN ('open','in_progress') THEN RETURN; END IF;
  IF p_agent_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.users u WHERE u.id=p_agent_id
    AND u.role::text IN ('support_agent','admin','super_admin') AND u.is_active AND u.deleted_at IS NULL AND u.suspended_at IS NULL) THEN
    RAISE EXCEPTION 'ticket routing target is not eligible' USING ERRCODE='42501';
  END IF;
  IF p_agent_id IS NULL THEN RETURN; END IF;
  now_at:=clock_timestamp();
  previous_proof:=current_setting('karixo.ticket_auto_assign',true);
  PERFORM set_config('karixo.ticket_auto_assign',payload||'|'||p_signature,true);
  UPDATE public.tickets SET assigned_to=p_agent_id,assigned_at=now_at,status='in_progress',updated_at=now_at WHERE tickets.id=p_ticket_id;
  PERFORM set_config('karixo.ticket_auto_assign',coalesce(previous_proof,''),true);
  INSERT INTO public.ticket_events(ticket_id,actor_id,actor_role,type,from_value,to_value,note,visibility,created_at)
    VALUES (p_ticket_id,NULL,NULL,'assigned',t.assigned_to,p_agent_id,'ارجاع خودکار بر اساس بار کاری کارشناسان','staff',now_at);
  RETURN QUERY SELECT tickets.id,tickets.assigned_to,tickets.assigned_at,tickets.status::text
    FROM public.tickets WHERE tickets.id=p_ticket_id;
END
$function$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.karixo_rls_ticket_auto_assign(uuid,text,bigint,uuid,text) FROM PUBLIC,authenticated;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.karixo_rls_ticket_auto_assign(uuid,text,bigint,uuid,text) TO karixo_runtime;--> statement-breakpoint
DO $ticket_auto_assign_backend$
BEGIN
  IF EXISTS(SELECT 1 FROM pg_catalog.pg_roles WHERE rolname='karixo_backend_api') THEN
    GRANT EXECUTE ON FUNCTION public.karixo_rls_ticket_auto_assign(uuid,text,bigint,uuid,text) TO karixo_backend_api;
  END IF;
END
$ticket_auto_assign_backend$;--> statement-breakpoint

-- Support dashboard needs one count, not SELECT over private arbitration cases.
-- The request-expiry worker receives only an open-case join projection.
DO $disputes_worker$
BEGIN
  IF EXISTS(SELECT 1 FROM pg_catalog.pg_roles WHERE rolname='karixo_worker') THEN
    DROP POLICY IF EXISTS karixo_disputes_worker_select ON public.disputes;
    REVOKE ALL ON public.disputes FROM karixo_worker;
    GRANT SELECT(id,request_id,status) ON public.disputes TO karixo_worker;
    EXECUTE 'CREATE POLICY karixo_disputes_worker_select ON public.disputes FOR SELECT TO karixo_worker USING (status::text<>''closed'')';
  END IF;
END
$disputes_worker$;--> statement-breakpoint
-- Drizzle includes DEFAULT-valued primary-key columns explicitly in INSERTs;
-- grant only those generated-key columns so the real service path can use the
-- database defaults without gaining DELETE/UPDATE privileges on the ledgers.
GRANT INSERT (id) ON public.tickets,public.ticket_messages,public.ticket_events,public.disputes TO karixo_runtime;--> statement-breakpoint
DO $ticket_generated_id_backend$
BEGIN
  IF EXISTS(SELECT 1 FROM pg_catalog.pg_roles WHERE rolname='karixo_backend_api') THEN
    GRANT INSERT (id) ON public.tickets,public.ticket_messages,public.ticket_events,public.disputes TO karixo_backend_api;
  END IF;
END
$ticket_generated_id_backend$;--> statement-breakpoint

DO $ticket_service_acl$
BEGIN
  REVOKE DELETE,TRUNCATE ON public.tickets,public.ticket_messages,public.ticket_events,public.disputes FROM PUBLIC,authenticated,karixo_runtime;
  IF EXISTS(SELECT 1 FROM pg_catalog.pg_roles WHERE rolname='karixo_backend_api') THEN
    REVOKE DELETE,TRUNCATE ON public.tickets,public.ticket_messages,public.ticket_events,public.disputes FROM karixo_backend_api;
  END IF;
END
$ticket_service_acl$;
