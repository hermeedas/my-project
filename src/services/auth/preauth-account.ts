// ─── PRE-AUTHENTICATION ACCOUNT LOOKUPS ────────────────────────────────────
// Login/registration runs before any session (and therefore before any RLS
// identity) exists. Since 0102 the `users` table is row-level-secured, so an
// unscoped connection sees nothing — by design. These helpers perform the
// pre-session reads through the signed, transaction-bound definer functions
// from 0103 (same primitive as the OTP challenge and staff password flows).
//
// Trust model: the account row is only resolved after the server verified a
// fresh OTP challenge / recovery code / passkey assertion for it, and every
// proof is HMAC-bound to the open transaction's xid and a fresh nonce. The
// caller never supplies an identity; it supplies a server-verified phone or id.
import { sql } from "drizzle-orm";
import { signedAuthCall } from "@/services/auth/signed-auth-db";

export interface PreAuthAccountState {
  id: string;
  phone: string;
  firstName: string | null;
  lastName: string | null;
  role: string;
  isActive: boolean;
  isVerified: boolean;
  deletedAt: Date | null;
  suspendedAt: Date | null;
  acceptedTerms: boolean;
  termsVersion: string | null;
}

const PHONE_PATTERN = /^09[0-9]{9}$/;
const USER_ID_PATTERN = /^[A-Za-z0-9_.:-]{1,64}$/;

function mapAccountRow(row: Record<string, unknown>): PreAuthAccountState {
  return {
    id: String(row.id),
    phone: String(row.phone),
    firstName: (row.first_name as string | null) ?? null,
    lastName: (row.last_name as string | null) ?? null,
    role: String(row.role),
    isActive: row.is_active === true,
    isVerified: row.is_verified === true,
    deletedAt: (row.deleted_at as Date | null) ?? null,
    suspendedAt: (row.suspended_at as Date | null) ?? null,
    acceptedTerms: row.accepted_terms === true,
    termsVersion: (row.terms_version as string | null) ?? null,
  };
}

/** Signed account-state lookup by phone (OTP request/verify, recovery verify). */
export async function lookupAccountStateByPhone(phone: string): Promise<PreAuthAccountState | null> {
  if (!PHONE_PATTERN.test(phone)) throw new Error("Invalid phone for account state lookup");
  const result = await signedAuthCall<{ rows: Array<Record<string, unknown>> }>(
    (xid, nonce) => `karixo.auth.account.state.v1|${xid}|${nonce}|${phone}`,
    (xid, nonce, signature) => sql`SELECT * FROM public.karixo_auth_account_state(${phone},${xid}::bigint,${nonce}::uuid,${signature})`,
  );
  const row = result.rows[0];
  return row ? mapAccountRow(row) : null;
}

/** Signed account-state lookup by id (passkey login resolves the credential owner). */
export async function lookupAccountStateById(userId: string): Promise<PreAuthAccountState | null> {
  if (!USER_ID_PATTERN.test(userId)) throw new Error("Invalid user id for account state lookup");
  const result = await signedAuthCall<{ rows: Array<Record<string, unknown>> }>(
    (xid, nonce) => `karixo.auth.account.state_by_id.v1|${xid}|${nonce}|${userId}`,
    (xid, nonce, signature) => sql`SELECT * FROM public.karixo_auth_account_state_by_id(${userId},${xid}::bigint,${nonce}::uuid,${signature})`,
  );
  const row = result.rows[0];
  return row ? mapAccountRow(row) : null;
}