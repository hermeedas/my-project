import { NextRequest, NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { services, serviceRiskOverrides } from "@/db/schema";
import { requireStaffAccess } from "../../../../_lib/authorization";
import { logActivity } from "../../../../_lib/activity";

const RISK_LEVELS = ["LOW", "MEDIUM", "HIGH", "CRITICAL"] as const;
type RiskLevel = (typeof RISK_LEVELS)[number];

// ─── ADMIN: UPDATE / (DE)ACTIVATE / RE-RISK A SPECIALTY ────────────────────
// PATCH /api/admin/catalog/services/[id]
//   { name?, isActive?, sortOrder?, riskLevel?, requiresLicense?, reasonFa? }
//
// Renaming and (de)activation are direct row updates. Risk changes go to the
// `service_risk_overrides` table (upsert) — never to qualification history.
// Past reviews are NOT re-litigated; the new tier governs future evaluations.

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const staff = await requireStaffAccess(req, "admin.services.manage");
  if (!staff.ok) return staff.res;

  const { id } = await params;
  const [service] = await db
    .select()
    .from(services)
    .where(eq(services.id, id))
    .limit(1);
  if (!service) {
    return NextResponse.json({ error: "NOT_FOUND", message: "خدمت یافت نشد" }, { status: 404 });
  }

  try {
    const body = await req.json();

    // ── Display / lifecycle fields ─────────────────────────────────────
    const patch: Partial<typeof services.$inferInsert> = {};
    if (body.name !== undefined) {
      const name = String(body.name).trim();
      if (name.length < 2 || name.length > 200) {
        return NextResponse.json({ error: "VALIDATION_ERROR", message: "نام خدمت باید بین ۲ تا ۲۰۰ کاراکتر باشد" }, { status: 400 });
      }
      patch.name = name;
    }
    if (body.isActive !== undefined) patch.isActive = body.isActive === true;
    if (body.sortOrder !== undefined) {
      const sortOrder = Number(body.sortOrder);
      if (!Number.isFinite(sortOrder) || sortOrder < 0 || sortOrder > 99999) {
        return NextResponse.json({ error: "VALIDATION_ERROR", message: "ترتیب نامعتبر است" }, { status: 400 });
      }
      patch.sortOrder = Math.trunc(sortOrder);
    }

    // ── Risk decision (optional; goes to the overrides table) ──────────
    let riskPatch:
      | { riskLevel: RiskLevel; requiresLicense: boolean; reasonFa: string }
      | null = null;
    if (body.riskLevel !== undefined || body.requiresLicense !== undefined || body.reasonFa !== undefined) {
      // Read current effective decision as the baseline for partial updates.
      const [existingOverride] = await db
        .select()
        .from(serviceRiskOverrides)
        .where(eq(serviceRiskOverrides.serviceId, id))
        .limit(1);
      const riskLevel = String(body.riskLevel ?? existingOverride?.riskLevel ?? "").trim().toUpperCase() as RiskLevel;
      const requiresLicense =
        body.requiresLicense !== undefined
          ? body.requiresLicense === true
          : existingOverride?.requiresLicense === true;
      const reasonFa = String(body.reasonFa ?? existingOverride?.reasonFa ?? "").trim();
      if (!RISK_LEVELS.includes(riskLevel)) {
        return NextResponse.json(
          { error: "VALIDATION_ERROR", message: "سطح ریسک باید یکی از LOW / MEDIUM / HIGH / CRITICAL باشد" },
          { status: 400 }
        );
      }
      if (requiresLicense && riskLevel !== "CRITICAL") {
        return NextResponse.json(
          { error: "VALIDATION_ERROR", message: "خدمت دارای مجوز قانونی باید در سطح ریسک CRITICAL باشد" },
          { status: 400 }
        );
      }
      if (reasonFa.length < 4 || reasonFa.length > 500) {
        return NextResponse.json(
          { error: "VALIDATION_ERROR", message: "دلیل سطح ریسک الزامی است (۴ تا ۵۰۰ کاراکتر)" },
          { status: 400 }
        );
      }
      riskPatch = { riskLevel, requiresLicense, reasonFa };
    }

    await db.transaction(async (tx) => {
      if (Object.keys(patch).length > 0) {
        await tx
          .update(services)
          .set({ ...patch, updatedAt: new Date() })
          .where(eq(services.id, id));
      }
      if (riskPatch) {
        await tx
          .insert(serviceRiskOverrides)
          .values({
            serviceId: id,
            riskLevel: riskPatch.riskLevel,
            requiresLicense: riskPatch.requiresLicense,
            reasonFa: riskPatch.reasonFa,
            createdBy: staff.ctx.user.id,
          })
          .onConflictDoUpdate({
            target: serviceRiskOverrides.serviceId,
            set: {
              riskLevel: riskPatch.riskLevel,
              requiresLicense: riskPatch.requiresLicense,
              reasonFa: riskPatch.reasonFa,
              updatedAt: new Date(),
            },
          });
      }
    });

    await logActivity({
      userId: staff.ctx.user.id,
      action: "catalog_service_updated",
      entityType: "service",
      entityId: id,
      metadata: {
        name: patch.name,
        isActive: patch.isActive,
        sortOrder: patch.sortOrder,
        risk: riskPatch,
      },
    });

    return NextResponse.json({ success: true, message: "خدمت به‌روزرسانی شد" });
  } catch {
    return NextResponse.json({ error: "UPDATE_ERROR", message: "خطا در به‌روزرسانی خدمت" }, { status: 500 });
  }
}
