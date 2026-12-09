import { sql } from "drizzle-orm";
import { signedAuthCall } from "./signed-auth-db";

export async function loadStaffCredentialMetadata(userIds: string[]) {
  const ids = [...new Set(userIds)].slice(0, 200);
  if (ids.length === 0) return new Map<string, { passwordUpdatedAt: Date | null; failedLoginAttempts: number; lockedUntil: Date | null }>();
  const result = await signedAuthCall<{ rows: Array<{ user_id: string; password_updated_at: Date | null; failed_login_attempts: number; locked_until: Date | null }> }>(
    (xid, nonce) => `karixo.auth.staff.metadata.v1|${xid}|${nonce}|${ids.join(",")}`,
    (xid, nonce, signature) => sql`SELECT * FROM public.karixo_auth_staff_metadata(${ids}::text[],${xid}::bigint,${nonce}::uuid,${signature})`,
  );
  return new Map(result.rows.map((row) => [row.user_id, {
    passwordUpdatedAt: row.password_updated_at ? new Date(row.password_updated_at) : null,
    failedLoginAttempts: row.failed_login_attempts,
    lockedUntil: row.locked_until ? new Date(row.locked_until) : null,
  }]));
}
