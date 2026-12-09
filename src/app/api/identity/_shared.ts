import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getSessionToken, hashToken, validateSessionAccount } from "@/app/api/_lib/session-manager";
import { requireStaffAccess } from "@/app/api/_lib/authorization";
import { requireRecentStepUp } from "@/app/api/_lib/step-up";
import { identityTargetAttested, pilotEnvironment, pilotReviewer, pilotUser } from "@/services/identity/pilot-config";
import { PilotError } from "@/services/identity/pilot";
import { AssuranceError } from "@/services/identity/assurance";

export const claimSchema = z.strictObject({ nationalCode: z.string().max(20), birthDate: z.string().max(20), firstName: z.string().max(100), lastName: z.string().max(100), fatherName: z.string().max(100) });
export function reply(data: object, status = 200) { return NextResponse.json(data, { status, headers: { "Cache-Control": "private, no-store", "X-Robots-Tag": "noindex, nofollow", "Referrer-Policy": "no-referrer" } }); }
export const reject = (error: string, status: number) => reply({ error }, status);
export async function identityCaller(req: NextRequest) {
  if (!pilotEnvironment(process.env) || !(await identityTargetAttested(process.env))) return null;
  const token = getSessionToken(req);
  const user = token ? await validateSessionAccount(token) : null;
  if (!user || !token || !pilotUser(process.env, user.id, user.role)) return null;
  return { id: user.id, tokenHash: hashToken(token) };
}
export async function identityStaff(req: NextRequest, mode: "read"|"decision"|"scoped-read" = "read") {
  if (!pilotEnvironment(process.env) || !(await identityTargetAttested(process.env))) return { response: reject("NOT_FOUND", 404) };
  const auth = await requireStaffAccess(req, "admin.specialists.verify");
  if (!auth.ok) return { response: reject("REVIEW_NOT_ALLOWED", auth.res.status) };
  const { id, role } = auth.ctx.user;
  if (!pilotReviewer(process.env, id, role) || (mode === "decision" && !(process.env.IDENTITY_STAGING_DECISION_IDS ?? "").split(",").map((x) => x.trim()).includes(id))) return { response: reject("REVIEW_NOT_ALLOWED", 403) };
  if (mode === "read" && !(await requireRecentStepUp(req, id)).ok) return { response: reject("STEP_UP_REQUIRED", 403) };
  const token = getSessionToken(req);
  if (!token) return { response: reject("REVIEW_NOT_ALLOWED", 403) };
  return { id, role, tokenHash: hashToken(token) };
}
export function identityError(e: unknown) {
  if (e instanceof AssuranceError || e instanceof PilotError) return reject(e.code, e.code === "NOT_FOUND" ? 404 : e.code === "BUDGET_LIMIT" ? 429 : ["ACCOUNT_REQUIRED", "FRESH_OTP_REQUIRED", "BASIC_REQUIRED", "STEP_UP_REQUIRED"].includes(e.code) ? 403 : e.code === "SCOPE_INVALID" ? 400 : 409);
  return reject("IDENTITY_TEMPORARILY_UNAVAILABLE", 503);
}
export async function boundedIdentityBody(req: NextRequest, limit = 8192): Promise<unknown> {
  if (!/^application\/json(?:;|$)/i.test(req.headers.get("content-type") ?? "")) return null;
  const length = req.headers.get("content-length");
  if (length && (!/^\d+$/.test(length) || Number(length) > limit)) return null;
  const reader = req.body?.getReader();
  if (!reader) return null;
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let text = "", size = 0;
  try {
    for (;;) {
      const part = await reader.read();
      if (part.done) return JSON.parse(text + decoder.decode());
      size += part.value.byteLength;
      if (size > limit) return null;
      text += decoder.decode(part.value, { stream: true });
    }
  } catch { return null; }
  finally { void reader.cancel().catch(() => undefined); }
}
