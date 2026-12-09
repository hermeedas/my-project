-- Session bootstrap returns only ordinary account/session state. Credential
-- verifiers, lockout internals, OTP values and refresh tokens remain on their
-- owning tables and are never placed in the per-request account object.
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.karixo_authenticate_session(p_token_hash text)
RETURNS TABLE(session_id text, last_used_at timestamptz, account jsonb)
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $function$
BEGIN
  IF p_token_hash IS NULL OR p_token_hash !~ '^[0-9a-f]{64}$' THEN RETURN; END IF;

  UPDATE public.sessions AS s
     SET last_used_at = statement_timestamp()
   WHERE s.token_hash = p_token_hash
     AND s.revoked_at IS NULL
     AND s.expires_at > statement_timestamp()
     AND s.last_used_at < statement_timestamp() - interval '60 seconds'
     AND EXISTS (
       SELECT 1 FROM public.users AS u
        WHERE u.id = s.user_id AND u.is_active
          AND u.deleted_at IS NULL AND u.suspended_at IS NULL
     );

  RETURN QUERY
    SELECT s.id, s.last_used_at, pg_catalog.jsonb_build_object(
        'id', u.id,
        'phone', u.phone,
        'email', u.email,
        'username', u.username,
        'mustChangePassword', u.must_change_password,
        'firstName', u.first_name,
        'lastName', u.last_name,
        'avatarUrl', u.avatar_url,
        'role', u.role,
        'isActive', u.is_active,
        'isVerified', u.is_verified,
        'lastLoginAt', u.last_login_at,
        'phoneVerifiedAt', u.phone_verified_at,
        'emailVerifiedAt', u.email_verified_at,
        'acceptedTerms', u.accepted_terms,
        'termsVersion', u.terms_version,
        'termsAcceptedAt', u.terms_accepted_at,
        'deletedAt', u.deleted_at,
        'suspendedAt', u.suspended_at,
        'createdAt', u.created_at,
        'updatedAt', u.updated_at
      )
      FROM public.sessions AS s
      JOIN public.users AS u ON u.id = s.user_id
     WHERE s.token_hash = p_token_hash
       AND s.revoked_at IS NULL
       AND s.expires_at > statement_timestamp()
       AND u.is_active
       AND u.deleted_at IS NULL
       AND u.suspended_at IS NULL
     LIMIT 1;
END
$function$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.karixo_authenticate_session(text) FROM PUBLIC, authenticated;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.karixo_authenticate_session(text) TO karixo_runtime;--> statement-breakpoint
-- Staff may retrieve only their own verifier, and only with the verified,
-- transaction-bound account identity established by the session manager.
-- No user ID parameter is accepted, so this function is not a cross-account
-- credential lookup primitive.
CREATE OR REPLACE FUNCTION public.karixo_rls_own_staff_password_verifier()
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $function$
  SELECT u.password_hash
    FROM public.users AS u
   WHERE u.id = public.karixo_rls_user_id()
     AND u.role::text IN ('moderator','support_agent','financial_manager','admin','super_admin')
     AND u.is_active
     AND u.deleted_at IS NULL
     AND u.suspended_at IS NULL
$function$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.karixo_rls_own_staff_password_verifier() FROM PUBLIC, authenticated;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.karixo_rls_own_staff_password_verifier() TO karixo_runtime;
