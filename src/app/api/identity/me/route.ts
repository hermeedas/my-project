import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { pool } from "@/db";
import { IDENTITY_CONSENT } from "@/core/identity/domain";
import { isSameOriginKivMutation } from "@/core/kiv/request-security";
import { getSessionToken, hashToken, validateSessionAccount } from "@/app/api/_lib/session-manager";
import { enforceRateLimit } from "@/app/api/_lib/rate-limit";
import { apiIrForStaging } from "@/services/identity/apiir";
import { IdentityPilot, PilotError } from "@/services/identity/pilot";
import { identityTargetAttested, pilotEnvironment, pilotFingerprintKey, pilotUser } from "@/services/identity/pilot-config";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const response = (data: object, status = 200) => NextResponse.json(data, { status, headers: { "Cache-Control": "private, no-store", "X-Robots-Tag": "noindex, nofollow", "Referrer-Policy": "no-referrer" } });
const form = z.discriminatedUnion("action", [z.strictObject({ action: z.literal("verify"), idempotencyKey: z.uuid(), consent: z.literal(IDENTITY_CONSENT),
  nationalCode: z.string().max(20), birthDate: z.string().max(20), firstName: z.string().max(100), lastName: z.string().max(100), fatherName: z.string().max(100) }),
  z.strictObject({ action: z.literal("change"), kind: z.enum(["PHONE", "NATIONAL_CODE"]) })]);
const error = (code: string, status: number) => response({ error: code }, status);
async function caller(req: NextRequest) {
  if (!pilotEnvironment(process.env) || !(await identityTargetAttested(process.env))) return null;
  const token = getSessionToken(req);
  const user = token ? await validateSessionAccount(token) : null;
  if (!user || !token || !pilotUser(process.env, user.id, user.role)) return null;
  return { id: user.id, tokenHash: hashToken(token) };
}
function failure(e: unknown) {
  if (!(e instanceof PilotError)) return error("IDENTITY_TEMPORARILY_UNAVAILABLE", 503);
  return error(e.code, e.code === "BUDGET_LIMIT" ? 429 : e.code === "ACCOUNT_REQUIRED" || e.code === "FRESH_OTP_REQUIRED" ? 403 : 409);
}
async function input(req: NextRequest): Promise<unknown> {
  if (!/^application\/json(?:;|$)/i.test(req.headers.get("content-type") ?? "")) return null;
  const reader = req.body?.getReader();
  if (!reader) return null;
  let size = 0, text = "";
  const decoder = new TextDecoder("utf-8", { fatal: true });
  try {
    for (;;) {
      const part = await reader.read();
      if (part.done) return JSON.parse(text + decoder.decode());
      size += part.value.byteLength;
      if (size > 4096) return null;
      text += decoder.decode(part.value, { stream: true });
    }
  } catch { return null; }
  finally { void reader.cancel().catch(() => undefined); }
}
export async function GET(req: NextRequest) {
  try {
    const actor = await caller(req);
    if (!actor) return error("NOT_FOUND", 404);
    const key = pilotFingerprintKey(process.env);
    if (!key) return error("IDENTITY_TEMPORARILY_UNAVAILABLE", 503);
    return response({ ...await new IdentityPilot(pool, key, apiIrForStaging()).status(actor), canVerify: false, billing:process.env.IDENTITY_BILLING_MODE==="approved-staging" });
  } catch (e) { return failure(e); }
}
export async function POST(req: NextRequest) {
  try {
    const actor = await caller(req);
    if (!actor) return error("NOT_FOUND", 404);
    if (!isSameOriginKivMutation(req)) return error("ORIGIN_REQUIRED", 403);
    const limited = await enforceRateLimit(req, "identity-pilot-write", { max: 12, windowMs: 60_000 }, actor.id);
    if (limited) return error("BUDGET_LIMIT", 429);
    const parsed = form.safeParse(await input(req));
    if (!parsed.success) return error("INVALID_INPUT", 400);
    if (parsed.data.action === "change") return error("STRUCTURED_CHANGE_REQUIRED", 409);
    // Live Basic inquiries can only be dispatched by the paid worker.
    return error("PROVIDER_UNAVAILABLE", 503);
  } catch (e) { return failure(e); }
}
