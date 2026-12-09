import { NextRequest, NextResponse } from "next/server";
import { and, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { reports, specialistProfiles, messages, reviews, offers } from "@/db/schema";
import { requireCallerUser } from "@/app/api/_lib/slice";
import { enforceRateLimit } from "@/app/api/_lib/rate-limit";
import { RATE_LIMITS } from "@/core/security/rateLimiter";
import { logActivity } from "@/app/api/_lib/activity";
import { createNotification } from "@/app/api/_lib/notify";
import { runWithRlsUserIdentity } from "@/db/rls-identity";

// ─── KARIXO REPORT SYSTEM ──────────────────────────────────────────────────
// Users can report other users, messages, reviews, or offers.
// Reports are stored for staff review.
//
// Security:
//   - Authenticated caller required
//   - Duplicate reports prevented (unique index)
//   - Entity access verified before reporting
//   - No sensitive data stored beyond what's necessary

const VALID_CATEGORIES = [
  "fraud",
  "inappropriate_content",
  "impersonation",
  "spam",
  "violation",
  "other",
] as const;

const VALID_ENTITY_TYPES = ["user", "message", "review", "offer"] as const;

export async function POST(req: NextRequest) {
  const auth = await requireCallerUser(req);
  if (!auth.ok) return auth.res;
  return runWithRlsUserIdentity({ kind: "user", subject: auth.callerUser.user.id }, async () => {

  // Rate limit: 10 reports per hour per user
  const rateLimitResponse = await enforceRateLimit(
    req,
    "report:create",
    { max: 10, windowMs: 3_600_000 },
    auth.callerUser.user.id
  );
  if (rateLimitResponse) return rateLimitResponse;

  try {
    const body = await req.json();
    const entityType = String(body.entityType ?? "").trim();
    const entityId = String(body.entityId ?? "").trim();
    const category = String(body.category ?? "").trim();
    const description = body.description ? String(body.description).trim().slice(0, 1000) : null;
    const evidence = Array.isArray(body.evidence) ? body.evidence.slice(0, 5) : [];

    // Validation
    if (!entityType || !entityId || !category) {
      return NextResponse.json(
        { error: "VALIDATION_ERROR", message: "نوع، شناسه و دسته‌بندی گزارش الزامی است" },
        { status: 400 }
      );
    }

    if (!VALID_ENTITY_TYPES.includes(entityType as never)) {
      return NextResponse.json(
        { error: "VALIDATION_ERROR", message: "نوع گزارش نامعتبر است" },
        { status: 400 }
      );
    }

    if (!VALID_CATEGORIES.includes(category as never)) {
      return NextResponse.json(
        { error: "VALIDATION_ERROR", message: "دسته‌بندی گزارش نامعتبر است" },
        { status: 400 }
      );
    }

    // Resolve reported user ID based on entity type
    let reportedUserId: string | null = null;

    if (entityType === "user") {
      // Reporting a user directly. users is row-level secured (0102): an
      // ordinary caller cannot SELECT another user's row, so the existence
      // check runs through the identity-bound definer helper from 0102 —
      // false for unscoped connections, true only for live (non-deleted)
      // targets. No user data leaves the database, only the boolean.
      const visibility = await db.execute(
        sql`SELECT public.karixo_rls_report_target_visible(${entityId}) AS visible`
      );
      const targetVisible =
        (visibility as unknown as { rows: Array<{ visible: boolean }> }).rows[0]?.visible === true;
      if (!targetVisible) {
        return NextResponse.json(
          { error: "NOT_FOUND", message: "کاربر مورد نظر یافت نشد" },
          { status: 404 }
        );
      }
      // Cannot report yourself
      if (entityId === auth.callerUser.user.id) {
        return NextResponse.json(
          { error: "FORBIDDEN", message: "نمی‌توانید خودتان را گزارش کنید" },
          { status: 403 }
        );
      }
      reportedUserId = entityId;
    } else if (entityType === "message") {
      const [msg] = await db
        .select({ senderId: messages.senderId })
        .from(messages)
        .where(eq(messages.id, entityId))
        .limit(1);
      if (!msg) {
        return NextResponse.json(
          { error: "NOT_FOUND", message: "پیام مورد نظر یافت نشد" },
          { status: 404 }
        );
      }
      reportedUserId = msg.senderId;
    } else if (entityType === "review") {
      const [rev] = await db
        .select({ reviewerId: reviews.reviewerId })
        .from(reviews)
        .where(eq(reviews.id, entityId))
        .limit(1);
      if (!rev) {
        return NextResponse.json(
          { error: "NOT_FOUND", message: "نظر مورد نظر یافت نشد" },
          { status: 404 }
        );
      }
      reportedUserId = rev.reviewerId;
    } else if (entityType === "offer") {
      const [off] = await db
        .select({ userId: offers.userId })
        .from(offers)
        .where(eq(offers.id, entityId))
        .limit(1);
      if (!off) {
        return NextResponse.json(
          { error: "NOT_FOUND", message: "پیشنهاد مورد نظر یافت نشد" },
          { status: 404 }
        );
      }
      reportedUserId = off.userId;
    }

    // Create the report
    const [report] = await db
      .insert(reports)
      .values({
        reporterId: auth.callerUser.user.id,
        entityType,
        entityId,
        reportedUserId,
        category,
        description,
        evidence: evidence.map((e: unknown) => String(e).slice(0, 500)),
        status: "pending",
      })
      .returning();

    // Log activity
    await logActivity({
      userId: auth.callerUser.user.id,
      action: "report_submitted",
      entityType: "report",
      entityId: report.id,
      metadata: { reportedEntityType: entityType, reportedEntityId: entityId, category },
    });

    return NextResponse.json({
      success: true,
      message: "گزارش شما با موفقیت ثبت شد. تیم بررسی در اسرع وقت آن را بررسی خواهد کرد.",
      data: { id: report.id, status: report.status },
    });
  } catch (err) {
    // Handle duplicate report
    const dbErr = err as { code?: string; cause?: { code?: string } };
    if (dbErr.code === "23505" || dbErr.cause?.code === "23505") {
      return NextResponse.json(
        { error: "DUPLICATE_REPORT", message: "شما قبلاً این مورد را گزارش کرده‌اید" },
        { status: 409 }
      );
    }
    console.error("[report] Error:", err);
    return NextResponse.json(
      { error: "REPORT_ERROR", message: "خطا در ثبت گزارش" },
      { status: 500 }
    );
  }
  });
}
