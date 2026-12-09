import { desc, eq } from "drizzle-orm";
import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import { categories, paymentPolicies, services } from "@/db/schema";
import { requireStaffAccess } from "../../../_lib/authorization";
import { requireRecentStepUp } from "../../../_lib/step-up";
import { writeFinancialAudit } from "@/services/finance/ledger-service";
import { PLATFORM_CURRENCY } from "@/core/finance/money";
import { PLATFORM_MAX_TRANSACTION_AMOUNT, PLATFORM_MIN_TRANSACTION_AMOUNT } from "@/core/finance/platformRates";

export async function GET(req: NextRequest) {
  const staff = await requireStaffAccess(req, "admin.finance.manage");
  if (!staff.ok) return staff.res;
  const rows = await db.select().from(paymentPolicies).orderBy(desc(paymentPolicies.version)).limit(200);
  return NextResponse.json({
    success: true,
    data: rows.map((row) => ({
      id: row.id,
      version: row.version,
      name: row.name,
      paymentMode: row.paymentMode,
      contactUnlockRule: row.contactUnlockRule,
      settlementPolicy: row.settlementPolicy,
      minPayment: Number(row.minPayment),
      disputeWindowHours: row.disputeWindowHours,
      reviewWindowHours: row.reviewWindowHours,
      refundPolicyVersion: row.refundPolicyVersion,
      categoryId: row.categoryId,
      serviceId: row.serviceId,
      isActive: row.isActive,
      isDefault: row.isDefault,
    })),
  });
}

/**
 * Publish an immutable policy version. Until milestone/post-completion money
 * workflows exist, only full-payment policies can be published.
 */
export async function POST(req: NextRequest) {
  const staff = await requireStaffAccess(req, "admin.finance.manage");
  if (!staff.ok) return staff.res;
  const stepUp = await requireRecentStepUp(req, staff.ctx.user.id);
  if (!stepUp.ok) return stepUp.res;

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "VALIDATION_ERROR", message: "بدنه نامعتبر است" }, { status: 400 });
  }

  const name = String(body.name ?? "").trim().slice(0, 200);
  const paymentMode = String(body.paymentMode ?? "full");
  const contactUnlockRule = String(body.contactUnlockRule ?? "on_payment");
  const settlementPolicy = String(body.settlementPolicy ?? "after_acceptance");
  const minPayment = Number(body.minPayment ?? PLATFORM_MIN_TRANSACTION_AMOUNT);
  const disputeWindowHours = Number(body.disputeWindowHours ?? 72);
  const reviewWindowHours = Number(body.reviewWindowHours ?? 48);
  const refundPolicyVersion = Number(body.refundPolicyVersion ?? 1);
  const categoryId = body.categoryId == null ? null : String(body.categoryId).trim();
  const serviceId = body.serviceId == null ? null : String(body.serviceId).trim();

  if (paymentMode !== "full") {
    return NextResponse.json({ error: "UNSUPPORTED_PAYMENT_MODE", message: "در حال حاضر فقط سیاست پرداخت کامل قابل انتشار است" }, { status: 409 });
  }
  if (!["on_payment", "on_contract", "never"].includes(contactUnlockRule)) {
    return NextResponse.json({ error: "VALIDATION_ERROR", message: "قانون آزادسازی اطلاعات تماس نامعتبر است" }, { status: 400 });
  }
  if (!["after_acceptance", "after_review_window", "manual"].includes(settlementPolicy)) {
    return NextResponse.json({ error: "VALIDATION_ERROR", message: "سیاست تسویه نامعتبر است" }, { status: 400 });
  }
  if (!name || !Number.isSafeInteger(minPayment) || minPayment < PLATFORM_MIN_TRANSACTION_AMOUNT || minPayment > PLATFORM_MAX_TRANSACTION_AMOUNT) {
    return NextResponse.json({ error: "VALIDATION_ERROR", message: "نام سیاست یا حداقل مبلغ معتبر نیست" }, { status: 400 });
  }
  if (![disputeWindowHours, reviewWindowHours, refundPolicyVersion].every(Number.isSafeInteger) ||
      disputeWindowHours < 1 || disputeWindowHours > 720 ||
      reviewWindowHours < 1 || reviewWindowHours > 720 ||
      refundPolicyVersion < 1 || refundPolicyVersion > 1000) {
    return NextResponse.json({ error: "VALIDATION_ERROR", message: "مهلت‌ها یا نسخه سیاست نامعتبر هستند" }, { status: 400 });
  }

  if ((body.categoryId != null && !categoryId) || (body.serviceId != null && !serviceId)) {
    return NextResponse.json({ error: "VALIDATION_ERROR", message: "محدوده سیاست نامعتبر است" }, { status: 400 });
  }
  if (categoryId) {
    const [category] = await db.select({ id: categories.id }).from(categories).where(eq(categories.id, categoryId)).limit(1);
    if (!category) return NextResponse.json({ error: "VALIDATION_ERROR", message: "دسته‌بندی پیدا نشد" }, { status: 400 });
  }
  if (serviceId) {
    const [service] = await db.select({ id: services.id, categoryId: services.categoryId }).from(services).where(eq(services.id, serviceId)).limit(1);
    if (!service || (categoryId && service.categoryId !== categoryId)) {
      return NextResponse.json({ error: "VALIDATION_ERROR", message: "خدمت با دسته‌بندی انتخاب‌شده سازگار نیست" }, { status: 400 });
    }
  }

  const versions = await db.select({ version: paymentPolicies.version }).from(paymentPolicies);
  const version = versions.reduce((max, row) => Math.max(max, row.version), 0) + 1;
  const id = `payment_policy_v${version}`;
  const [row] = await db.insert(paymentPolicies).values({
    id,
    version,
    name,
    paymentMode: "full",
    contactUnlockRule: contactUnlockRule as "on_payment" | "on_contract" | "never",
    milestoneEnabled: false,
    minPayment: minPayment.toFixed(2),
    refundPolicyVersion,
    disputeWindowHours,
    reviewWindowHours,
    settlementPolicy,
    currency: PLATFORM_CURRENCY,
    categoryId,
    serviceId,
    isDefault: categoryId == null && serviceId == null,
    isActive: true,
    createdAt: new Date(),
  }).returning();

  await writeFinancialAudit({
    actorId: staff.ctx.user.id,
    actorRole: staff.ctx.user.role,
    action: "payment_policy_created",
    entityType: "payment_policy",
    entityId: row.id,
    afterState: { version, paymentMode, contactUnlockRule, settlementPolicy, categoryId, serviceId },
    reason: "immutable_version",
  });

  return NextResponse.json({
    success: true,
    message: "نسخه جدید سیاست پرداخت ثبت شد؛ قراردادهای پیشین تغییر نمی‌کنند",
    data: { id: row.id, version: row.version },
  });
}
