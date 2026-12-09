import { randomUUID } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import { IDENTITY_CONSENT, IDENTITY_POLICY, achievedLevel, canonicalMobile, trustedPass, result,
  type BasicStep, type Evidence, type IdentityClaim, type IdentityStatus } from "@/core/identity/domain";
import type { IdentityProvider } from "./apiir";
import { identityClaimFingerprint, identityFingerprint } from "./otp-proof";

const attemptSeconds = 120;
const otpProofSeconds = 10 * 60;
export type PilotActor = { id: string; tokenHash: string };
export type ChangeKind = "PHONE" | "NATIONAL_CODE";
export type PilotCase = { id: string; status: IdentityStatus; claim_fingerprint: string; profile_version: number; kind: string; scope: string; session_id: string | null; created_at: Date };
type PilotProfile = { version: number; state: "UNVERIFIED" | "VERIFIED" | "CHANGE_REVIEW"; phone_fingerprint: string | null;
  national_fingerprint: string | null; claim_fingerprint: string | null; policy_version: string | null; expires_at: Date | null; verified_at: Date | null };
type Account = { identity_role_epoch: number; session_id: string; phone: string; phone_fingerprint: string | null; issued_at: Date | null };
type JobSubjectLock = { invoiceId: string; sessionId: string; roleEpoch: number; profileVersion: number };
export class PilotError extends Error {
  constructor(readonly code: "ACCOUNT_REQUIRED" | "FRESH_OTP_REQUIRED" | "REQUEST_KEY_REUSED" | "CHANGE_REVIEW" | "BUDGET_LIMIT" | "NO_IDENTITY_TO_CHANGE") { super(code); }
}

export function freshOtp(account: Pick<Account,"phone" | "phone_fingerprint" | "issued_at">, now: number, key: Buffer): boolean {
  const proved = account.issued_at?.getTime();
  return proved !== undefined && proved <= now && now - proved < otpProofSeconds * 1000 &&
    account.phone_fingerprint === identityFingerprint(key, "phone", account.phone);
}

export class IdentityPilot {
  constructor(private readonly pool: Pool, private readonly key: Buffer, private readonly provider: IdentityProvider) {}
  private async tx<T>(run: (c: PoolClient) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    let destroy = false;
    try {
      await client.query("BEGIN");
      const value = await run(client);
      await client.query("COMMIT");
      return value;
    } catch (error) {
      try { await client.query("ROLLBACK"); } catch { destroy = true; }
      throw error;
    } finally {
      client.release(destroy);
    }
  }
  private async account(c: PoolClient, actor: PilotActor, jobLock?: JobSubjectLock): Promise<Account | null> {
    if (jobLock) {
      const { rows: [lock] } = await c.query<{ locked: boolean }>(
        "SELECT public.karixo_identity_job_lock_subject($1::uuid,$2,$3,$4,$5) AS locked",
        [jobLock.invoiceId, actor.id, jobLock.sessionId, jobLock.roleEpoch, jobLock.profileVersion]);
      if (lock?.locked !== true) return null;
    }
    const lockClause = jobLock ? "" : " FOR UPDATE OF u";
    const { rows } = await c.query<Account>(`SELECT s.id AS session_id,u.identity_role_epoch,u.phone,p.phone_fingerprint,CASE WHEN p.live_delivery THEN p.issued_at END AS issued_at
      FROM users u JOIN sessions s ON s.user_id=u.id AND s.token_hash=$2 AND s.revoked_at IS NULL AND s.expires_at>now()
      LEFT JOIN identity_otp_session_proofs p ON p.session_id=s.id
      WHERE u.id=$1 AND u.is_active AND u.is_verified AND u.deleted_at IS NULL AND u.suspended_at IS NULL
        AND u.role='specialist'${lockClause}`, [actor.id, actor.tokenHash]);
    return rows[0] ?? null;
  }
  private async profile(c: PoolClient, user: string): Promise<PilotProfile | undefined> {
    return (await c.query<PilotProfile>("SELECT * FROM identity_profiles WHERE user_id=$1 FOR UPDATE", [user])).rows[0];
  }
  private valid(profile: PilotProfile | undefined, mobile: string, now: number): boolean {
    return profile?.state === "VERIFIED" && profile.policy_version === IDENTITY_POLICY && !!profile.expires_at &&
      profile.expires_at.getTime() > now && profile.phone_fingerprint === identityFingerprint(this.key, "phone", mobile);
  }
  private async audit(c: PoolClient, user: string, event: string, id: string | null = null, change: string | null = null) {
    await c.query("INSERT INTO identity_audit_logs(user_id,event,case_id,change_id) VALUES($1,$2,$3,$4)", [user, event, id, change]);
  }
  private async expireStale(c: PoolClient, user: string) {
    const stale = await c.query<{ id: string }>(`UPDATE identity_verification_cases SET status='PROVIDER_UNAVAILABLE',finished_at=now()
      WHERE user_id=$1 AND kind='BASIC' AND scope='' AND status='PENDING' AND created_at <= now()-make_interval(secs => $2) RETURNING id`, [user, attemptSeconds]);
    for (const { id } of stale.rows) await this.audit(c, user, "ATTEMPT_OUTCOME_UNKNOWN", id);
  }
  async status(actor: PilotActor) {
    return this.tx(async (c) => {
      const account = await this.account(c, actor);
      if (!account) throw new PilotError("ACCOUNT_REQUIRED");
      const now = Date.now();
      const profile = await this.profile(c, actor.id);
      const valid = this.valid(profile, account.phone, now);
      const latest = (await c.query<PilotCase>(`SELECT id,status,created_at,profile_version FROM identity_verification_cases
        WHERE user_id=$1 AND kind='BASIC' AND scope='' ORDER BY created_at DESC LIMIT 1`, [actor.id])).rows[0];
      const { rows: steps } = latest ? await c.query<{ step: BasicStep; status: IdentityStatus }>(
        "SELECT step,status FROM identity_verification_steps WHERE case_id=$1 ORDER BY checked_at", [latest.id]) : { rows: [] };
      const status = profile?.state === "CHANGE_REVIEW" ? "MANUAL_REVIEW" : valid ? "VERIFIED" : latest?.status === "VERIFIED" ? "EXPIRED" :
        latest?.status === "PENDING" && now - latest.created_at.getTime() >= attemptSeconds * 1000 ? "PROVIDER_UNAVAILABLE" : latest?.status ?? "NOT_STARTED";
      return { level: valid ? 1 : 0, status, freshOtp: freshOtp(account, now, this.key), canRequestChange: !!profile?.national_fingerprint && profile.state !== "CHANGE_REVIEW",
        lastCheckedAt: profile?.verified_at ?? latest?.created_at ?? null, expiresAt: valid ? profile?.expires_at : null, steps };
    });
  }
  private async step(c: PoolClient, id: string, name: BasicStep, evidence: Evidence) {
    await c.query(`INSERT INTO identity_verification_steps(case_id,step,source,status,reason) VALUES($1,$2,$3,$4,$5)
      ON CONFLICT(case_id,step) DO UPDATE SET source=excluded.source,status=excluded.status,reason=excluded.reason,checked_at=now()`,
    [id, name, evidence.source, evidence.status, evidence.reason]);
  }
  async verify(actor: PilotActor, claim: IdentityClaim, key: string, requiredVersion?: number, requiredRoleEpoch?: number,
    jobLock?: JobSubjectLock): Promise<IdentityStatus> {
    const national = identityFingerprint(this.key, "national", claim.nationalCode);
    const reserved = await this.tx(async (c) => {
      const account = await this.account(c, actor, jobLock);
      if (!account) throw new PilotError("ACCOUNT_REQUIRED");
      const mobile = canonicalMobile(account.phone);
      if (!mobile || !freshOtp(account, Date.now(), this.key)) throw new PilotError("FRESH_OTP_REQUIRED");
      const subject = { ...claim, mobile };
      const fingerprint = identityClaimFingerprint(this.key, subject);
      const phone = identityFingerprint(this.key, "phone", mobile);
      await c.query("INSERT INTO identity_profiles(user_id) VALUES($1) ON CONFLICT(user_id) DO NOTHING", [actor.id]);
      const profile = (await this.profile(c, actor.id))!;
      if (requiredRoleEpoch!==undefined && account.identity_role_epoch!==requiredRoleEpoch) throw new PilotError("ACCOUNT_REQUIRED");
      if (requiredVersion!==undefined && profile.version!==requiredVersion) throw new PilotError("CHANGE_REVIEW");
      await this.expireStale(c, actor.id);
      if (profile.state === "CHANGE_REVIEW" || (profile.national_fingerprint && profile.national_fingerprint !== national) ||
          (profile.phone_fingerprint && profile.phone_fingerprint !== phone) || (profile.claim_fingerprint && profile.claim_fingerprint !== fingerprint)) throw new PilotError("CHANGE_REVIEW");
      const previous = (await c.query<PilotCase>("SELECT * FROM identity_verification_cases WHERE user_id=$1 AND idempotency_key=$2", [actor.id, key])).rows[0];
      if (previous) {
        if (previous.claim_fingerprint !== fingerprint || previous.kind !== "BASIC" || previous.scope !== "" || previous.profile_version !== profile.version || (previous.session_id && previous.session_id !== account.session_id)) throw new PilotError("REQUEST_KEY_REUSED");
        return { status: previous.status === "VERIFIED" && !this.valid(profile, mobile, Date.now()) ? "EXPIRED" as const : previous.status };
      }
      if (profile.claim_fingerprint === fingerprint && this.valid(profile, mobile, Date.now())) return { status: "VERIFIED" as const };
      if ((await c.query("SELECT 1 FROM identity_verification_cases WHERE user_id=$1 AND kind='BASIC' AND scope='' AND status='PENDING'", [actor.id])).rowCount) return { status: "PENDING" as const };
      // Serialize reservations globally for a small, fixed pilot spend ceiling.
      await c.query("SELECT pg_advisory_xact_lock(2356123,1)");
      await c.query("DELETE FROM identity_attempt_budget WHERE reserved_at <= now()-interval '48 hours'");
      const { rows: [limits] } = await c.query<{ per_user: number; total: number }>(`SELECT
        (SELECT count(*)::int FROM identity_attempt_budget WHERE reserved_at > now()-interval '24 hours') AS total,
        (SELECT count(*)::int FROM identity_verification_cases WHERE user_id=$1 AND created_at > now()-interval '24 hours') AS per_user`, [actor.id]);
      if (limits.total >= 20 || limits.per_user >= 3) throw new PilotError("BUDGET_LIMIT");
      const id = randomUUID();
      await c.query("INSERT INTO identity_attempt_budget(id) VALUES($1)", [randomUUID()]);
      await c.query(`INSERT INTO identity_verification_cases(id,user_id,profile_version,idempotency_key,claim_fingerprint,policy_version,consent_version,status,session_id)
        VALUES($1,$2,$3,$4,$5,$6,$7,'PENDING',$8)`, [id, actor.id, profile.version, key, fingerprint, IDENTITY_POLICY, IDENTITY_CONSENT, account.session_id]);
      await this.audit(c, actor.id, "CONSENT_AND_CASE_OPENED", id);
      await this.step(c, id, "otp", result("VERIFIED", "FRESH_ACCOUNT_OTP", "karixo-otp"));
      return { id, subject, fingerprint, phone, version: profile.version, roleEpoch: account.identity_role_epoch };
    });
    if (!reserved.id) return reserved.status;
    const { id, subject, fingerprint, phone, version, roleEpoch } = reserved;
    const active = async (c: PoolClient): Promise<boolean> => {
      const account = await this.account(c, actor, jobLock);
      if (!account || account.identity_role_epoch!==roleEpoch || canonicalMobile(account.phone) !== subject.mobile) return false;
      const profile = await this.profile(c, actor.id);
      return !!profile && profile.version === version && profile.state !== "CHANGE_REVIEW" && !!(await c.query(`SELECT 1 FROM identity_verification_cases
        WHERE id=$1 AND status='PENDING' AND created_at > now()-make_interval(secs => $2)`, [id, attemptSeconds])).rowCount;
    };
    const check = async (step: "shahkar" | "person", call: () => Promise<Evidence>) => {
      if (!await this.tx(async (c) => {
        if (!await active(c)) return false;
        await this.step(c, id, step, result("PENDING", "DISPATCH_RESERVED"));
        await c.query("INSERT INTO identity_provider_requests(case_id,step) VALUES($1,$2)", [id, step]);
        return true;
      })) return result("CANCELLED", "CASE_NO_LONGER_CURRENT");
      const evidence = await call();
      await this.tx(async (c) => {
        // Do not revive a cancelled/deleted case or write a late result.
        if (!await active(c)) return;
        await this.step(c, id, step, evidence.status === "VERIFIED" && evidence.source === "synthetic" ? result("INCOMPLETE", "SYNTHETIC_NOT_AUTHORITY", "synthetic") : evidence);
        await c.query(`INSERT INTO identity_provider_results(case_id,step,http_status,latency_ms)
          VALUES($1,$2,$3,$4)`, [id, step, evidence.httpStatus ?? null, evidence.latencyMs ?? null]);
      });
      return evidence;
    };
    const shahkar = await check("shahkar", () => this.provider.verifyMobileOwnership(subject));
    const person = trustedPass("shahkar", shahkar) ? await check("person", () => this.provider.fetchIdentityInformation(subject)) : undefined;
    return this.tx(async (c): Promise<IdentityStatus> => {
      if (!await active(c)) {
        const closed = await c.query("UPDATE identity_verification_cases SET status='CANCELLED',finished_at=now() WHERE id=$1 AND status='PENDING'",[id]);
        if (closed.rowCount) await this.audit(c,actor.id,"CASE_NO_LONGER_CURRENT",id);
        return "CANCELLED";
      }
      const level = achievedLevel({ otp: result("VERIFIED", "FRESH_ACCOUNT_OTP", "karixo-otp"), shahkar, person }, true);
      let status = person?.status ?? shahkar.status;
      if (level === 1) {
        await c.query("SELECT pg_advisory_xact_lock(hashtextextended($1,2356123))", [national]);
        const used = await c.query("SELECT 1 FROM identity_profiles WHERE national_fingerprint=$1 AND user_id<>$2", [national, actor.id]);
        if (used.rowCount) status = "MANUAL_REVIEW";
        else {
          await c.query(`UPDATE identity_profiles SET national_fingerprint=$2,phone_fingerprint=$3,claim_fingerprint=$4,
            policy_version=$5,state='VERIFIED',verified_at=now(),expires_at=now()+interval '30 days' WHERE user_id=$1`, [actor.id, national, phone, fingerprint, IDENTITY_POLICY]);
          status = "VERIFIED";
        }
      } else if (status === "VERIFIED" || status === "PENDING") status = "INCOMPLETE";
      await c.query("UPDATE identity_verification_cases SET status=$2,finished_at=now() WHERE id=$1", [id, status]);
      await this.audit(c, actor.id, `CASE_${status}`, id);
      return status;
    });
  }
  async requestChange(actor: PilotActor, kind: ChangeKind): Promise<void> {
    await this.tx(async (c) => {
      const account = await this.account(c, actor);
      if (!account) throw new PilotError("ACCOUNT_REQUIRED");
      if (!freshOtp(account, Date.now(), this.key)) throw new PilotError("FRESH_OTP_REQUIRED");
      const profile = await this.profile(c, actor.id);
      if (profile?.state === "CHANGE_REVIEW") throw new PilotError("CHANGE_REVIEW");
      if (!profile?.national_fingerprint) throw new PilotError("NO_IDENTITY_TO_CHANGE");
      const id = randomUUID();
      await c.query("INSERT INTO identity_change_requests(id,user_id,previous_version,kind) VALUES($1,$2,$3,$4)", [id, actor.id, profile.version, kind]);
      await c.query("UPDATE identity_profiles SET version=version+1,state='CHANGE_REVIEW',expires_at=NULL WHERE user_id=$1", [actor.id]);
      await c.query("UPDATE identity_verification_cases SET status='CANCELLED',finished_at=now() WHERE user_id=$1 AND status='PENDING'", [actor.id]);
      await this.audit(c, actor.id, `CHANGE_REQUESTED_${kind}`, null, id);
    });
  }
}
