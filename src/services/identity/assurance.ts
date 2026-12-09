import { randomUUID } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import { IDENTITY_POLICY, canonicalIban, canonicalMobile, result, type AssuranceKind, type Evidence, type IdentityClaim, type IdentityStatus, type IdentitySubject } from "@/core/identity/domain";
import { openIdentityData,sealIdentityData } from "./sealed";
import { identityTransaction } from "./transactions";
import { resolveRiskForSlug } from "./risk-scope";
import { identityClaimFingerprint, identityFingerprint } from "./otp-proof";
import { freshOtp, PilotError, type PilotActor } from "./pilot";
import { apiIrVideoContract, type IdentityProvider, type Thresholds } from "./apiir";

export const ASSURANCE_CONSENT = "identity-assurance-purpose-v1";
export const VIDEO_CONSENT = "identity-video-transient-v1";
const lease = 300;
const clipLimit = Math.floor(apiIrVideoContract.maxEncodedBytes / 4) * 3;
export type Purpose = "ONBOARDING" | "CONTRACT" | "JOINT_SIGNATURE";
export type ReviewReason = "SCOPE" | "EVIDENCE" | "OWNERSHIP" | "SECURITY" | "IDENTITY" | "INCOMPLETE" | "OTHER";
type Kind = Exclude<AssuranceKind, "BASIC">;
type Step = "phrase" | "video" | "license" | "medical" | "company" | "members" | "notices" | "authority" | "iban" | "iban_info";
type Context = { session_id: string; version: number; claim_fingerprint: string; subject: IdentitySubject };
type Case = { id: string; user_id: string; status: IdentityStatus; scope: string; kind: Kind; profile_version: number; session_id: string; claim_fingerprint: string; valid_until: Date | null };
export type ScopeInput =
  | { kind: "PROFESSIONAL"; service: string; credential: "LICENSE" | "MEDICAL" | "DOCUMENT"; code?: string; documentId?: string }
  | { kind: "BUSINESS"; company: string; purpose: Purpose }
  | { kind: "SETTLEMENT"; cardId: string; owner: "PERSON" | "BUSINESS" };
export class AssuranceError extends Error {
  constructor(readonly code: "BASIC_REQUIRED" | "NOT_FOUND" | "SCOPE_INVALID" | "CLIP_REPLAYED" | "STATE_CONFLICT" | "STEP_UP_REQUIRED" | "CONSENT_REQUIRED") { super(code); }
}
const accepted = (e: Evidence) => e.source === "apiir-live" && e.status === "VERIFIED" && e.httpStatus === 200;
const safe = (e: Evidence): Evidence => e.source === "synthetic" && e.status === "VERIFIED" ? { ...e, phrase: undefined, status: "INCOMPLETE", reason: "SYNTHETIC_NOT_AUTHORITY" } : e;
const terminal = (status: IdentityStatus) => !["VERIFIED", "MANUAL_REVIEW"].includes(status);

export function parseVideoClip(base64: string, mime: string): Buffer | null {
  if (!base64 || base64.length > apiIrVideoContract.maxEncodedBytes || base64.length % 4 || !/^[A-Za-z0-9+/]+={0,2}$/.test(base64)) return null;
  const bytes = Buffer.from(base64, "base64");
  if (bytes.length < 24 || bytes.length > clipLimit || bytes.toString("base64") !== base64) return null;
  // Container signature is only input validation. The Provider must validate decoding and liveness.
  if (mime === "video/webm" && bytes.subarray(0, 4).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3])) && bytes.subarray(4, 128).includes(Buffer.from("webm"))) return bytes;
  if (mime === "video/mp4" && bytes.toString("ascii", 4, 8) === "ftyp" && bytes.readUInt32BE(0) >= 16 && bytes.readUInt32BE(0) <= bytes.length) return bytes;
  return null;
}

export class IdentityAssurance {
  constructor(private readonly pool: Pool, private readonly key: Buffer, private readonly provider: IdentityProvider, private readonly jobKey?: Buffer) {}
  private tx<T>(fn: (c: PoolClient) => Promise<T>) { return identityTransaction(this.pool, fn); }
  private async context(c: PoolClient, actor: PilotActor, claim?: IdentityClaim, requireOtp = true): Promise<Context> {
    const { rows: [row] } = await c.query<{ session_id: string; version: number; phone: string; phone_fingerprint: string; profile_phone: string; issued_at: Date | null; claim_fingerprint: string }>(`SELECT s.id AS session_id, p.version, u.phone, o.phone_fingerprint, p.phone_fingerprint AS profile_phone, CASE WHEN o.live_delivery THEN o.issued_at END AS issued_at,p.claim_fingerprint
      FROM users u JOIN sessions s ON s.user_id=u.id AND s.token_hash=$2 AND s.revoked_at IS NULL AND s.expires_at>now()
      JOIN identity_profiles p ON p.user_id=u.id LEFT JOIN identity_otp_session_proofs o ON o.session_id=s.id
      WHERE u.id=$1 AND u.is_active AND u.is_verified AND u.deleted_at IS NULL AND u.suspended_at IS NULL AND u.role='specialist'
        AND p.state='VERIFIED' AND p.policy_version=$3 AND p.expires_at>now() FOR UPDATE OF u,p`, [actor.id, actor.tokenHash, IDENTITY_POLICY]);
    const phone = row && canonicalMobile(row.phone);
    if (!row || !phone || row.profile_phone !== identityFingerprint(this.key, "phone", phone)) throw new AssuranceError("BASIC_REQUIRED");
    if (requireOtp && !freshOtp(row, Date.now(), this.key)) throw new PilotError("FRESH_OTP_REQUIRED");
    const subject = { ...claim, mobile: phone } as IdentitySubject;
    if (claim && identityClaimFingerprint(this.key, subject) !== row.claim_fingerprint) throw new AssuranceError("BASIC_REQUIRED");
    return { ...row, subject };
  }
  private async finish(c: PoolClient, row: Case, status: IdentityStatus, reason: string) {
    await c.query(`UPDATE identity_verification_cases SET status=$2,finished_at=now(),valid_until=CASE WHEN $2='VERIFIED' THEN least(now()+interval '7 days',(SELECT expires_at FROM identity_profiles WHERE user_id=$3)) ELSE NULL END WHERE id=$1 AND status='PENDING'`, [row.id, status, row.user_id]);
    await c.query("INSERT INTO identity_audit_logs(user_id,event,case_id) VALUES($1,$2,$3)", [row.user_id, reason, row.id]);
    return { caseId: row.id, status };
  }
  private async business(row: Case, company: string, nationalCode: string) {
    let e = await this.dispatch(row, "company", () => this.provider.verifyBusinessIdentity(company));
    if (!terminal(e.status)) e = await this.dispatch(row, "authority", () => this.provider.verifyCompanyAuthority(company, nationalCode));
    if (!terminal(e.status)) e = await this.dispatch(row, "notices", () => this.provider.getCompanyNotices(company));
    if (!terminal(e.status)) e = await this.dispatch(row, "members", () => this.provider.getCompanyMembers(company));
    if (!terminal(e.status)) e = result("MANUAL_REVIEW", "BUSINESS_SCOPE_REVIEW");
    return this.tx(async (c) => (await this.current(c,row)).rowCount ? this.finish(c,row,e.status,`BUSINESS_${e.status}`) : {caseId:row.id,status:"CANCELLED" as const});
  }
  async workOneBusiness() {
    if (!this.jobKey) throw new AssuranceError("STATE_CONFLICT");
    const job = await this.tx(async (c) => {
      const { rows:[row] } = await c.query<Case & { job_ciphertext:Buffer }>(`SELECT v.* FROM identity_verification_cases v JOIN users u ON u.id=v.user_id AND u.role='specialist' WHERE v.kind='BUSINESS' AND v.status='PENDING'
        AND v.job_ciphertext IS NOT NULL AND v.job_claimed_at IS NULL AND v.created_at>now()-interval '2 minutes' ORDER BY v.created_at,v.id FOR UPDATE OF v SKIP LOCKED LIMIT 1`);
      if (!row) return null;
      await c.query("UPDATE identity_verification_cases SET job_claimed_at=now(),job_ciphertext=NULL WHERE id=$1",[row.id]);
      await c.query("INSERT INTO identity_audit_logs(user_id,event,case_id) VALUES($1,'BUSINESS_JOB_CLAIMED',$2)",[row.user_id,row.id]);
      return row;
    });
    if (!job) return null;
    try {
      const data=openIdentityData<{company:string;nationalCode:string}>(this.jobKey,`job:${job.id}:${job.profile_version}`,job.job_ciphertext);
      return await this.business(job,data.company,data.nationalCode);
    } catch {
      return this.tx(async(c)=>(await this.current(c,job)).rowCount ? this.finish(c,job,"PROVIDER_UNAVAILABLE","BUSINESS_JOB_UNCERTAIN") : {caseId:job.id,status:"CANCELLED" as const});
    } finally { job.job_ciphertext.fill(0); }
  }
  async cleanupAbandoned() {
    const share=await this.pool.query(`WITH stale AS (UPDATE identity_verification_cases SET job_ciphertext=NULL,
      status=CASE WHEN status='PENDING' THEN 'PROVIDER_UNAVAILABLE' ELSE status END,finished_at=coalesce(finished_at,now())
      WHERE kind='BUSINESS' AND ((job_ciphertext IS NOT NULL AND (status<>'PENDING' OR created_at<=now()-interval '2 minutes')) OR
        (status='PENDING' AND job_claimed_at IS NOT NULL AND created_at<=now()-interval '5 minutes')) RETURNING id,user_id)
      INSERT INTO identity_audit_logs(user_id,case_id,event) SELECT user_id,id,'BUSINESS_JOB_EXPIRED' FROM stale`);
    const changes=await this.pool.query(`UPDATE identity_change_requests SET proposed_ciphertext=NULL WHERE proposed_ciphertext IS NOT NULL AND created_at<=now()-interval '7 days'`);
    return {jobs:share.rowCount??0,proposals:changes.rowCount??0};
  }
  private async reserve(c: PoolClient, actor: PilotActor, ctx: Context, kind: Kind, scope: string, idem: string, consent: string): Promise<{ row: Case; created: boolean }> {
    await c.query(`WITH stale AS (UPDATE identity_verification_cases SET status='EXPIRED',finished_at=now()
      WHERE user_id=$1 AND kind<>'BASIC' AND status='PENDING' AND (created_at < now()-make_interval(secs=>$2) OR id IN (SELECT case_id FROM biometric_verification_sessions WHERE consumed_at IS NULL AND expires_at<=now())) RETURNING id)
      INSERT INTO identity_audit_logs(user_id,event,case_id) SELECT $1,'ASSURANCE_LEASE_EXPIRED',id FROM stale`, [actor.id, lease]);
    const prior = (await c.query<Case>(`SELECT * FROM identity_verification_cases WHERE user_id=$1 AND idempotency_key=$2`, [actor.id, idem])).rows[0];
    if (prior) {
      if (prior.kind !== kind || prior.scope !== scope || prior.profile_version !== ctx.version || prior.session_id !== ctx.session_id) throw new PilotError("REQUEST_KEY_REUSED");
      return { row: prior, created: false };
    }
    const same = (await c.query<Case>(`SELECT * FROM identity_verification_cases WHERE user_id=$1 AND kind=$2 AND scope=$3 AND profile_version=$4
      AND (status='PENDING' OR (status='VERIFIED' AND valid_until>now())) ORDER BY created_at DESC LIMIT 1`, [actor.id, kind, scope, ctx.version])).rows[0];
    if (same) return { row: same, created: false };
    await c.query("SELECT pg_advisory_xact_lock(2356123,1)");
    await c.query("DELETE FROM identity_attempt_budget WHERE reserved_at < now()-interval '48 hours'");
    const counts = (await c.query<{ n: number; u: number }>(`SELECT (SELECT count(*)::int FROM identity_attempt_budget WHERE reserved_at>now()-interval '24 hours') n,
      (SELECT count(*)::int FROM identity_verification_cases WHERE user_id=$1 AND kind=$2 AND created_at>now()-interval '24 hours') u`, [actor.id, kind])).rows[0];
    if (counts.n >= 20 || counts.u >= 3) throw new PilotError("BUDGET_LIMIT");
    const id = randomUUID();
    await c.query("INSERT INTO identity_attempt_budget(id) VALUES($1)", [randomUUID()]);
    const { rows: [row] } = await c.query<Case>(`INSERT INTO identity_verification_cases(id,user_id,profile_version,idempotency_key,claim_fingerprint,policy_version,consent_version,status,kind,scope,session_id)
      VALUES($1,$2,$3,$4,$5,$6,$7,'PENDING',$8,$9,$10) RETURNING *`, [id, actor.id, ctx.version, idem, ctx.claim_fingerprint, IDENTITY_POLICY, consent, kind, scope, ctx.session_id]);
    await c.query("INSERT INTO identity_audit_logs(user_id,event,case_id) VALUES($1,'ASSURANCE_CONSENTED', $2)", [actor.id, id]);
    return { row, created: true };
  }
  private current(c: PoolClient, row: Case) {
    return c.query(`SELECT 1 FROM identity_verification_cases v JOIN identity_profiles p ON p.user_id=v.user_id
      JOIN users u ON u.id=p.user_id JOIN sessions s ON s.id=v.session_id AND s.user_id=u.id
      WHERE v.id=$1 AND v.status='PENDING' AND v.created_at>now()-make_interval(secs=>$2) AND p.version=v.profile_version AND p.state='VERIFIED'
        AND p.expires_at>now() AND p.policy_version=v.policy_version AND p.claim_fingerprint=v.claim_fingerprint
        AND u.is_active AND u.is_verified AND u.deleted_at IS NULL AND u.suspended_at IS NULL AND u.role='specialist'
        AND s.revoked_at IS NULL AND s.expires_at>now() FOR UPDATE OF u,p,v`, [row.id, lease]);
  }
  private async dispatch(row: Case, step: Step, call: () => Promise<Evidence>): Promise<Evidence> {
    const reserved = await this.tx(async (c) => {
      if (!(await this.current(c, row)).rowCount) return false;
      const inserted = await c.query(`INSERT INTO identity_verification_steps(case_id,step,source,status,reason) VALUES($1,$2,'unavailable','PENDING','DISPATCH_RESERVED') ON CONFLICT DO NOTHING`, [row.id, step]);
      if (!inserted.rowCount) return false;
      await c.query("INSERT INTO identity_provider_requests(case_id,step) VALUES($1,$2)", [row.id, step]);
      return true;
    });
    if (!reserved) return result("CANCELLED", "CASE_NOT_CURRENT");
    const e = safe(await call());
    const written = await this.tx(async (c) => {
      if (!(await this.current(c, row)).rowCount) return false;
      await c.query("UPDATE identity_verification_steps SET source=$3,status=$4,reason=$5,checked_at=now() WHERE case_id=$1 AND step=$2", [row.id, step, e.source, e.status, e.reason]);
      await c.query(`INSERT INTO identity_provider_results(case_id,step,http_status,latency_ms,matching,liveness,speech) VALUES($1,$2,$3,$4,$5,$6,$7)`,
        [row.id, step, e.httpStatus ?? null, e.latencyMs ?? null, e.scores?.matching ?? null, e.scores?.liveness ?? null, e.scores?.speech ?? null]);
      return true;
    });
    return written ? e : result("CANCELLED", "CASE_NOT_CURRENT");
  }
  async run(actor: PilotActor, claim: IdentityClaim, idem: string, input: ScopeInput, usePro: boolean) {
    if(input.kind === "BUSINESS" && !this.jobKey) throw new AssuranceError("STATE_CONFLICT");
    const start = await this.tx(async (c) => {
      const ctx = await this.context(c, actor, claim);
      let iban: string | null = null;
      let scope: string;
      if (input.kind === "PROFESSIONAL") {
        // DB-authoritative service scope check (seeded OR admin-created):
        // the service row must exist, the whole tree must be active, and the
        // service must be risk-classified (seeded rule or an explicit admin
        // override — the same precedence as the catalog everywhere else).
        const svcRows = await c.query<{ id: string; slug: string }>(
          `SELECT s.id, s.slug FROM services s
           JOIN categories sub ON sub.id = s.category_id
           LEFT JOIN categories top ON top.id = sub.parent_id
           WHERE (s.slug = $1 OR s.id = $1) AND s.is_active AND sub.is_active AND (top.id IS NULL OR top.is_active)
           LIMIT 1`,
          [input.service]
        );
        const svc = svcRows.rows[0];
        const classified = !!svc && !!(await resolveRiskForSlug(c, svc.slug));
        if (!svc || !classified || (input.credential === "DOCUMENT" && !input.documentId)) throw new AssuranceError("SCOPE_INVALID");
        const specialist = (await c.query("SELECT 1 FROM specialist_profiles WHERE user_id=$1", [actor.id])).rowCount;
        if (!specialist) throw new AssuranceError("SCOPE_INVALID");
        // The document must be evidence that can actually support the claim:
        // approved and unexpired — the same rule the reviewer applies when
        // deciding ACCEPT_DOCUMENT (see review.ts), so a case can never be
        // opened against evidence that is dead on arrival.
        if (input.documentId && !(await c.query(`SELECT 1 FROM verification_documents d JOIN specialist_profiles p ON d.specialist_id=p.id
           JOIN stored_files f ON d.file_url='/api/files/'||f.id::text AND f.owner_user_id=p.user_id AND f.visibility='private' AND f.bucket='documents'
           WHERE d.id=$1 AND p.user_id=$2 AND d.status='approved' AND (d.expires_at IS NULL OR d.expires_at>now()) AND d.document_type IN ('license','certificate','business','portfolio')`, [input.documentId, actor.id])).rowCount) throw new AssuranceError("NOT_FOUND");
        scope = identityFingerprint(this.key, "scope", JSON.stringify([input.service, input.credential, input.code ?? null, input.documentId ?? null]));
      } else if (input.kind === "BUSINESS") {
        scope = identityFingerprint(this.key, "scope", `${input.company}:${input.purpose}`);
      } else {
        const card = (await c.query<{ iban: string; destination_revision:number }>(`SELECT b.iban,b.destination_revision FROM specialist_bank_cards b JOIN specialist_profiles p ON p.id=b.specialist_id WHERE b.id=$1 AND p.user_id=$2 FOR SHARE OF b`, [input.cardId, actor.id])).rows[0];
        iban = card && canonicalIban(card.iban);
        if (!iban) throw new AssuranceError("NOT_FOUND");
        scope = identityFingerprint(this.key, "scope", `${input.cardId.toLowerCase()}:${iban}:${input.owner}:${card.destination_revision}`);
      }
      const { row, created } = await this.reserve(c, actor, ctx, input.kind, scope, idem, ASSURANCE_CONSENT);
      if (created) {
        if (input.kind === "PROFESSIONAL") await c.query("INSERT INTO professional_credentials VALUES($1,$2,$3,$4)", [row.id, input.service, input.documentId ?? null, input.credential]);
        else if (input.kind === "BUSINESS") {
          await c.query("INSERT INTO business_verifications VALUES($1,$2,$3)", [row.id, identityFingerprint(this.key, "scope", input.company), input.purpose]);
          await c.query("UPDATE identity_verification_cases SET job_ciphertext=$2 WHERE id=$1",[row.id,sealIdentityData(this.jobKey!,`job:${row.id}:${row.profile_version}`,{company:input.company,nationalCode:ctx.subject.nationalCode})]);
        }
        else await c.query("INSERT INTO settlement_account_verifications VALUES($1,$2,$3,$4)", [row.id, input.cardId, identityFingerprint(this.key, "iban", iban!), input.owner]);
      }
      return { row, created, subject: ctx.subject, iban };
    });
    const { row, subject, iban } = start;
    if (!start.created) return { caseId: row.id, status: row.status === "VERIFIED" && (!row.valid_until || row.valid_until.getTime() <= Date.now()) ? "EXPIRED" : row.status };
    let e: Evidence = result("MANUAL_REVIEW", "DOCUMENT_REVIEW_REQUIRED");
    if (input.kind === "PROFESSIONAL" && input.credential !== "DOCUMENT") {
      e = input.credential === "LICENSE" ? await this.dispatch(row, "license", () => this.provider.verifyProfessionalLicense(claim, input.code!)) : await this.dispatch(row, "medical", () => this.provider.verifyMedicalLicense(claim, input.code!));
      if (e.status === "VERIFIED") e = result("MANUAL_REVIEW", "PROFESSIONAL_SCOPE_REVIEW");
    } else if (input.kind === "BUSINESS") {
      return {caseId:row.id,status:"PENDING" as const};
    } else if (input.kind === "SETTLEMENT" && input.owner === "PERSON") {
      e = await this.dispatch(row, "iban", () => this.provider.verifySettlementAccount(subject, iban!, usePro));
      if (accepted(e)) e = await this.dispatch(row, "iban_info", () => this.provider.getSettlementAccountInfo(iban!));
      if (!accepted(e) && e.status === "VERIFIED") e = result("INCOMPLETE", "SETTLEMENT_EVIDENCE_UNTRUSTED");
    }
    return this.tx(async (c) => (await this.current(c, row)).rowCount ? this.finish(c, row, e.status, `ASSURANCE_${e.status}`) : { caseId: row.id, status: "CANCELLED" as const });
  }
  async openVideo(actor: PilotActor, claim: IdentityClaim, idem: string, thresholds: Thresholds) {
    const { row, created } = await this.tx(async (c) => {
      const ctx = await this.context(c, actor, claim);
      const res = await this.reserve(c, actor, ctx, "VIDEO", JSON.stringify(thresholds), idem, VIDEO_CONSENT);
      if (res.created) await c.query("INSERT INTO biometric_verification_sessions(case_id,expires_at,thresholds) VALUES($1,now()+interval '3 minutes',$2)", [res.row.id, JSON.stringify(thresholds)]);
      return res;
    });
    if (!created) return { caseId: row.id, status: row.status === "VERIFIED" && (!row.valid_until || row.valid_until.getTime()<=Date.now()) ? "EXPIRED" : row.status };
    const e = await this.dispatch(row, "phrase", () => this.provider.issueVideoPhrase());
    return this.tx(async (c) => {
      if (!(await this.current(c, row)).rowCount) return { caseId: row.id, status: "CANCELLED" as const };
      if (!accepted(e) || !e.phrase) return this.finish(c, row, e.status === "VERIFIED" ? "INCOMPLETE" : e.status, "VIDEO_PHRASE_UNAVAILABLE");
      const updated = await c.query("UPDATE biometric_verification_sessions SET phrase_fingerprint=$2 WHERE case_id=$1 AND expires_at>now() RETURNING expires_at", [row.id, identityFingerprint(this.key, "phrase", `${row.id}:${e.phrase}`)]);
      return updated.rowCount ? { caseId: row.id, status: "IN_PROGRESS" as const, phrase: e.phrase, expiresAt: updated.rows[0].expires_at } : this.finish(c, row, "EXPIRED", "VIDEO_SESSION_EXPIRED");
    });
  }
  async submitVideo(actor: PilotActor, claim: IdentityClaim, caseId: string, phrase: string, serialNumber: string, videoBase64: string, mime: string) {
    const clip = parseVideoClip(videoBase64, mime);
    if (!clip) throw new AssuranceError("SCOPE_INVALID");
    const clipHash = identityFingerprint(this.key, "clip", videoBase64);
    clip.fill(0);
    const prep = await this.tx(async (c) => {
      const ctx = await this.context(c, actor, claim);
      const { rows: [row] } = await c.query<Case & { expires_at: Date; consumed_at: Date | null; thresholds: Thresholds; phrase_fingerprint: string }>(`SELECT v.*, b.expires_at,b.consumed_at,b.thresholds,b.phrase_fingerprint
        FROM identity_verification_cases v JOIN biometric_verification_sessions b ON b.case_id=v.id WHERE v.id=$1 AND v.user_id=$2 AND v.session_id=$3 AND v.profile_version=$4 FOR UPDATE OF v,b`, [caseId, actor.id, ctx.session_id, ctx.version]);
      if (!row) throw new AssuranceError("NOT_FOUND");
      if (row.status !== "PENDING" || row.consumed_at) return { previous: row.status };
      if (row.expires_at.getTime() <= Date.now()) { await this.finish(c, row, "EXPIRED", "VIDEO_SESSION_EXPIRED"); return { previous: "EXPIRED" as const }; }
      if (row.phrase_fingerprint !== identityFingerprint(this.key, "phrase", `${row.id}:${phrase}`)) throw new AssuranceError("SCOPE_INVALID");
      await c.query("SELECT pg_advisory_xact_lock(hashtextextended($1,95632))", [clipHash]);
      if ((await c.query("SELECT 1 FROM biometric_verification_sessions WHERE clip_fingerprint=$1", [clipHash])).rowCount) throw new AssuranceError("CLIP_REPLAYED");
      await c.query("UPDATE biometric_verification_sessions SET clip_fingerprint=$2,consumed_at=now() WHERE case_id=$1", [row.id, clipHash]);
      return { row };
    });
    if (!prep.row) return { caseId, status: prep.previous };
    const { row } = prep;
    const e = await this.dispatch(row, "video", () => this.provider.verifyVideoIdentity({ nationalCode: claim.nationalCode, birthDate: claim.birthDate, serialNumber, speechText: phrase, videoBase64 }, row.thresholds));
    return this.tx(async (c) => (await this.current(c, row)).rowCount ? this.finish(c, row, accepted(e) ? "VERIFIED" : e.status === "VERIFIED" ? "INCOMPLETE" : e.status, `VIDEO_${e.status}`) : { caseId, status: "CANCELLED" as const });
  }
  async cancelVideo(actor: PilotActor,caseId: string) {
    return this.tx(async(c)=>{
      const ctx=await this.context(c,actor);
      const {rows:[row]}=await c.query<Case>(`SELECT v.* FROM identity_verification_cases v JOIN biometric_verification_sessions b ON b.case_id=v.id
        WHERE v.id=$1 AND v.user_id=$2 AND v.profile_version=$3 AND v.session_id=$4 AND v.status='PENDING' AND b.consumed_at IS NULL FOR UPDATE OF v,b`,[caseId,actor.id,ctx.version,ctx.session_id]);
      if(!row) throw new AssuranceError("NOT_FOUND");
      return this.finish(c,row,"CANCELLED","VIDEO_CANCELLED");
    });
  }
  async choices(actor: PilotActor) {
    const { rows: [choice] } = await this.pool.query(`SELECT
      (SELECT coalesce(jsonb_agg(x),'[]') FROM (SELECT d.id,d.document_type,
        -- Effective status: an expired license/certificate is NOT a usable
        -- document, even if the stored status still reads approved. Mirrors
        -- src/core/trust/documentValidity.ts (approved && expires_at > now).
        CASE WHEN d.status='approved' AND d.expires_at IS NOT NULL AND d.expires_at <= now() THEN 'expired' ELSE d.status END AS status,
        d.expires_at
        FROM verification_documents d
        JOIN stored_files f ON f.owner_user_id=p.user_id AND f.bucket='documents' AND f.visibility='private' AND d.file_url='/api/files/'||f.id::text
        WHERE d.specialist_id=p.id AND d.document_type IN ('license','certificate','business','portfolio') ORDER BY d.submitted_at DESC LIMIT 30) x) documents,
      (SELECT coalesce(jsonb_agg(x),'[]') FROM (SELECT b.id,b.bank_name,b.masked_pan FROM specialist_bank_cards b WHERE b.specialist_id=p.id ORDER BY b.created_at DESC LIMIT 20) x) cards,
      (SELECT coalesce(jsonb_agg(x),'[]') FROM (SELECT s.id,s.slug,s.name FROM specialist_services ss JOIN services s ON s.id=ss.service_id
        WHERE ss.specialist_id=p.id AND ss.is_active=true AND s.is_active ORDER BY s.name) x) services
      FROM specialist_profiles p WHERE p.user_id=$1`,[actor.id]);
    return choice ?? { documents:[],cards:[],services:[] };
  }
  async list(actor: PilotActor) {
    const { rows } = await this.pool.query(`SELECT v.id,v.kind,v.created_at,v.valid_until,pc.service_slug,pc.credential_type,
      CASE WHEN v.status='PENDING' AND (v.created_at<now()-interval '5 minutes' OR (bs.consumed_at IS NULL AND bs.expires_at<=now())) THEN 'EXPIRED'
        WHEN v.status='VERIFIED' AND (v.valid_until<=now() OR p.version<>v.profile_version OR p.state<>'VERIFIED' OR p.expires_at IS NULL OR p.expires_at<=now()) THEN 'EXPIRED' ELSE v.status END status,
      (SELECT decision FROM identity_review_decisions d WHERE d.case_id=v.id ORDER BY d.id DESC LIMIT 1) AS decision,
      (SELECT reason FROM identity_review_decisions d WHERE d.case_id=v.id ORDER BY d.id DESC LIMIT 1) AS decision_reason
      FROM identity_verification_cases v JOIN identity_profiles p ON p.user_id=v.user_id LEFT JOIN professional_credentials pc ON pc.case_id=v.id LEFT JOIN biometric_verification_sessions bs ON bs.case_id=v.id WHERE v.user_id=$1 AND v.kind<>'BASIC'
      ORDER BY v.created_at DESC LIMIT 25`, [actor.id]);
    return rows;
  }
}
