import { NextRequest, NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { agentAuditLogs } from "@/db/schema";
import { requirePlatformAdminAccess } from "../../../../_lib/authorization";
import { ensureAuthSchema } from "@/db/ensure-auth-schema";

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const staff = await requirePlatformAdminAccess(req);
  if (!staff.ok) return staff.res;

  try {
    const { id } = await params;
    const { status, reviewNote } = await req.json();

    if (!status || !["approved", "overridden", "rejected"].includes(status)) {
      return NextResponse.json(
        { error: "VALIDATION_ERROR", message: "وضعیت بازنگری نامعتبر است (approved/overridden/rejected)" },
        { status: 400 }
      );
    }

    await ensureAuthSchema();

    const [updated] = await db
      .update(agentAuditLogs)
      .set({
        status,
        reviewNote: reviewNote ? String(reviewNote).trim() : null,
        reviewedBy: staff.ctx.user.id,
        updatedAt: new Date(),
      })
      .where(eq(agentAuditLogs.id, id))
      .returning();

    if (!updated) {
      return NextResponse.json(
        { error: "NOT_FOUND", message: "گزارش ایجنت یافت نشد" },
        { status: 404 }
      );
    }

    return NextResponse.json({
      success: true,
      message: "بازنگری تصمیم ایجنت با موفقیت ثبت شد",
      data: updated,
    });
  } catch (err) {
    console.error("[api/agent/logs/review] error:", err);
    return NextResponse.json(
      { error: "REVIEW_ERROR", message: "خطا در ثبت بازنگری ایجنت" },
      { status: 500 }
    );
  }
}
