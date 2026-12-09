import type { NextRequest } from "next/server";
import { z } from "zod";
import { pool } from "@/db";
import { canonicalClaim } from "@/core/identity/domain";
import { isSameOriginKivMutation } from "@/core/kiv/request-security";
import { ASSURANCE_CONSENT, IdentityAssurance, VIDEO_CONSENT } from "@/services/identity/assurance";
import { apiIrForStaging, apiIrGrant, apiIrVideoContract, configuredVideoThresholds } from "@/services/identity/apiir";
import { changeKey } from "@/services/identity/sealed";
import { pilotFingerprintKey } from "@/services/identity/pilot-config";
import { enforceRateLimit } from "@/app/api/_lib/rate-limit";
import { boundedIdentityBody, claimSchema, identityCaller, identityError, reject, reply } from "../_shared";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;
const common = { claim: claimSchema, idempotencyKey: z.uuid() };
const schema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("PROFESSIONAL"), ...common, consent: z.literal(ASSURANCE_CONSENT), service: z.string().min(1).max(200), credential: z.enum(["LICENSE", "MEDICAL", "DOCUMENT"]), code: z.string().regex(/^[A-Za-z0-9-]{2,48}$/).optional(), documentId: z.uuid().optional() }),
  z.strictObject({ kind: z.literal("BUSINESS"), ...common, consent: z.literal(ASSURANCE_CONSENT), company: z.string().regex(/^\d{11}$/), purpose: z.enum(["ONBOARDING", "CONTRACT", "JOINT_SIGNATURE"]) }),
  z.strictObject({ kind: z.literal("SETTLEMENT"), ...common, consent: z.literal(ASSURANCE_CONSENT), cardId: z.uuid(), owner: z.enum(["PERSON", "BUSINESS"]) }),
  z.strictObject({ kind: z.literal("VIDEO_OPEN"), ...common, consent: z.literal(VIDEO_CONSENT) }),
  z.strictObject({ kind: z.literal("VIDEO_CANCEL"), caseId: z.uuid() }),
  z.strictObject({ kind: z.literal("VIDEO_SUBMIT"), claim: claimSchema, caseId: z.uuid(), phrase: z.string().min(10).max(500), serialNumber: z.string().regex(/^[A-Za-z0-9]{5,64}$/), mime: z.enum(["video/webm", "video/mp4"]), media: z.string().max(apiIrVideoContract.maxEncodedBytes) }),
]);
function availability() {
  const allowed = (op: Parameters<typeof apiIrGrant>[1]) => process.env.IDENTITY_BILLING_MODE!=="approved-staging" && !!apiIrGrant(process.env, op);
  const usePro = process.env.IDENTITY_IBAN_METHOD === "IbanMatchPro";
  const key=pilotFingerprintKey(process.env);
  const businessReady=process.env.IDENTITY_BUSINESS_WORKER === "staging-only" && !!key && !!changeKey(process.env,key);
  return { video: (process.env.KARIXO_MANAGED_RUNTIME !== "true" || process.env.IDENTITY_STAGING_VIDEO_CAPTURE === "true") && allowed("VideoVerify") && allowed("VideoVerifySpeechText"), mime: process.env.IDENTITY_VIDEO_MIME === "video/mp4" ? "video/mp4" : "video/webm", license: allowed("License"), medical: allowed("MedicalLicense"), business: businessReady && (["CompanyInfo", "CompanyMembers", "CompanySignatories", "CompanyNewspapers"] as const).every(allowed), settlement: allowed(usePro ? "IbanMatchPro" : "IbanMatch") && allowed("IbanInfo"), usePro };
}
export async function GET(req: NextRequest) {
  try {
    const actor = await identityCaller(req);
    if (!actor) return reject("NOT_FOUND", 404);
    const key = pilotFingerprintKey(process.env);
    if (!key) return reject("IDENTITY_TEMPORARILY_UNAVAILABLE", 503);
    const service = new IdentityAssurance(pool, key, apiIrForStaging());
    const [cases,choices] = await Promise.all([service.list(actor),service.choices(actor)]);
    return reply({ cases, choices, availability: availability() });
  } catch (e) { return identityError(e); }
}
export async function POST(req: NextRequest) {
  try {
    const actor = await identityCaller(req);
    if (!actor) return reject("NOT_FOUND", 404);
    if (!isSameOriginKivMutation(req)) return reject("ORIGIN_REQUIRED", 403);
    if (await enforceRateLimit(req, "identity-assurance-write", { max: 8, windowMs: 60_000 }, actor.id)) return reject("BUDGET_LIMIT", 429);
    const key = pilotFingerprintKey(process.env);
    if (!key) return reject("IDENTITY_TEMPORARILY_UNAVAILABLE", 503);
    const have = availability();
    const parsed = schema.safeParse(await boundedIdentityBody(req, have.video ? apiIrVideoContract.maxEncodedBytes + 8192 : 8192));
    if (!parsed.success) return reject("INVALID_INPUT", 400);
    const data = parsed.data;
    const service = new IdentityAssurance(pool,key,apiIrForStaging(),changeKey(process.env,key)??undefined);
    if(data.kind==="VIDEO_CANCEL") return reply(await service.cancelVideo(actor,data.caseId));
    const claim = canonicalClaim(data.claim);
    if (!claim) return reject("INVALID_INPUT", 400);
    if (data.kind === "VIDEO_OPEN" || data.kind === "VIDEO_SUBMIT") {
      const thresholds = configuredVideoThresholds(process.env);
      if (!have.video || !thresholds) return reject("PROVIDER_UNAVAILABLE", 503);
      if (data.kind === "VIDEO_OPEN") return reply(await service.openVideo(actor, claim, data.idempotencyKey, thresholds));
      if (data.mime !== have.mime) return reject("INVALID_INPUT", 400);
      return reply(await service.submitVideo(actor, claim, data.caseId, data.phrase, data.serialNumber, data.media, data.mime));
    }
    if (data.kind === "PROFESSIONAL") {
      if (data.credential !== "DOCUMENT" && !data.code) return reject("INVALID_INPUT", 400);
      if ((data.credential === "LICENSE" && !have.license) || (data.credential === "MEDICAL" && !have.medical)) return reject("PROVIDER_UNAVAILABLE", 503);
    }
    if ((data.kind === "BUSINESS" && !have.business) || (data.kind === "SETTLEMENT" && data.owner === "PERSON" && !have.settlement)) return reject("PROVIDER_UNAVAILABLE", 503);
    const out=await service.run(actor, claim, data.idempotencyKey, data, have.usePro);
    return reply(out,out.status==="PENDING"?202:200);
  } catch (e) { return identityError(e); }
}
