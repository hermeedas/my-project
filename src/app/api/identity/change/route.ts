import type { NextRequest } from "next/server";
import { z } from "zod";
import { pool } from "@/db";
import { canonicalClaim } from "@/core/identity/domain";
import { isSameOriginKivMutation } from "@/core/kiv/request-security";
import { enforceRateLimit } from "@/app/api/_lib/rate-limit";
import { apiIrForStaging } from "@/services/identity/apiir";
import { IdentityChanges, changeKey } from "@/services/identity/changes";
import { pilotFingerprintKey } from "@/services/identity/pilot-config";
import { boundedIdentityBody, claimSchema, identityCaller, identityError, reject, reply } from "../_shared";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 90;
const schema = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("open"), kind: z.enum(["PHONE", "NATIONAL_CODE"]), reason: z.enum(["CORRECTION","LOST_ACCESS","LEGAL_UPDATE","OTHER"]), proposal: claimSchema, newPhone: z.string().max(18).optional() }),
  z.strictObject({ action: z.literal("send"), id: z.uuid() }),
  z.strictObject({ action: z.literal("reverify"), id: z.uuid(), idempotencyKey: z.uuid(), otp: z.string().regex(/^\d{6}$/).optional() }),
]);
function service() {
  const key = pilotFingerprintKey(process.env);
  const secret = key && changeKey(process.env,key);
  return key && secret ? new IdentityChanges(pool,key,secret,apiIrForStaging()) : null;
}
const changeEnabled = () => process.env.IDENTITY_BILLING_MODE!=="approved-staging";
export async function GET(req: NextRequest) {
  try {
    const actor = await identityCaller(req);
    if (!actor) return reject("NOT_FOUND",404);
    const flow = service();
    return flow ? reply({ changes: await flow.list(actor), canReverify: false, canOpen:changeEnabled() }) : reply({ changes: [], canReverify: false, unavailable: true });
  } catch (e) { return identityError(e); }
}
export async function POST(req: NextRequest) {
  try {
    const actor = await identityCaller(req);
    if (!actor) return reject("NOT_FOUND",404);
    if (!isSameOriginKivMutation(req)) return reject("ORIGIN_REQUIRED",403);
    if (await enforceRateLimit(req,"identity-change-write",{ max: 8,windowMs: 60_000 },actor.id)) return reject("BUDGET_LIMIT",429);
    const parsed = schema.safeParse(await boundedIdentityBody(req));
    if (!parsed.success) return reject("INVALID_INPUT",400);
    const data = parsed.data;
    if(!changeEnabled())return reject("CHANGE_UNAVAILABLE_IN_BILLING",503);
    const flow = service();
    if (!flow) return reject("IDENTITY_TEMPORARILY_UNAVAILABLE",503);
    if (data.action === "open") {
      const claim = canonicalClaim(data.proposal);
      if (!claim || (data.kind === "PHONE") !== !!data.newPhone) return reject("INVALID_INPUT",400);
      return reply(await flow.request(actor,data.kind,data.reason,claim,data.newPhone),201);
    }
    // Reverification would call Basic without a paid invoice. Keep it closed
    // until a dedicated change-invoice workflow exists.
    return reject("PROVIDER_UNAVAILABLE",503);
  } catch (e) { return identityError(e); }
}
