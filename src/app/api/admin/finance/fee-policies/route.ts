import { NextRequest, NextResponse } from "next/server";
import { desc, eq } from "drizzle-orm";
import { db } from "@/db";
import { categories, feePolicies, services } from "@/db/schema";
import { requireStaffAccess } from "../../../_lib/authorization";
import { requireRecentStepUp } from "../../../_lib/step-up";
import { writeFinancialAudit } from "@/services/finance/ledger-service";
import { PLATFORM_CURRENCY } from "@/core/finance/money";
import { PLATFORM_MAX_TRANSACTION_AMOUNT } from "@/core/finance/platformRates";

export async function GET(req: NextRequest) {
  const staff = await requireStaffAccess(req, "admin.finance.manage");
  if (!staff.ok) return staff.res;

  const rows = await db.select().from(feePolicies).orderBy(desc(feePolicies.version));
  return NextResponse.json({
    success: true,
    data: rows.map((r) => ({
      id: r.id,
      version: r.version,
      name: r.name,
      customerFeeType: r.customerFeeType,
      customerFeeValue: Number(r.customerFeeValue),
      specialistFeeType: r.specialistFeeType,
      specialistFeeValue: Number(r.specialistFeeValue),
      currency: r.currency,
      isActive: r.isActive,
      effectiveFrom: r.effectiveFrom.toISOString(),
      effectiveUntil: r.effectiveUntil?.toISOString() ?? null,
    })),
  });
}

/** New versions only — existing rows are never updated (non-retroactive). */
export async function POST(req: NextRequest) {
  const staff = await requireStaffAccess(req, "admin.finance.manage");
  if (!staff.ok) return staff.res;
  const stepUp = await requireRecentStepUp(req, staff.ctx.user.id);
  if (!stepUp.ok) return stepUp.res;

  let body: {
    name?: string;
    customerFeeValue?: number;
    specialistFeeValue?: number;
    customerFeeType?: string;
    specialistFeeType?: string;
    categoryId?: string | null;
    serviceId?: string | null;
  };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "VALIDATION_ERROR", message: "بدنه نامعتبر است" }, { status: 400 });
  }

  const specialistFeeValue = Number(body.specialistFeeValue);
  const customerFeeValue = Number(body.customerFeeValue ?? 0);
  if ((body.specialistFeeType != null && !["fixed", "percentage"].includes(body.specialistFeeType)) ||
      (body.customerFeeType != null && !["fixed", "percentage"].includes(body.customerFeeType))) {
    return NextResponse.json({ error: "VALIDATION_ERROR", message: "نوع کارمزد نامعتبر است" }, { status: 400 });
  }
  const specialistFeeType = body.specialistFeeType === "fixed" ? "fixed" : "percentage";
  const customerFeeType = body.customerFeeType === "fixed" ? "fixed" : "percentage";
  const specialistMax = specialistFeeType === "fixed" ? PLATFORM_MAX_TRANSACTION_AMOUNT : 100;
  const customerMax = customerFeeType === "fixed" ? PLATFORM_MAX_TRANSACTION_AMOUNT : 100;
  if (!Number.isFinite(specialistFeeValue) || specialistFeeValue < 0 || specialistFeeValue > specialistMax) {
    return NextResponse.json({ error: "VALIDATION_ERROR", message: "مقدار کارمزد متخصص نامعتبر است" }, { status: 400 });
  }
  if (!Number.isFinite(customerFeeValue) || customerFeeValue < 0 || customerFeeValue > customerMax) {
    return NextResponse.json({ error: "VALIDATION_ERROR", message: "مقدار کارمزد مشتری نامعتبر است" }, { status: 400 });
  }

  const name = String(body.name ?? "").trim().slice(0, 200);
  const categoryId = body.categoryId == null ? null : String(body.categoryId).trim();
  const serviceId = body.serviceId == null ? null : String(body.serviceId).trim();
  if (!name || (body.categoryId != null && !categoryId) || (body.serviceId != null && !serviceId)) {
    return NextResponse.json({ error: "VALIDATION_ERROR", message: "نام یا محدوده سیاست نامعتبر است" }, { status: 400 });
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

  const existing = await db.select({ version: feePolicies.version }).from(feePolicies);
  const nextVersion = existing.reduce((m, r) => Math.max(m, r.version), 0) + 1;
  const id = `fee_policy_v${nextVersion}`;

  const [row] = await db
    .insert(feePolicies)
    .values({
      id,
      version: nextVersion,
      name,
      customerFeeType,
      customerFeeValue: customerFeeValue.toFixed(2),
      specialistFeeType,
      specialistFeeValue: specialistFeeValue.toFixed(2),
      categoryId,
      serviceId,
      currency: PLATFORM_CURRENCY,
      isActive: true,
      createdBy: staff.ctx.user.id,
    })
    .returning();

  await writeFinancialAudit({
    actorId: staff.ctx.user.id,
    actorRole: staff.ctx.user.role,
    action: "fee_policy_created",
    entityType: "fee_policy",
    entityId: row.id,
    afterState: { version: nextVersion, specialistFeeValue, customerFeeValue },
    reason: "new_version_only",
  });

  return NextResponse.json({
    success: true,
    message: "نسخه جدید سیاست کارمزد ثبت شد. قراردادهای قبلی تغییر نمی‌کنند.",
    data: { id: row.id, version: row.version },
  });
}
