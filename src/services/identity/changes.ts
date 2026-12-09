import { randomInt, randomUUID } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import { IDENTITY_POLICY, canonicalMobile, type IdentityClaim, type IdentitySubject } from "@/core/identity/domain";
import { createOtpChallenge, invalidateActiveOtpChallenges, verifyOtpChallenge } from "@/services/otp/otp-challenge-service";
import { MelipayamakProvider } from "@/services/otp/melipayamak-provider";
import type { IdentityProvider } from "./apiir";
import { AssuranceError, type ReviewReason } from "./assurance";
import { freshOtp, PilotError, type ChangeKind, type PilotActor } from "./pilot";
import { consumeAcceptedChangeSms, identityClaimFingerprint, identityFingerprint, recordAcceptedIdentitySms } from "./otp-proof";
import { lockReviewer, type ReviewActor } from "./review";
import { identityTransaction } from "./transactions";

export type ChangeReason = "CORRECTION" | "LOST_ACCESS" | "LEGAL_UPDATE" | "OTHER";
export type ChangeState = "REQUESTED" | "REJECTED" | "SUSPENDED" | "RECOMMENDED" | "REVERIFY_REQUIRED" | "APPLIED";
const changeConsent = "identity-change-reproof-v1";
const windowSeconds = 120;
type User = { session_id: string; phone: string; phone_fingerprint: string | null; profile_phone: string; issued_at: Date | null; version: number; state: string; national_fingerprint: string; claim_fingerprint: string; current: boolean };
type Change = { id: string; user_id: string; kind: ChangeKind; state: ChangeState; previous_version: number; proposed_ciphertext: Buffer | null; proposed_fingerprint: string | null; recommended_by: string | null; confirmed_by: string | null; otp_session_id: string | null; otp_reserved_at: Date | null; review_epoch: number; created_at: Date };
import { identityTargetAttested } from "./pilot-config";
import { sealIdentityData,openIdentityData } from "./sealed";
export { changeKey } from "./sealed";
export function sealProposal(key: Buffer,id: string,version: number,value: IdentitySubject) { return sealIdentityData(key,`change:${id}:${version}`,value); }
export function openProposal(key: Buffer,id: string,version: number,value: Buffer) { return openIdentityData<IdentitySubject>(key,`change:${id}:${version}`,value); }
async function dependencies(c: PoolClient, user: string) {
  const { rows: [row] } = await c.query<{ settlements: number; qualifications: number; payments: number }>(`SELECT
    (SELECT count(*)::int FROM settlements q JOIN specialist_profiles sp ON sp.id=q.specialist_id WHERE sp.user_id=$1 AND q.status IN ('pending','processing')) settlements,
    (SELECT count(*)::int FROM specialist_service_qualifications q JOIN specialist_profiles sp ON sp.id=q.specialist_id WHERE sp.user_id=$1 AND q.status='approved') qualifications,
    (SELECT count(*)::int FROM transactions t WHERE t.user_id=$1 AND t.type='payment' AND t.status IN ('created','payment_pending')) payments`, [user]);
  return { ...row, kiv: !!process.env.KIV_DATABASE_URL || process.env.KIV_CASES_ENABLED === "true" };
}
export class IdentityChanges {
  constructor(private readonly pool: Pool, private readonly key: Buffer, private readonly secret: Buffer, private readonly provider: IdentityProvider) {}
  private tx<T>(fn: (c: PoolClient) => Promise<T>) { return identityTransaction(this.pool, fn); }
  private async user(c: PoolClient, actor: PilotActor, otp = true): Promise<User> {
    const { rows: [u] } = await c.query<User>(`SELECT s.id session_id,u.phone,o.phone_fingerprint,CASE WHEN o.live_delivery THEN o.issued_at END AS issued_at,p.version,p.state,p.national_fingerprint,p.claim_fingerprint,p.phone_fingerprint profile_phone,
      (p.state='VERIFIED' AND p.policy_version=$3 AND p.expires_at>now()) current
      FROM users u JOIN identity_profiles p ON p.user_id=u.id JOIN sessions s ON s.user_id=u.id LEFT JOIN identity_otp_session_proofs o ON o.session_id=s.id
      WHERE u.id=$1 AND s.token_hash=$2 AND s.revoked_at IS NULL AND s.expires_at>now() AND u.is_active AND u.deleted_at IS NULL AND u.suspended_at IS NULL AND u.is_verified AND u.role='specialist'
      FOR UPDATE OF u,p`, [actor.id, actor.tokenHash, IDENTITY_POLICY]);
    if (!u) throw new AssuranceError("NOT_FOUND");
    if (otp && !freshOtp(u, Date.now(), this.key)) throw new PilotError("FRESH_OTP_REQUIRED");
    return u;
  }
  async request(actor: PilotActor, kind: ChangeKind, reason: ChangeReason, claim: IdentityClaim, phone?: string) {
    return this.tx(async (c) => {
      const u = await this.user(c, actor);
      if (!u.current || u.profile_phone !== identityFingerprint(this.key, "phone", u.phone)) throw new AssuranceError("BASIC_REQUIRED");
      const mobile = kind === "PHONE" && phone ? canonicalMobile(phone) : u.phone;
      if (!mobile || (kind === "PHONE" && (mobile === u.phone || identityClaimFingerprint(this.key, { ...claim, mobile: u.phone }) !== u.claim_fingerprint))) throw new AssuranceError("SCOPE_INVALID");
      const proposed = { ...claim, mobile };
      const prev = kind === "PHONE" ? u.profile_phone : u.national_fingerprint;
      const fingerprint = identityFingerprint(this.key, kind === "PHONE" ? "phone" : "national", kind === "PHONE" ? mobile : claim.nationalCode);
      if (fingerprint === prev) throw new AssuranceError("SCOPE_INVALID");
      const id = randomUUID();
      await c.query(`INSERT INTO identity_change_requests(id,user_id,previous_version,kind,reason,previous_fingerprint,proposed_fingerprint,proposed_ciphertext,dependency_snapshot)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)`, [id, actor.id, u.version, kind, reason, prev, fingerprint, sealProposal(this.secret,id,u.version,proposed), JSON.stringify(await dependencies(c, actor.id))]);
      await c.query("UPDATE identity_profiles SET version=version+1,state='CHANGE_REVIEW',expires_at=NULL WHERE user_id=$1", [actor.id]);
      await c.query("UPDATE identity_verification_cases SET status='CANCELLED',finished_at=now() WHERE user_id=$1 AND status='PENDING'", [actor.id]);
      await c.query("INSERT INTO identity_audit_logs(user_id,change_id,event) VALUES($1,$2,'STRUCTURED_CHANGE_REQUESTED')", [actor.id,id]);
      return { id, state: "REQUESTED" as const };
    });
  }
  async list(actor: PilotActor) {
    const { rows } = await this.pool.query(`SELECT id,kind,state,reason,created_at,decided_at,(proposed_ciphertext IS NOT NULL) ready,
      (SELECT reason FROM identity_review_decisions WHERE change_id=r.id ORDER BY id DESC LIMIT 1) decision_reason
      FROM identity_change_requests r WHERE user_id=$1 ORDER BY created_at DESC LIMIT 20`, [actor.id]);
    return rows;
  }
  async review(actor: ReviewActor, id: string, decision: "RECOMMEND_CHANGE" | "CONFIRM_CHANGE" | "REJECT" | "SUSPEND", reason: ReviewReason) {
    return this.tx(async (c) => {
      await lockReviewer(c, actor, {type:"change",id,action:decision,reason});
      const { rows: [p] } = await c.query<{ version: number; state: string; uid: string }>(`SELECT p.version,p.state,p.user_id uid FROM identity_profiles p JOIN users u ON u.id=p.user_id JOIN identity_change_requests r ON r.user_id=p.user_id WHERE r.id=$1 AND u.role='specialist' AND u.is_active AND u.deleted_at IS NULL AND u.suspended_at IS NULL FOR UPDATE OF u,p`, [id]);
      if (!p) throw new AssuranceError("NOT_FOUND");
      const { rows: [r] } = await c.query<Change>("SELECT * FROM identity_change_requests WHERE id=$1 FOR UPDATE", [id]);
      if (!r || p.uid === actor.id || p.state !== "CHANGE_REVIEW" || p.version !== r.previous_version + 1 || !["REQUESTED", "RECOMMENDED", "SUSPENDED", "REVERIFY_REQUIRED"].includes(r.state)) throw new AssuranceError("STATE_CONFLICT");
      const first = decision === "RECOMMEND_CHANGE" && (r.state === "REQUESTED" || r.state === "SUSPENDED") && !!r.proposed_ciphertext;
      const second = decision === "CONFIRM_CHANGE" && r.state === "RECOMMENDED" && !!r.recommended_by && r.recommended_by !== actor.id;
      if (!first && !second && decision !== "REJECT" && decision !== "SUSPEND") throw new AssuranceError("STATE_CONFLICT");
      const state: ChangeState = first ? "RECOMMENDED" : second ? "REVERIFY_REQUIRED" : decision === "REJECT" ? "REJECTED" : "SUSPENDED";
      await c.query(`UPDATE identity_change_requests SET state=$2,recommended_by=$3,confirmed_by=$4,decided_at=now(),review_epoch=review_epoch+1,proposed_ciphertext=CASE WHEN $2='REJECTED' THEN NULL ELSE proposed_ciphertext END WHERE id=$1`,
        [id, state, first ? actor.id : second ? r.recommended_by : null, second ? actor.id : null]);
      if (decision === "REJECT") {
        // Never restore the old level automatically. A fresh Basic run with the
        // original locked fields may now be performed.
        await c.query("UPDATE identity_profiles SET state='UNVERIFIED',verified_at=NULL,expires_at=NULL WHERE user_id=$1", [p.uid]);
      }
      await c.query("INSERT INTO identity_review_decisions(change_id,reviewer_id,decision,reason) VALUES($1,$2,$3,$4)", [id, actor.id, decision, reason]);
      await c.query("INSERT INTO identity_audit_logs(user_id,change_id,event) VALUES($1,$2,$3)", [p.uid,id,`CHANGE_${state}`]);
      return { id, state };
    });
  }
  private async approved(c: PoolClient, actor: PilotActor, id: string) {
    const u = await this.user(c, actor);
    const { rows: [r] } = await c.query<Change>("SELECT * FROM identity_change_requests WHERE id=$1 AND user_id=$2 FOR UPDATE", [id, actor.id]);
    if (!r) throw new AssuranceError("NOT_FOUND");
    if (r.state !== "REVERIFY_REQUIRED" || !r.recommended_by || !r.confirmed_by || r.recommended_by === r.confirmed_by || !r.proposed_ciphertext || u.state !== "CHANGE_REVIEW" || u.version !== r.previous_version + 1 || r.created_at.getTime() <= Date.now() - 7*86400_000) throw new AssuranceError("STATE_CONFLICT");
    const proposal = openProposal(this.secret,r.id,r.previous_version,r.proposed_ciphertext);
    return { u,r,proposal };
  }
  private purpose(id: string, session: string) { return `ic-${identityFingerprint(this.key,"change",`${id}:${session}`).slice(0,26)}`; }
  async sendPhoneOtp(actor: PilotActor, id: string) {
    const { phone, purpose } = await this.tx(async (c) => {
      const { u,r,proposal } = await this.approved(c, actor, id);
      const allowed = (process.env.IDENTITY_CHANGE_PHONE_FIXTURE_HMACS ?? "").split(",").includes(identityFingerprint(this.key,"phone",proposal.mobile));
      if (r.kind !== "PHONE" || !allowed || process.env.NODE_ENV !== "production" || process.env.IDENTITY_CHANGE_SMS_CONFIRMATION !== "owner-approved-fixtures-only" || process.env.NODE_TLS_REJECT_UNAUTHORIZED === "0" || process.env.OTP_PROVIDER !== "melipayamak") throw new AssuranceError("SCOPE_INVALID");
      if (r.otp_reserved_at && r.otp_reserved_at.getTime() > Date.now() - 120_000) throw new PilotError("BUDGET_LIMIT");
      if ((await c.query("SELECT 1 FROM users WHERE phone=$1", [proposal.mobile])).rowCount) throw new AssuranceError("STATE_CONFLICT");
      await c.query("UPDATE identity_change_requests SET otp_reserved_at=now(),otp_session_id=$2 WHERE id=$1", [r.id,u.session_id]);
      return { phone: proposal.mobile, purpose: this.purpose(id,u.session_id) };
    });
    if (!(await identityTargetAttested(process.env))) return { status: "PROVIDER_UNAVAILABLE" };
    const code = String(randomInt(100000,1000000));
    const challenge = await createOtpChallenge({ phone, code, purpose });
    const sent = await new MelipayamakProvider().sendOTP(phone,code,true);
    const accepted = sent.success && await recordAcceptedIdentitySms(this.pool,challenge.id);
    if (!accepted) await invalidateActiveOtpChallenges({ phone,purpose });
    return { status: accepted ? "IN_PROGRESS" : "PROVIDER_UNAVAILABLE" };
  }
  async reverify(actor: PilotActor, id: string, idem: string, otp?: string) {
    const reserve = await this.tx(async (c) => {
      const { u,r,proposal } = await this.approved(c, actor, id);
      const prior = (await c.query("SELECT id,scope,status,session_id FROM identity_verification_cases WHERE user_id=$1 AND idempotency_key=$2", [actor.id,idem])).rows[0];
      const scope = `change:${id}`;
      if (prior) {
        if (prior.scope !== scope || prior.session_id !== u.session_id) throw new PilotError("REQUEST_KEY_REUSED");
        return { ...u,r,proposal,caseId: prior.id as string, replay: prior.status as string };
      }
      const deps = await dependencies(c,actor.id);
      if (deps.kiv || deps.settlements || deps.qualifications || deps.payments) throw new AssuranceError("STATE_CONFLICT");
      await c.query("UPDATE identity_verification_cases SET status='PROVIDER_UNAVAILABLE',finished_at=now() WHERE user_id=$1 AND scope=$2 AND status='PENDING' AND created_at<now()-interval '2 minutes'", [actor.id,scope]);
      if ((await c.query("SELECT 1 FROM identity_verification_cases WHERE user_id=$1 AND scope=$2 AND status='PENDING'",[actor.id,scope])).rowCount) throw new AssuranceError("STATE_CONFLICT");
      await c.query("SELECT pg_advisory_xact_lock(2356123,1)");
      await c.query("DELETE FROM identity_attempt_budget WHERE reserved_at<now()-interval '48 hours'");
      const { rows: [limit] } = await c.query(`SELECT (SELECT count(*)::int FROM identity_attempt_budget WHERE reserved_at>now()-interval '24 hours') n,
        (SELECT count(*)::int FROM identity_verification_cases WHERE user_id=$1 AND scope=$2 AND created_at>now()-interval '24 hours') u`, [actor.id,scope]);
      if (limit.n>=20 || limit.u>=3) throw new PilotError("BUDGET_LIMIT");
      const caseId = randomUUID();
      await c.query("INSERT INTO identity_attempt_budget(id) VALUES($1)", [randomUUID()]);
      await c.query(`INSERT INTO identity_verification_cases(id,user_id,profile_version,idempotency_key,claim_fingerprint,policy_version,consent_version,status,scope,session_id)
        VALUES($1,$2,$3,$4,$5,$6,$7,'PENDING',$8,$9)`, [caseId, actor.id, u.version, idem, identityClaimFingerprint(this.key,proposal), IDENTITY_POLICY, changeConsent, scope, u.session_id]);
      await c.query("INSERT INTO identity_audit_logs(user_id,case_id,change_id,event) VALUES($1,$2,$3,'CHANGE_REPROOF_RESERVED')", [actor.id,caseId,id]);
      return { ...u,r,proposal,caseId,replay: null };
    });
    const { r,proposal,caseId } = reserve;
    if (reserve.replay) return { caseId,status: reserve.replay };
    const complete = async (status: string, apply = false) => this.tx(async (c) => {
      const check = await this.approved(c,actor,id);
      if (check.u.session_id !== reserve.session_id || check.r.review_epoch !== r.review_epoch || !(await c.query("SELECT 1 FROM identity_verification_cases WHERE id=$1 AND status='PENDING' AND created_at>now()-make_interval(secs=>$2)",[caseId,windowSeconds])).rowCount) return { caseId,status: "CANCELLED" };
      if (apply) {
        const deps = await dependencies(c,actor.id);
        const national = identityFingerprint(this.key,"national",proposal.nationalCode);
        await c.query("SELECT pg_advisory_xact_lock(hashtextextended($1,2356123))",[national]);
        const conflict = (await c.query("SELECT 1 FROM identity_profiles WHERE national_fingerprint=$1 AND user_id<>$2", [national,actor.id])).rowCount;
        if (conflict || deps.kiv || deps.payments || deps.qualifications || deps.settlements || (r.kind === "PHONE" && (await c.query("SELECT 1 FROM users WHERE phone=$1 AND id<>$2",[proposal.mobile,actor.id])).rowCount)) {
          status = "MANUAL_REVIEW";
        } else {
          if (r.kind === "PHONE") await c.query("UPDATE users SET phone=$2,phone_verified_at=NULL,otp_code=NULL,otp_expires_at=NULL,refresh_token=NULL,updated_at=now() WHERE id=$1", [actor.id,proposal.mobile]);
          await c.query("UPDATE identity_profiles SET state='UNVERIFIED',national_fingerprint=$2,phone_fingerprint=$3,claim_fingerprint=$4,verified_at=NULL,expires_at=NULL WHERE user_id=$1", [actor.id,national,identityFingerprint(this.key,"phone",proposal.mobile),identityClaimFingerprint(this.key,proposal)]);
          await c.query("UPDATE sessions SET revoked_at=now() WHERE user_id=$1 AND revoked_at IS NULL", [actor.id]);
          await c.query("UPDATE identity_change_requests SET state='APPLIED',proposed_ciphertext=NULL,decided_at=now() WHERE id=$1", [id]);
        }
      }
      // 0053 phone trigger cancels all pending cases; this one was consumed
      // by the same protected update, so finalize it in the same transaction.
      await c.query("UPDATE identity_verification_cases SET status=$2,finished_at=now() WHERE id=$1", [caseId,status]);
      await c.query("INSERT INTO identity_audit_logs(user_id,case_id,change_id,event) VALUES($1,$2,$3,$4)",[actor.id,caseId,id,`CHANGE_PROOF_${status}`]);
      return { caseId,status,level: 0 };
    });
    if (r.kind === "PHONE") {
      if (!otp || r.otp_session_id !== reserve.session_id || !r.otp_reserved_at) return complete("INCOMPLETE");
      const purpose = this.purpose(id,reserve.session_id);
      const proof = await verifyOtpChallenge({phone:proposal.mobile,code:otp,purpose});
      if (!proof.valid || !proof.challengeId || !(await consumeAcceptedChangeSms(this.pool,proof.challengeId,proposal.mobile,purpose))) return complete("INCOMPLETE");
    }
    for (const step of ["shahkar","person"] as const) {
      const live = await this.tx(async (c) => {
        const current = await this.approved(c,actor,id);
        if (current.u.session_id !== reserve.session_id || current.r.review_epoch !== r.review_epoch) return false;
        await c.query("INSERT INTO identity_verification_steps(case_id,step,source,status,reason) VALUES($1,$2,'unavailable','PENDING','DISPATCH_RESERVED')",[caseId,step]);
        await c.query("INSERT INTO identity_provider_requests(case_id,step) VALUES($1,$2)",[caseId,step]);
        return true;
      });
      if (!live) return {caseId,status:"CANCELLED"};
      const e = step === "shahkar" ? await this.provider.verifyMobileOwnership(proposal) : await this.provider.fetchIdentityInformation(proposal);
      const ok = e.source === "apiir-live" && e.status === "VERIFIED" && e.httpStatus === 200;
      const status = !ok && e.status === "VERIFIED" ? "INCOMPLETE" : e.status;
      await this.tx(async (c) => {
        await c.query("UPDATE identity_verification_steps SET status=$3,source=$4,reason=$5,checked_at=now() WHERE case_id=$1 AND step=$2",[caseId,step,status,e.source,e.reason]);
        await c.query("INSERT INTO identity_provider_results(case_id,step,http_status,latency_ms) VALUES($1,$2,$3,$4)",[caseId,step,e.httpStatus??null,e.latencyMs??null]);
      });
      if (!ok) return complete(status);
    }
    // This is the proof of change, not a global identity grant. All sessions
    // are revoked and the actor must complete Basic against the new fields.
    return complete("VERIFIED",true);
  }
}
