import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireCallerUser } from "../../../_lib/slice";
import { requireCapability } from "../../../_lib/capability";
import { enforceKivRateLimit } from "@/core/kiv/rate-limit";
import { createKivCaseWithConsent } from "@/core/kiv/repository";
import { isCompleteKivConsent, KIV_REQUIRED_CONSENT_PURPOSES } from "@/core/kiv/domain";
import { getKivConsentVersion, getKivPolicyVersion, isKivCaseManagementEnabled } from "@/core/kiv/config";
import { isSameOriginKivMutation } from "@/core/kiv/request-security";

export const runtime = "nodejs";

const requestSchema = z.object({
  consentAccepted: z.literal(true),
}).strict();

function isMissingKivSchema(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && (error as { code?: unknown }).code === "42P01";
}

/**
 * POST /api/specialists/me/identity-cases
 * Creates only a consented case record. It does not receive documents, images,
 * videos, face data or model output. Capture remains unavailable until the
 * self-hosted object store and inference pipeline are deployed and reviewed.
 */
export async function POST(req: NextRequest) {
  if (!isSameOriginKivMutation(req)) {
    return NextResponse.json({ error: "ORIGIN_NOT_ALLOWED", message: "مبدأ درخواست معتبر نیست" }, { status: 403 });
  }
  const auth = await requireCallerUser(req);
  if (!auth.ok) return auth.res;

  if (!isKivCaseManagementEnabled()) {
    return NextResponse.json({ error: "NOT_FOUND", message: "این قابلیت در حال حاضر فعال نیست" }, { status: 404 });
  }

  const gate = await requireCapability(auth.callerUser, "documents");
  if (!gate.ok) return gate.res;

  const limited = await enforceKivRateLimit(
    req,
    "kiv:case:create",
    { max: 3, windowMs: 60 * 60 * 1000 },
    auth.callerUser.user.id
  );
  if (limited) return limited;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "INVALID_JSON", message: "درخواست معتبر نیست" }, { status: 400 });
  }

  const parsed = requestSchema.safeParse(body);
  if (!parsed.success || !isCompleteKivConsent(parsed.data?.consentAccepted, KIV_REQUIRED_CONSENT_PURPOSES)) {
    return NextResponse.json({ error: "CONSENT_REQUIRED", message: "برای ادامه باید رضایت آگاهانهٔ احراز هویت را ثبت کنید" }, { status: 400 });
  }

  try {
    const result = await createKivCaseWithConsent({
      specialistId: gate.specialistId,
      actorId: auth.callerUser.user.id,
      policyVersion: getKivPolicyVersion()!,
      consentVersion: getKivConsentVersion()!,
    });

    if (result.kind === "active_case") {
      return NextResponse.json({
        error: "ACTIVE_CASE_EXISTS",
        message: "یک پروندهٔ احراز هویت فعال دارید",
        data: { caseId: result.case.id, status: result.case.status },
      }, { status: 409 });
    }

    return NextResponse.json({
      success: true,
      data: {
        caseId: result.case.id,
        status: result.case.status,
        policyVersion: result.case.policyVersion,
        consentVersion: result.case.consentVersion,
        createdAt: result.case.createdAt.toISOString(),
      },
      message: "پروندهٔ احراز هویت ثبت شد؛ دریافت مدرک تا آماده‌شدن زیرساخت خصوصی فعال نیست",
    }, { status: 201 });
  } catch (error) {
    if (isMissingKivSchema(error)) {
      return NextResponse.json({
        error: "KIV_NOT_READY",
        message: "زیرساخت پروندهٔ احراز هویت هنوز آماده نشده است",
      }, { status: 503 });
    }
    return NextResponse.json({ error: "KIV_CASE_ERROR", message: "ثبت پروندهٔ احراز هویت ناموفق بود" }, { status: 500 });
  }
}
