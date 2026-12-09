-- Narrow pre-identity bootstrap: verify a server-held session token hash and
-- return only the matching live account. This avoids an anonymous RLS bypass on
-- users/sessions and does not accept a subject or user id from the caller.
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
        'passwordHash', u.password_hash,
        'passwordUpdatedAt', u.password_updated_at,
        'failedLoginAttempts', u.failed_login_attempts,
        'lockedUntil', u.locked_until,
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
REVOKE ALL ON FUNCTION public.karixo_authenticate_session(text) FROM PUBLIC;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.karixo_authenticate_session(text) FROM authenticated;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.karixo_authenticate_session(text) TO karixo_runtime;
