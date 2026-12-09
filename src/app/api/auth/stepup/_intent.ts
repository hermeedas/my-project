import { NextRequest, NextResponse } from "next/server";
import { getSessionToken, hashToken } from "@/app/api/_lib/session-manager";
import { isSameOriginKivMutation } from "@/core/kiv/request-security";
import { enforceRateLimit } from "@/app/api/_lib/rate-limit";
import { reviewActions } from "@/core/identity/review-intent";
import { reviewIntentHash } from "@/services/auth/step-up-service";

export function stepUpBinding(req: NextRequest, user: {id:string;role:string}, body: {intent?:unknown}) {
  const token = getSessionToken(req);
  if (!token || !isSameOriginKivMutation(req)) return { response: NextResponse.json({ error: "ORIGIN_REQUIRED" },{status:403}) };
  const parsed = body.intent === undefined ? null : reviewActions.safeParse(body.intent);
  if (parsed && (!parsed.success || !["admin","super_admin","moderator"].includes(user.role))) return { response: NextResponse.json({error:"INVALID_INTENT"},{status:400}) };
  return { actor: {id:user.id,role:user.role,tokenHash:hashToken(token)}, intent: parsed?.success ? reviewIntentHash(parsed.data) : null };
}
export async function stepUpAccountLimit(req: NextRequest, scope:string, id:string, max:number) {
  if (!isSameOriginKivMutation(req)) return NextResponse.json({error:"ORIGIN_REQUIRED"},{status:403});
  return enforceRateLimit(req,`stepup-account-${scope}`,{max,windowMs:60_000},id);
}
