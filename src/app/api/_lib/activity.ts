// ─── KARIXO USER ACTIVITY SERVICE (server-side) ────────────────────────────
// Append-only audit trail of important user actions. Foundation for activity
// feeds and admin audit; non-fatal when logging fails.

import { randomUUID } from "crypto";
import { sql } from "drizzle-orm";
import { db } from "@/db";
import { signRlsDatabaseAction } from "@/db/rls-identity";
import { userActivityLogs } from "@/db/schema";
import { loggerService } from "@/core/services/loggerService";

export async function logActivity(input: {
  /** The account the event is about, or null for anonymous pre-session events
   *  (failed login markers). Never taken from client input. */
  userId: string | null;
  action: string;
  entityType: string;
  entityId?: string;
  metadata?: Record<string, unknown>;
}): Promise<void> {
  try {
    if (process.env.DATABASE_RLS_CONTEXT_ENABLED === "true") {
      // user_activity_logs is RLS-protected (0102): a direct runtime INSERT
      // only works when the transaction carries a matching identity, so
      // pre-session, staff-on-behalf and identity-less routes would silently
      // lose their audit rows. The signed definer append (0105) is bound to
      // this one transaction — PostgreSQL serializes the canonical payload
      // (0067 precedent, collision-free for arbitrary metadata) and the HMAC
      // ties every inserted field to the open transaction.
      const nonce = randomUUID();
      const metadataJson = JSON.stringify(input.metadata ?? {});
      await db.transaction(async (tx) => {
        const proofResult = await tx.execute(sql`SELECT txid_current()::text AS xid,
          jsonb_build_array('karixo.activity.log.v1'::text, txid_current()::text, ${nonce}::text,
            ${input.userId ?? "-"}::text, ${input.action}::text, ${input.entityType}::text,
            ${input.entityId ?? "-"}::text, ${metadataJson}::jsonb)::text AS payload`);
        const proof = (proofResult as unknown as { rows: Array<{ xid?: string; payload?: string }> }).rows[0];
        if (!proof?.xid || !proof.payload) throw new Error("Activity log transaction proof unavailable");
        const signature = signRlsDatabaseAction(proof.payload);
        await tx.execute(sql`SELECT public.karixo_rls_append_activity_log(
          ${input.userId}, ${input.action}, ${input.entityType}, ${input.entityId ?? null},
          ${metadataJson}::jsonb, ${proof.xid}::bigint, ${nonce}::uuid, ${signature})`);
      });
      return;
    }
    // Do NOT add `.returning()` here. 0102 scopes user_activity_logs reads to
    // the subject (or staff), and PostgreSQL evaluates a RETURNING clause under
    // the table's SELECT policy — so an append whose row the caller cannot read
    // back is reported as `42501 new row violates row-level security policy`
    // even though the row landed. Confirm through a lane that bypasses RLS if
    // the inserted id is genuinely needed.
    await db.insert(userActivityLogs).values({
      userId: input.userId,
      action: input.action,
      entityType: input.entityType,
      entityId: input.entityId ?? null,
      metadata: input.metadata ?? {},
    });
  } catch (error) {
    // Activity logging must never break the originating operation, so this
    // stays non-fatal. It must not be a black hole either: a silent swallow
    // hides precisely the failures the RLS rollout can produce — a missing
    // identity binding, a revoked grant, or a signature mismatch turning every
    // audit append into a no-op while the product still looks healthy. The
    // loss is recorded through the PII-scrubbed logger instead; only the
    // action/entityType and the driver message are attached, never metadata.
    loggerService.error("Activity log append failed", {
      userId: input.userId,
      action: input.action,
      entityType: input.entityType,
      reason: error instanceof Error ? error.message : String(error),
    });
  }
}
