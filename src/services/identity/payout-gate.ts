import { sql, type SQL } from "drizzle-orm";
import { IDENTITY_POLICY, canonicalIban, canonicalMobile } from "@/core/identity/domain";
import { identityFingerprint } from "./otp-proof";
import { managedIdentityTarget, pilotEnvironment, pilotFingerprintKey } from "./pilot-config";

type Database = { execute(query: SQL): Promise<{ rows: Record<string, unknown>[] }> };
type Snapshot = { profileVersion:number; accountCaseId:string; destinationVersion:number };
type Gate = { allowed:false } | { allowed:true; snapshot:Snapshot|null };
const blocked = {allowed:false} as const;

export function requiresPayoutIdentity() {
  return process.env.KARIXO_MANAGED_RUNTIME === "true" || process.env.IDENTITY_ENFORCE_STAGING_SETTLEMENT === "true";
}

/** Run in the money transaction, after locking the destination. A null `prior`
 * is an old request, not proof. `undefined` means creating a new request. */
export async function withdrawalIdentityGate(tx: Database, userId: string, cardId: string, rawIban: string, prior?: Snapshot|null): Promise<Gate> {
  if (!requiresPayoutIdentity() && prior == null) return {allowed:true,snapshot:null};
  // A managed staging runtime without an enrolled staging identity target
  // cannot use the legacy card-status path to authorize new money movement.
  if (process.env.IDENTITY_ENFORCE_STAGING_SETTLEMENT !== "true" || prior === null) return blocked;
  if (prior && (typeof prior.accountCaseId!=="string" || !Number.isInteger(prior.profileVersion) || !Number.isInteger(prior.destinationVersion))) return blocked;
  const key = pilotFingerprintKey(process.env), iban = canonicalIban(rawIban);
  if (!pilotEnvironment(process.env) || !key || !iban) return blocked;
  if (process.env.KARIXO_MANAGED_RUNTIME === "true") {
    const proof = managedIdentityTarget(process.env);
    if (!proof) return blocked;
    const query = sql.fromList(proof.text.split(/(\$[123])/).map((chunk)=>/^\$[123]$/.test(chunk) ? sql.param(proof.values[Number(chunk[1])-1]) : sql.raw(chunk)));
    if ((await tx.execute(query)).rows[0]?.matched !== true) return blocked;
  }

  const {rows:[destination]}=await tx.execute(sql`SELECT b.destination_revision FROM specialist_bank_cards b
    JOIN specialist_profiles p ON p.id=b.specialist_id AND p.user_id=${userId}
    WHERE b.id=${cardId}::uuid AND b.iban=${iban} AND b.verification_status='approved' FOR SHARE OF b`);
  if (typeof destination?.destination_revision !== "number" || (prior && destination.destination_revision !== prior.destinationVersion)) return blocked;
  const expectedScope = identityFingerprint(key,"scope",`${cardId}:${iban}:PERSON:${destination.destination_revision}`);

  // Review and profile invalidation also lock these rows. Read evidence in
  // a separate statement after taking the locks, so a review committed while
  // waiting for the lock is visible under READ COMMITTED.
  const {rows:[profile]} = await tx.execute(sql`SELECT u.phone,p.phone_fingerprint,p.version FROM identity_profiles p
    JOIN users u ON u.id=p.user_id WHERE p.user_id=${userId} AND u.role='specialist' AND u.is_active AND u.is_verified
    AND u.deleted_at IS NULL AND u.suspended_at IS NULL AND p.state='VERIFIED' AND p.policy_version=${IDENTITY_POLICY}
    AND p.expires_at>clock_timestamp() FOR SHARE OF u,p`);
  const phone = typeof profile?.phone === "string" ? canonicalMobile(profile.phone) : null;
  if (!phone || profile.phone_fingerprint !== identityFingerprint(key,"phone",phone) || typeof profile.version !== "number" ||
      (prior && prior.profileVersion !== profile.version)) return blocked;

  const fingerprint = identityFingerprint(key,"iban",iban);
  const {rows:[proof]} = await tx.execute(sql`SELECT v.id::text account_case_id
    FROM identity_profiles p JOIN identity_verification_cases v ON v.user_id=p.user_id
    JOIN settlement_account_verifications a ON a.case_id=v.id
    JOIN identity_verification_steps i ON i.case_id=v.id AND i.step='iban' AND i.status='VERIFIED' AND i.source='apiir-live'
    JOIN identity_provider_results ir ON ir.case_id=i.case_id AND ir.step=i.step AND ir.http_status=200
    JOIN identity_verification_steps b ON b.case_id=v.id AND b.step='iban_info' AND b.status='VERIFIED' AND b.source='apiir-live'
    JOIN identity_provider_results br ON br.case_id=b.case_id AND br.step=b.step AND br.http_status=200
    WHERE p.user_id=${userId} AND a.card_id=${cardId}::uuid AND v.scope=${expectedScope}
      AND a.iban_fingerprint=${fingerprint} AND a.owner_kind='PERSON' AND v.kind='SETTLEMENT' AND v.status='VERIFIED'
      AND v.profile_version=p.version AND v.claim_fingerprint=p.claim_fingerprint AND v.policy_version=p.policy_version
      AND v.valid_until>clock_timestamp() AND p.expires_at>clock_timestamp()
      AND (${prior?.accountCaseId??null}::text IS NULL OR v.id::text=${prior?.accountCaseId??null})
      AND NOT EXISTS (SELECT 1 FROM identity_review_decisions d WHERE d.case_id=v.id AND d.decision IN ('REJECT','SUSPEND'))
    ORDER BY v.finished_at DESC NULLS LAST,v.id LIMIT 1`);
  if (typeof proof?.account_case_id !== "string") return blocked;
  return {allowed:true,snapshot:{profileVersion:profile.version,accountCaseId:proof.account_case_id,destinationVersion:destination.destination_revision}};
}
