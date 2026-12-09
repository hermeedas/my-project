// ─── KARIXO SENSITIVE-ACTION STEP-UP SERVICE (PHASE 7) ────────────────────
// Server-enforced freshness/assurance. No client timestamp is every consulted:
// a protected mutation reads this table from the DB and only proceeds when a
// row created by a verified second factor exists and has not expired.

import { createHash, randomUUID } from "crypto";
import { sql } from "drizzle-orm";
import { db, pool } from "@/db";
import type { PoolClient } from "pg";
import type { ReviewAction } from "@/core/identity/review-intent";

export type StepUpMethod = "webauthn" | "totp";

const FALLBACK_WINDOW_MS = 5 * 60 * 1000;

export function stepUpWindowMs(): number {
  const raw = Number(process.env.STEP_UP_WINDOW_SECONDS);
  if (Number.isFinite(raw) && raw >= 60 && raw <= 3600) return raw * 1000;
  return FALLBACK_WINDOW_MS;
}

export async function cleanupExpiredStepUps(): Promise<number> {
  // auth_step_ups is RLS-protected (0102) and the runtime role keeps no
  // DELETE on it: expired rows are pruned exclusively through the signed
  // definer function, which deletes only rows past expires_at in a bounded
  // SKIP LOCKED batch. Same swallow-and-report-zero posture as before.
  try {
    const result = await db.execute(sql`SELECT public.karixo_rls_prune_expired_step_ups(1000) AS deleted`);
    return Number((result as unknown as { rows?: Array<{ deleted: number | string }> }).rows?.[0]?.deleted ?? 0);
  } catch {
    return 0;
  }
}

const digest = (...values: (string|null)[]) => createHash("sha256").update(JSON.stringify(values)).digest("hex");
export function reviewIntentHash(action: ReviewAction) {
  if (action.type === "document" || action.type === "case-read" || action.type === "change-read") return digest("identity-review-v1",action.type,action.id.toLowerCase());
  return action.type === "policy" ? digest("identity-review-v1",action.type,action.slug,action.reason) :
    digest("identity-review-v1",action.type,action.id.toLowerCase(),action.action,action.reason);
}
export const passkeyStepUpBinding = (tokenHash: string, role: string, intentHash: string|null) => digest("passkey-step-up-v1",tokenHash,role,intentHash);
export type StepUpActor = { id: string; tokenHash: string; role: string };

/** Called only after verified MFA. A stale/revoked/different-role session cannot mint assurance. */
export async function recordBoundStepUp(actor: StepUpActor, method: "webauthn"|"totp", intentHash: string|null = null, database: Pick<PoolClient,"query"> = pool) {
  const ttl = intentHash ? Math.min(stepUpWindowMs(),120_000) : stepUpWindowMs();
  const result = await database.query(`INSERT INTO auth_step_ups(id,user_id,session_id,role_at_verification,method,assurance,intent_hash,expires_at)
    SELECT $1,u.id,s.id,u.role,$4,$4,$5,least(s.expires_at,clock_timestamp()+make_interval(secs=>$6))
    FROM users u JOIN sessions s ON s.user_id=u.id WHERE u.id=$2 AND s.token_hash=$3 AND u.role=$7
      AND u.is_active AND u.deleted_at IS NULL AND u.suspended_at IS NULL AND NOT u.must_change_password
      AND s.revoked_at IS NULL AND s.expires_at>clock_timestamp() RETURNING id`,
    [`step_${randomUUID()}`,actor.id,actor.tokenHash,method,intentHash,ttl/1000,actor.role]);
  return result.rowCount===1;
}

export async function freshSessionStepUp(userId: string, tokenHash: string) {
  const {rows:[row]} = await pool.query<{method:"totp"|"webauthn";expires_at:Date}>(`SELECT a.method,a.expires_at
    FROM sessions s JOIN users u ON u.id=s.user_id JOIN auth_step_ups a ON a.session_id=s.id AND a.user_id=u.id AND a.role_at_verification=u.role::text
    WHERE u.id=$1 AND s.token_hash=$2 AND s.revoked_at IS NULL AND s.expires_at>clock_timestamp()
      AND u.is_active AND u.deleted_at IS NULL AND u.suspended_at IS NULL AND NOT u.must_change_password
      AND a.intent_hash IS NULL AND a.consumed_at IS NULL AND a.expires_at>clock_timestamp() AND a.method IN ('totp','webauthn')
    ORDER BY a.created_at DESC LIMIT 1`,[userId,tokenHash]);
  return row ? {method:row.method,expiresAt:row.expires_at} : null;
}

/** Decision proof is consumed in the decision transaction; concurrent use cannot win twice. */
export async function consumeReviewStepUp(c: PoolClient, actor: StepUpActor, action: ReviewAction) {
  const locked = await c.query(`SELECT s.id FROM users u JOIN sessions s ON s.user_id=u.id
    WHERE u.id=$1 AND u.role=$3 AND u.role IN ('admin','super_admin','moderator') AND u.is_active AND u.deleted_at IS NULL AND u.suspended_at IS NULL AND NOT u.must_change_password
      AND s.token_hash=$2 AND s.revoked_at IS NULL AND s.expires_at>clock_timestamp() FOR SHARE OF u,s`,[actor.id,actor.tokenHash,actor.role]);
  if (!locked.rows[0]) return false;
  const claimed=await c.query(`UPDATE auth_step_ups SET consumed_at=clock_timestamp()
    WHERE session_id=$1 AND user_id=$2 AND role_at_verification=$3 AND intent_hash=$4 AND consumed_at IS NULL
      AND method IN ('totp','webauthn') AND expires_at>clock_timestamp() RETURNING id`,[locked.rows[0].id,actor.id,actor.role,reviewIntentHash(action)]);
  return (claimed.rowCount??0)>0;
}
