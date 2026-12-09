import { NextRequest, NextResponse } from "next/server";
import { and, desc, eq, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { db } from "@/db";
import {
  requests,
  reviews,
  specialistProfiles,
  users,
} from "@/db/schema";
import { getCaller } from "../_lib/session";
import { notificationService } from "@/services/notification/notification-service";
import { withRlsUserTransaction } from "@/db/rls-identity";
import { signedProfileTxCall } from "@/services/profile/signed-profile-db";
import { parsePage } from "../_lib/pagination";

// Second join onto users for the reviewed specialist's display name.
const specialistUsers = alias(users, "specialist_users");

// ─── KARIXO REVIEWS API (PostgreSQL-backed) ─────────────────────────────────
// Reviews live in the `reviews` table — the mock store is gone. Each POST
// atomically re-computes the specialist's rating + review count from the
// real rows (DB is the single source of truth).

export interface ReviewOutput {
  id: string;
  requestId: string;
  specialistId: string;
  specialistName: string | null;
  reviewerName: string | null;
  rating: number;
  comment: string | null;
  createdAt: string;
}

async function serializeReviews(rows: Array<{
  review: typeof reviews.$inferSelect;
  specialistFirstName: string | null;
  specialistLastName: string | null;
  reviewerFirstName: string | null;
  reviewerLastName: string | null;
}>): Promise<ReviewOutput[]> {
  return rows.map((row) => ({
    id: row.review.id,
    requestId: row.review.requestId,
    specialistId: row.review.specialistId,
    specialistName:
      `${row.specialistFirstName ?? ""} ${row.specialistLastName ?? ""}`.trim() || null,
    reviewerName:
      `${row.reviewerFirstName ?? ""} ${row.reviewerLastName ?? ""}`.trim() || null,
    rating: row.review.rating,
    comment: row.review.comment,
    createdAt: row.review.createdAt.toISOString(),
  }));
}

export async function GET(req: NextRequest) {
  const url = new URL(req.url);
  const specialistId = url.searchParams.get("specialistId");
  const page = parsePage(url.searchParams.get("page"));

  // Public reads expose only non-reported reviews and are always bounded.
  const conditions = [eq(reviews.isReported, false)];
  if (specialistId) conditions.push(eq(reviews.specialistId, specialistId));

  const rows = await db
    .select({
      review: reviews,
      specialistFirstName: specialistUsers.firstName,
      specialistLastName: specialistUsers.lastName,
      reviewerFirstName: users.firstName,
      reviewerLastName: users.lastName,
    })
    .from(reviews)
    .leftJoin(specialistProfiles, eq(reviews.specialistId, specialistProfiles.id))
    .leftJoin(specialistUsers, eq(specialistProfiles.userId, specialistUsers.id))
    .leftJoin(users, eq(reviews.reviewerId, users.id))
    .where(and(...conditions))
    .orderBy(desc(reviews.createdAt))
    .limit(50)
    .offset((page - 1) * 50);

  return NextResponse.json({ success: true, data: await serializeReviews(rows) }, { headers: { "Cache-Control": "no-store" } });
}

export async function POST(req: NextRequest) {
  const body = await req.json();

  const caller = await getCaller(req);
  if (!caller) {
    return NextResponse.json(
      { error: "UNAUTHORIZED", message: "لطفا وارد شوید" },
      { status: 401 }
    );
  }

  // Validate rating (1–5) and comment; mirror the review form's own rules so
  // malformed submissions are rejected at the API boundary too.
  const rating = Number(body.rating);
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
    return NextResponse.json(
      { error: "VALIDATION_ERROR", message: "امتیاز باید عددی بین ۱ تا ۵ باشد" },
      { status: 400 }
    );
  }
  const comment = String(body.comment || "").trim();
  if (comment.length < 3) {
    return NextResponse.json(
      { error: "VALIDATION_ERROR", message: "متن نظر کوتاه است" },
      { status: 400 }
    );
  }
  if (!body.requestId || typeof body.requestId !== "string") {
    return NextResponse.json(
      { error: "VALIDATION_ERROR", message: "شناسه درخواست الزامی است" },
      { status: 400 }
    );
  }

  // Ownership: only the customer who owns the request may review it.
  // The request is resolved from PostgreSQL (single source of truth).
  const [request] = await db
    .select()
    .from(requests)
    .where(eq(requests.id, String(body.requestId)))
    .limit(1);
  if (!request) {
    return NextResponse.json(
      { error: "NOT_FOUND", message: "درخواست یافت نشد" },
      { status: 404 }
    );
  }
  const isStaff = ["admin", "super_admin"].includes(caller.role);
  if (!isStaff && request.userId !== caller.id) {
    return NextResponse.json(
      { error: "FORBIDDEN", message: "شما اجازه ثبت نظر برای این درخواست را ندارید" },
      { status: 403 }
    );
  }

  // Lifecycle gate (M14 hardening): reviews unlock only AFTER the customer
  // confirms completion — never during earlier stages (created, offers,
  // selected, in progress, cancelled, …). This protects the trust system.
  if (!["customer_confirmed", "settled"].includes(request.status)) {
    return NextResponse.json(
      {
        error: "REVIEW_NOT_AVAILABLE",
        message: "ثبت نظر فقط پس از تایید پایان کار امکان‌پذیر است",
      },
      { status: 403 }
    );
  }

  // The reviewed specialist is derived from the request itself — the
  // selected specialist is the single source of truth. A client-supplied
  // specialistId (legacy field, kept for API compatibility) is never trusted
  // and never used; deriving server-side removes a whole class of 400s where
  // the client happened to send a stale/mismatched id.
  const selectedSpecialistId = request.selectedSpecialistId ?? undefined;
  if (!selectedSpecialistId) {
    return NextResponse.json(
      { error: "VALIDATION_ERROR", message: "برای این درخواست متخصصی انتخاب نشده است" },
      { status: 400 }
    );
  }

  try {
    // Insert + recompute the specialist's rating/review count atomically.
    // The DB unique index (request, specialist) backstops duplicates.
    const result = await withRlsUserTransaction(db, { kind: "user", subject: caller.id }, async (tx) => {
      const [existing] = await tx
        .select({ id: reviews.id })
        .from(reviews)
        .where(
          and(
            eq(reviews.requestId, request.id),
            eq(reviews.specialistId, selectedSpecialistId)
          )
        )
        .limit(1);
      if (existing) {
        return { kind: "duplicate" as const };
      }

      const [inserted] = await tx
        .insert(reviews)
        .values({
          requestId: request.id,
          reviewerId: caller.id,
          specialistId: selectedSpecialistId,
          rating,
          comment,
        })
        .returning();

      const [agg] = await tx
        .select({
          avg: sql<number>`avg(${reviews.rating})`,
          total: sql<number>`count(*)`,
        })
        .from(reviews)
        .where(eq(reviews.specialistId, selectedSpecialistId));

      const aggregate = await signedProfileTxCall<{ rows: Array<{ updated: boolean }> }>(
        tx,
        (xid, nonce) => `karixo.profile.review.aggregate.v1|${xid}|${nonce}|${selectedSpecialistId}|${caller.id}`,
        (xid, nonce, signature) => sql`SELECT public.karixo_profile_recompute_review_stats(
          ${selectedSpecialistId},${xid}::bigint,${nonce}::uuid,${signature}) AS updated`,
      );
      if (aggregate.rows[0]?.updated !== true) throw new Error("REVIEW_AGGREGATE_NOT_AUTHORIZED");

      return { kind: "ok" as const, inserted };
    });

    if (result.kind === "duplicate") {
      return NextResponse.json(
        { error: "DUPLICATE_REVIEW", message: "شما قبلاً برای این درخواست نظر ثبت کرده‌اید" },
        { status: 409 }
      );
    }

    // Notify specialist about new review (non-fatal)
    try {
      const [specialistProfile] = await db
        .select({ userId: specialistProfiles.userId })
        .from(specialistProfiles)
        .where(eq(specialistProfiles.id, selectedSpecialistId))
        .limit(1);
      if (specialistProfile) {
        await notificationService.send({
          userId: specialistProfile.userId,
          actorUserId: caller.id,
          operation: "review_event",
          type: "request",
          title: "نظر جدید دریافت شد",
          body: `مشتری برای پروژه امتیاز ${rating} ثبت کرد`,
          link: `/specialist/projects`,
        });
      }
    } catch {
      // non-fatal
    }

    return NextResponse.json({
      success: true,
      message: "نظر شما با موفقیت ثبت شد",
      data: {
        id: result.inserted.id,
        requestId: result.inserted.requestId,
        specialistId: result.inserted.specialistId,
        rating: result.inserted.rating,
        comment: result.inserted.comment,
        createdAt: result.inserted.createdAt.toISOString(),
      },
    });
  } catch (err) {
    const dbErr = err as { code?: string; cause?: { code?: string } };
    if (dbErr.code === "23505" || dbErr.cause?.code === "23505") {
      return NextResponse.json(
        { error: "DUPLICATE_REVIEW", message: "شما قبلاً برای این درخواست نظر ثبت کرده‌اید" },
        { status: 409 }
      );
    }
    return NextResponse.json(
      { error: "REVIEW_ERROR", message: "خطا در ثبت نظر" },
      { status: 500 }
    );
  }
}
