import type { ReviewAction } from "@/core/identity/review-intent";
import { consumeReviewStepUp } from "@/services/auth/step-up-service";
import type { Pool, PoolClient } from "pg";
import { IDENTITY_POLICY, type IdentityStatus } from "@/core/identity/domain";
import { AssuranceError, type ReviewReason } from "./assurance";
import { identityTransaction } from "./transactions";
import { resolveRiskForSlug } from "./risk-scope";
import type { PilotActor } from "./pilot";

export type ReviewActor = PilotActor & { role: string };
export async function lockReviewer(c: PoolClient, actor: ReviewActor, action: ReviewAction) {
  if (!(await consumeReviewStepUp(c, actor, action))) throw new AssuranceError("STEP_UP_REQUIRED");
}

export async function decideAssurance(pool: Pool, actor: ReviewActor, id: string, decision: "ACCEPT_DOCUMENT" | "REJECT" | "REFER" | "SUSPEND", reason: ReviewReason) {
  return identityTransaction(pool, async (c) => {
    await lockReviewer(c, actor, {type:"case",id,action:decision,reason});
    const { rows: [row] } = await c.query<{ user_id: string; kind: string; status: IdentityStatus; current: boolean }>(`SELECT v.user_id,v.kind,v.status,
      (p.state='VERIFIED' AND p.version=v.profile_version AND p.expires_at>now() AND v.policy_version=$2 AND u.is_active AND u.deleted_at IS NULL AND u.suspended_at IS NULL) AS current
      FROM identity_verification_cases v JOIN identity_profiles p ON p.user_id=v.user_id JOIN users u ON u.id=p.user_id
      WHERE v.id=$1 AND u.role='specialist' FOR UPDATE OF u,p,v`, [id, IDENTITY_POLICY]);
    if (!row) throw new AssuranceError("NOT_FOUND");
    if (!row.current || row.user_id === actor.id || row.kind === "BASIC" || !["MANUAL_REVIEW", "MISMATCH", "PROVIDER_UNAVAILABLE", "PROVIDER_REJECTED", "INCOMPLETE", "VERIFIED"].includes(row.status)) throw new AssuranceError("STATE_CONFLICT");
    if (decision === "ACCEPT_DOCUMENT") {
      // Independent manual result. It never changes provider/identity evidence,
      // activates a legal licence, creates a payout, or unlocks marketplace work.
      const { rows: [doc] } = await c.query<{ slug: string; valid: boolean }>(`SELECT d.service_slug slug,
        (f.id IS NOT NULL AND doc.status='approved' AND (doc.expires_at IS NULL OR doc.expires_at>now())) AS valid
        FROM professional_credentials d JOIN verification_documents doc ON doc.id=d.document_id JOIN specialist_profiles s ON s.id=doc.specialist_id AND s.user_id=$2
        LEFT JOIN stored_files f ON f.owner_user_id=s.user_id AND f.bucket='documents' AND f.visibility='private' AND doc.file_url='/api/files/'||f.id::text
        WHERE d.case_id=$1 AND d.credential_type='DOCUMENT'`, [id, row.user_id]);
      const risk = doc && (await resolveRiskForSlug(c, doc.slug));
      if (doc && (await c.query("SELECT 1 FROM verification_policy_rules WHERE service_slug=$1", [doc.slug])).rowCount) throw new AssuranceError("STATE_CONFLICT");
      if (row.kind !== "PROFESSIONAL" || row.status !== "MANUAL_REVIEW" || !doc?.valid || !risk || risk.requiresLicense || !risk.allowExperiential || risk.risk === "HIGH" || risk.risk === "CRITICAL") throw new AssuranceError("STATE_CONFLICT");
    }
    if (decision === "REFER" && row.status === "VERIFIED") throw new AssuranceError("STATE_CONFLICT");
    const previous = (await c.query("SELECT decision FROM identity_review_decisions WHERE case_id=$1 ORDER BY id DESC LIMIT 1", [id])).rows[0]?.decision;
    if (previous && previous !== "REFER") throw new AssuranceError("STATE_CONFLICT");
    await c.query("INSERT INTO identity_review_decisions(case_id,reviewer_id,decision,reason) VALUES($1,$2,$3,$4)", [id, actor.id, decision, reason]);
    await c.query("INSERT INTO identity_audit_logs(user_id,case_id,event) VALUES($1,$2,$3)", [row.user_id, id, `REVIEW_${decision}`]);
    return { decision, status: row.status };
  });
}
export async function setStricterPolicy(pool: Pool, actor: ReviewActor, slug: string, reason: "REGULATORY" | "FRAUD_RISK" | "SAFETY") {
  // The stricter-policy rule is keyed by service slug, so the slug must be a
  // real catalog service — seeded OR admin-created (DB-native rows always
  // carry an override or resolve via the seeded rule).
  if (actor.role !== "super_admin" || !(await resolveRiskForSlug(pool, slug))) throw new AssuranceError("SCOPE_INVALID");
  return identityTransaction(pool, async (c) => {
    await lockReviewer(c, actor, {type:"policy",slug,reason});
    // Only takes away acceptance, never loosens the canonical taxonomy. No
    // unreviewed delete or arbitrary editing of legal/risk requirements.
    await c.query(`INSERT INTO verification_policy_rules(service_slug,require_manual,reason,author_id) VALUES($1,true,$2,$3) ON CONFLICT (service_slug) DO NOTHING`, [slug, reason, actor.id]);
    return { service: slug, manualRequired: true };
  });
}
