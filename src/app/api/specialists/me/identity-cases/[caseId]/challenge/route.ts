import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireCallerUser } from "../../../../../_lib/slice";
import { requireCapability } from "../../../../../_lib/capability";
import { enforceKivRateLimit } from "@/core/kiv/rate-limit";
import { isKivCaptureEnabled } from "@/core/kiv/config";
import { issueKivChallengeForSpecialist } from "@/core/kiv/repository";
import { isSameOriginKivMutation } from "@/core/kiv/request-security";

export const runtime = "nodejs";

const bodySchema = z.object({ kind: z.enum(["liveness", "hand_gesture"]) }).strict();

function isUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}
function isMissingKivSchema(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && (error as { code?: unknown }).code === "42P01";
}

/**
 * Issues a short-lived challenge descriptor for a consented case. Returning a
 * challenge is not a PAD verdict; no media is received or assessed here.
 */
export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ caseId: string }> }
) {
  if (!isSameOriginKivMutation(req)) {
    return NextResponse.json({ error: "ORIGIN_NOT_ALLOWED", message: "مبدأ درخواست معتبر نیست" }, { status: 403 });
  }
  const auth = await requireCallerUser(req);
  if (!auth.ok) return auth.res;
  if (!isKivCaptureEnabled()) {
    return NextResponse.json({ error: "NOT_FOUND", message: "این قابلیت در حال حاضر فعال نیست" }, { status: 404 });
  }

  const gate = await requireCapability(auth.callerUser, "documents");
  if (!gate.ok) return gate.res;

  const limited = await enforceKivRateLimit(
    req,
    "kiv:challenge:create",
    { max: 10, windowMs: 60 * 60 * 1000 },
    auth.callerUser.user.id
  );
  if (limited) return limited;

  const { caseId } = await params;
  if (!isUuid(caseId)) {
    return NextResponse.json({ error: "NOT_FOUND", message: "پرونده یافت نشد" }, { status: 404 });
  }

  let rawBody: unknown;
  try {
    rawBody = await req.json();
  } catch {
    return NextResponse.json({ error: "INVALID_JSON", message: "درخواست معتبر نیست" }, { status: 400 });
  }
  const parsed = bodySchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json({ error: "VALIDATION_ERROR", message: "نوع challenge معتبر نیست" }, { status: 400 });
  }

  try {
    const result = await issueKivChallengeForSpecialist({
      caseId,
      specialistId: gate.specialistId,
      actorId: auth.callerUser.user.id,
      kind: parsed.data.kind,
    });

    if (result.kind !== "issued") {
      const status = result.kind === "not_found" ? 404 : result.kind === "expired" ? 410 : result.kind === "consent_missing" ? 403 : 409;
      const code = result.kind === "not_found" ? "NOT_FOUND" : result.kind === "expired" ? "CASE_EXPIRED" : result.kind === "consent_missing" ? "CONSENT_REQUIRED" : "CASE_NOT_READY";
      return NextResponse.json({ error: code, message: "برای این پرونده امکان صدور challenge وجود ندارد" }, { status });
    }

    return NextResponse.json({
      success: true,
      data: {
        challengeId: result.challenge.id,
        kind: result.challenge.kind,
        nonce: result.challenge.nonce,
        actions: result.challenge.actions,
        attemptNumber: result.challenge.attemptNumber,
        issuedAt: result.challenge.issuedAt.toISOString(),
        expiresAt: result.challenge.expiresAt.toISOString(),
      },
    }, { status: 201 });
  } catch (error) {
    if (isMissingKivSchema(error)) {
      return NextResponse.json({ error: "KIV_NOT_READY", message: "زیرساخت پروندهٔ احراز هویت هنوز آماده نشده است" }, { status: 503 });
    }
    return NextResponse.json({ error: "KIV_CHALLENGE_ERROR", message: "صدور challenge ناموفق بود" }, { status: 500 });
  }
}
