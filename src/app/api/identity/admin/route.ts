import { reviewActions, type ReviewAction } from "@/core/identity/review-intent";
import type { NextRequest } from "next/server";
import { z } from "zod";
import { pool } from "@/db";
import { assuranceKinds, statuses } from "@/core/identity/domain";
import { isSameOriginKivMutation } from "@/core/kiv/request-security";
import { enforceRateLimit } from "@/app/api/_lib/rate-limit";
import { identityTransaction } from "@/services/identity/transactions";
import { decideAssurance, lockReviewer, setStricterPolicy, type ReviewActor } from "@/services/identity/review";
import { pilotFingerprintKey } from "@/services/identity/pilot-config";
import { IdentityChanges, changeKey } from "@/services/identity/changes";
import { apiIrForStaging } from "@/services/identity/apiir";
import { boundedIdentityBody, identityError, identityStaff, reject, reply } from "../_shared";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const filters = z.object({ status: z.enum(statuses).nullable(), kind: z.enum(assuranceKinds).nullable(), after: z.uuid().nullable(), changes: z.literal("1").nullable() });
export async function GET(req: NextRequest) {
  try {
    const actor = await identityStaff(req);
    if (actor.response) return actor.response;
    if (await enforceRateLimit(req,"identity-pilot-admin-read",{max:45,windowMs:60_000},actor.id)) return reject("RATE_LIMITED",429);
    const q = req.nextUrl.searchParams;
    const parsed = filters.safeParse({ status:q.get("status"), kind:q.get("kind"), after:q.get("after"), changes:q.get("changes") });
    if (!parsed.success || q.has("case") || q.has("change")) return reject("INVALID_FILTER",400);
    const {status,kind,changes}=parsed.data;
    if (changes && (status || kind)) return reject("INVALID_FILTER",400);
    return await readCases(actor,parsed.data);
  } catch (e) { return identityError(e); }
}

type ReadIntent = Extract<ReviewAction,{type:"case-read"|"change-read"}>;
async function readCases(actor: ReviewActor, query: z.infer<typeof filters>, intent?: ReadIntent) {
    const { status, kind, after, changes } = query;
    const id = intent?.type === "case-read" ? intent.id : null;
    const change = intent?.type === "change-read" ? intent.id : null;
    return await identityTransaction(pool, async (c) => {
      if (intent) await lockReviewer(c,actor,intent);
      let data;
      if (id) {
        const { rows: [header] } = await c.query(`SELECT v.id,v.kind,v.status,v.policy_version,v.created_at,v.finished_at,v.profile_version,
          (p.state='CHANGE_REVIEW') AS change_review FROM identity_verification_cases v JOIN identity_profiles p ON p.user_id=v.user_id JOIN users u ON u.id=v.user_id AND u.role='specialist' WHERE v.id=$1`,[id]);
        if (!header) return reject("NOT_FOUND",404);
        const steps = (await c.query(`SELECT s.step,s.source,s.status,s.reason,s.checked_at,r.http_status,r.latency_ms,r.matching,r.liveness,r.speech
          FROM identity_verification_steps s LEFT JOIN identity_provider_results r USING(case_id,step) WHERE s.case_id=$1 ORDER BY s.checked_at`,[id])).rows;
        const events = (await c.query("SELECT event,occurred_at FROM identity_audit_logs WHERE case_id=$1 ORDER BY occurred_at DESC LIMIT 50",[id])).rows;
        const decisions = (await c.query("SELECT reviewer_id,decision,reason,created_at FROM identity_review_decisions WHERE case_id=$1 ORDER BY id DESC LIMIT 50",[id])).rows;
        const professional = (await c.query("SELECT service_slug,credential_type,(document_id IS NOT NULL) has_document FROM professional_credentials WHERE case_id=$1",[id])).rows[0];
        data = { case:header,steps,events,decisions,professional };
      } else if (change) {
        const { rows:[header] } = await c.query(`SELECT v.id,v.kind,v.state,v.reason,v.created_at,v.decided_at,v.dependency_snapshot,(v.proposed_ciphertext IS NOT NULL) ready FROM identity_change_requests v JOIN users u ON u.id=v.user_id AND u.role='specialist' WHERE v.id=$1`,[change]);
        if (!header) return reject("NOT_FOUND",404);
        const decisions = (await c.query("SELECT reviewer_id,decision,reason,created_at FROM identity_review_decisions WHERE change_id=$1 ORDER BY id DESC LIMIT 50",[change])).rows;
        data = { change:header,decisions };
      } else if (changes) {
        const { rows } = await c.query(`SELECT v.id,v.kind,v.state,v.reason,v.created_at,v.decided_at FROM identity_change_requests v JOIN users u ON u.id=v.user_id AND u.role='specialist'
          WHERE ($1::uuid IS NULL OR (v.created_at,v.id)<(SELECT a.created_at,a.id FROM identity_change_requests a WHERE a.id=$1)) ORDER BY v.created_at DESC,v.id DESC LIMIT 51`,[after]);
        data = { changes:rows.slice(0,50),next:rows.length>50 ? rows[49].id : null };
      } else {
        const { rows } = await c.query(`SELECT v.id,v.kind,v.status,v.policy_version,v.created_at,v.finished_at,(p.state='CHANGE_REVIEW') AS change_review
          FROM identity_verification_cases v JOIN identity_profiles p ON p.user_id=v.user_id JOIN users u ON u.id=v.user_id AND u.role='specialist'
          WHERE ($1::text IS NULL OR v.status=$1) AND ($2::text IS NULL OR v.kind=$2)
          AND ($3::uuid IS NULL OR (v.created_at,v.id)<(SELECT a.created_at,a.id FROM identity_verification_cases a WHERE a.id=$3)) ORDER BY v.created_at DESC,v.id DESC LIMIT 51`,[status,kind,after]);
        data = { cases:rows.slice(0,50),next:rows.length>50 ? rows[49].id : null };
      }
      await c.query("INSERT INTO identity_staff_access_logs(actor_id,action,case_id,change_id) VALUES($1,$2,$3,$4)",[actor.id, id ? "CASE_READ" : change ? "CHANGE_READ" : changes ? "CHANGE_QUEUE_READ" : "QUEUE_READ",id,change]);
      return reply(data);
    });
}
export async function POST(req: NextRequest) {
  try {
    if (!isSameOriginKivMutation(req)) return reject("ORIGIN_REQUIRED",403);
    const parsed = reviewActions.safeParse(await boundedIdentityBody(req));
    if (!parsed.success || parsed.data.type === "document") return reject("INVALID_INPUT",400);
    const d = parsed.data;
    const read = d.type === "case-read" || d.type === "change-read";
    const actor = await identityStaff(req,read ? "scoped-read" : "decision");
    if (actor.response) return actor.response;
    if (await enforceRateLimit(req,read ? "identity-admin-detail" : "identity-admin-decision",{max:read ? 45 : 12,windowMs:60_000},actor.id)) return reject("RATE_LIMITED",429);
    if (read) return await readCases(actor,{status:null,kind:null,after:null,changes:null},d);
    if (d.type === "policy") return reply(await setStricterPolicy(pool,actor,d.slug,d.reason));
    if (d.type === "case") return reply(await decideAssurance(pool,actor,d.id,d.action,d.reason));
    const key = pilotFingerprintKey(process.env);
    const secret = key && changeKey(process.env,key);
    if (!key || !secret) return reject("IDENTITY_TEMPORARILY_UNAVAILABLE",503);
    return reply(await new IdentityChanges(pool,key,secret,apiIrForStaging()).review(actor,d.id,d.action,d.reason));
  } catch (e) { return identityError(e); }
}
