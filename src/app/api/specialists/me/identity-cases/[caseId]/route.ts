import { NextRequest, NextResponse } from "next/server";
import { requireCallerUser } from "../../../../_lib/slice";
import { requireCapability } from "../../../../_lib/capability";
import { getKivCaseForSpecialist, withdrawKivConsent } from "@/core/kiv/repository";
import { isKivCaseManagementEnabled } from "@/core/kiv/config";
import { enforceKivRateLimit } from "@/core/kiv/rate-limit";
import { isSameOriginKivMutation } from "@/core/kiv/request-security";

export const runtime = "nodejs";

function isUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

function isMissingKivSchema(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && (error as { code?: unknown }).code === "42P01";
}

async function requireCaseOwner(req: NextRequest, caseId: string) {
  const auth = await requireCallerUser(req);
  if (!auth.ok) return { ok: false as const, response: auth.res };
  if (!isKivCaseManagementEnabled()) {
    return { ok: false as const, response: NextResponse.json({ error: "NOT_FOUND", message: "این قابلیت در حال حاضر فعال نیست" }, { status: 404 }) };
  }
  const gate = await requireCapability(auth.callerUser, "documents");
  if (!gate.ok) return { ok: false as const, response: gate.res };
  if (!isUuid(caseId)) {
    return { ok: false as const, response: NextResponse.json({ error: "NOT_FOUND", message: "پرونده یافت نشد" }, { status: 404 }) };
  }
  return { ok: true as const, auth, gate };
}

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ caseId: string }> }
) {
  const { caseId } = await params;
  const owner = await requireCaseOwner(req, caseId);
  if (!owner.ok) return owner.response;

  try {
    const record = await getKivCaseForSpecialist({ caseId, specialistId: owner.gate.specialistId });
    if (!record) return NextResponse.json({ error: "NOT_FOUND", message: "پرونده یافت نشد" }, { status: 404 });

    return NextResponse.json({
      success: true,
      data: {
        caseId: record.id,
        status: record.status,
        policyVersion: record.policyVersion,
        consentVersion: record.consentVersion,
        attemptNumber: record.attemptNumber,
        createdAt: record.createdAt.toISOString(),
        updatedAt: record.updatedAt.toISOString(),
        expiresAt: record.expiresAt?.toISOString() ?? null,
      },
    });
  } catch (error) {
    if (isMissingKivSchema(error)) {
      return NextResponse.json({ error: "KIV_NOT_READY", message: "زیرساخت پروندهٔ احراز هویت هنوز آماده نشده است" }, { status: 503 });
    }
    return NextResponse.json({ error: "KIV_CASE_ERROR", message: "دریافت وضعیت پرونده ناموفق بود" }, { status: 500 });
  }
}

/** Withdraw KIV consent; active work is cancelled and retention cleanup queued. */
export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ caseId: string }> }
) {
  const { caseId } = await params;
  if (!isSameOriginKivMutation(req)) {
    return NextResponse.json({ error: "ORIGIN_NOT_ALLOWED", message: "مبدأ درخواست معتبر نیست" }, { status: 403 });
  }
  const owner = await requireCaseOwner(req, caseId);
  if (!owner.ok) return owner.response;

  const limited = await enforceKivRateLimit(
    req,
    "kiv:consent:withdraw",
    { max: 3, windowMs: 60 * 60 * 1000 },
    owner.auth.callerUser.user.id
  );
  if (limited) return limited;

  try {
    const result = await withdrawKivConsent({
      caseId,
      specialistId: owner.gate.specialistId,
      actorId: owner.auth.callerUser.user.id,
    });
    if (result.kind === "not_found") {
      return NextResponse.json({ error: "NOT_FOUND", message: "پرونده یافت نشد" }, { status: 404 });
    }
    return NextResponse.json({
      success: true,
      data: { consent: result.kind, status: result.kind === "withdrawn" ? result.status : null },
    });
  } catch (error) {
    if (isMissingKivSchema(error)) {
      return NextResponse.json({ error: "KIV_NOT_READY", message: "زیرساخت پروندهٔ احراز هویت هنوز آماده نشده است" }, { status: 503 });
    }
    return NextResponse.json({ error: "KIV_CONSENT_ERROR", message: "پس‌گرفتن رضایت ناموفق بود" }, { status: 500 });
  }
}
