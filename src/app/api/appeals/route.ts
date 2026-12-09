import { NextRequest, NextResponse } from "next/server";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { db } from "@/db";
import { appeals } from "@/db/schema";
import { withCallerUser } from "../_lib/slice";
import { readChatJson } from "../_lib/chat-access";
import { enforceRateLimit } from "../_lib/rate-limit";
import { RATE_LIMITS } from "@/core/security/rateLimiter";

const PRIVATE = { "Cache-Control": "private, no-store" };
const APPEAL_TARGET_TYPES = new Set(["booking", "bookingId", "verification", "verificationId", "restriction", "accountRestriction"]);

// Appeals may contain account restrictions, identity context, and private evidence.
// All database work runs with the verified caller identity; RLS remains authoritative.
export async function GET(req: NextRequest) {
  return withCallerUser(req, async ({ callerUser }) => {
    const url = new URL(req.url);
    const relatedId = url.searchParams.get("relatedId");
    const isAdmin = callerUser.user.role === "admin" || callerUser.user.role === "super_admin";
    const conditions = isAdmin
      ? (relatedId ? [eq(appeals.relatedId, relatedId)] : [])
      : [eq(appeals.userId, callerUser.user.id)];

    const rows = await db.select().from(appeals)
      .where(conditions.length ? and(...conditions) : undefined)
      .orderBy(desc(appeals.createdAt))
      .limit(50);

    return NextResponse.json({ success: true, data: rows }, { headers: PRIVATE });
  });
}

export async function POST(req: NextRequest) {
  return withCallerUser(req, async ({ callerUser }) => {
    const limited = await enforceRateLimit(req, "appeals:create", RATE_LIMITS.appealCreate, callerUser.user.id);
    if (limited) return limited;

    const body = await readChatJson(req, 16_384);
    if (!body) return NextResponse.json(
      { error: "VALIDATION", message: "اطلاعات درخواست تجدیدنظر معتبر نیست" },
      { status: 400, headers: PRIVATE },
    );
    const { relatedId, relatedType, reason } = body;
    const evidence = body.evidence === undefined ? [] : body.evidence;
    if (typeof relatedId !== "string" || relatedId.length < 1 || relatedId.length > 255 || relatedId.includes("\0") ||
      typeof relatedType !== "string" || !APPEAL_TARGET_TYPES.has(relatedType) ||
      typeof reason !== "string" || reason.trim().length < 10 || reason.trim().length > 5000 ||
      !Array.isArray(evidence) || evidence.length > 10 || evidence.some((item) =>
        typeof item !== "string" || item.trim().length < 1 || item.trim().length > 1000 || item.includes("\0"))) {
      return NextResponse.json(
        { error: "VALIDATION", message: "شناسه، نوع، دلیل یا مستندات درخواست تجدیدنظر معتبر نیست" },
        { status: 400, headers: PRIVATE },
      );
    }

    const target = await db.execute(sql`
      SELECT public.karixo_rls_appeal_target_visible(${relatedType},${relatedId},${callerUser.user.id}) AS visible
    `);
    const targetVisible = (target as unknown as { rows: Array<{ visible: boolean }> }).rows[0]?.visible === true;
    if (!targetVisible) return NextResponse.json(
      { error: "NOT_FOUND", message: "مورد قابل تجدیدنظر برای حساب شما یافت نشد" },
      { status: 404, headers: PRIVATE },
    );

    const [existing] = await db.select({ id: appeals.id }).from(appeals)
      .where(and(
        eq(appeals.userId, callerUser.user.id),
        eq(appeals.relatedId, relatedId),
        eq(appeals.relatedType, relatedType),
        inArray(appeals.status, ["PENDING", "UNDER_REVIEW"]),
      ))
      .limit(1);
    if (existing) return NextResponse.json(
      { error: "DUPLICATE", message: "برای این مورد درخواست تجدیدنظرِ باز وجود دارد" },
      { status: 409, headers: PRIVATE },
    );

    try {
      const [inserted] = await db.insert(appeals).values({
        userId: callerUser.user.id,
        relatedId,
        relatedType,
        reason: reason.trim(),
        evidence: evidence.map((item: string) => item.trim()),
        status: "PENDING",
      }).returning();
      return NextResponse.json(
        { success: true, data: inserted, message: "درخواست تجدیدنظر ثبت شد — وضعیت فعلی محدودیت حذف نمی‌شود تا بررسی شود" },
        { status: 201, headers: PRIVATE },
      );
    } catch (error) {
      if ((error as { code?: string })?.code === "23505") return NextResponse.json(
        { error: "DUPLICATE", message: "برای این مورد درخواست تجدیدنظرِ باز وجود دارد" },
        { status: 409, headers: PRIVATE },
      );
      throw error;
    }
  });
}
