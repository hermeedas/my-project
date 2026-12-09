import { NextRequest, NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { randomBytes } from "crypto";
import { db } from "@/db";
import { offers, requests } from "@/db/schema";
import { createNotification } from "../_lib/notify";
import { logActivity } from "../_lib/activity";
import { checkServiceEligibility } from "@/core/trust/qualification-db";
import { requireCapability } from "../_lib/capability";
import {
  fetchOffersForCaller,
  withCallerUser,
} from "../_lib/slice";

export async function GET(req: NextRequest) {
  return withCallerUser(req, async (auth) => {

  const url = new URL(req.url);
  const result = await fetchOffersForCaller(auth.callerUser, {
    requestId: url.searchParams.get("requestId") ?? undefined,
    specialistId: url.searchParams.get("specialistId") ?? undefined,
    status: url.searchParams.get("status") ?? undefined,
  });

  if ("error" in result) {
    return NextResponse.json(
      { error: result.error, message: result.message },
      { status: result.status }
    );
  }

  return NextResponse.json({ success: true, data: { offers: result.offers } });
  });
}

export async function POST(req: NextRequest) {
  return withCallerUser(req, async (auth) => {

  // ── Central capability gate (F-1 remediation) ─────────────────────────
  // The gate is the OUTER authorization check and runs BEFORE the request
  // body is parsed. The gate reads only the SESSION (cookies) and the
  // database (specialist profile, qualifications, claims), so it does not
  // need the body. Running it first means an unauthorized caller cannot
  // consume server resources to parse a malicious body (large payload,
  // deeply nested JSON, etc.) before being refused.
  //
  // The `offers` capability is the registry's single source of truth for
  // "may this caller create offers?". `requireCapability` re-runs on
  // every request (§I.3.4, fixes F-13 staleness) and folds:
  //   - role check (specialist-only)
  //   - account-blocked check (suspended / deleted / inactive)
  //   - identity check (verificationStatus ∈ APPROVED)
  //   - service eligibility (any ONE claimed service being OK)
  // The per-service eligibility check below is INTENTIONALLY KEPT because
  // it answers a different question: "is THIS specialist eligible for
  // THIS request's service?" The resolver iterates the specialist's
  // claimed services, so a specialist qualified for service A could
  // otherwise slip through step 7 with an offer on a request for service
  // B that they cannot legally bid on. See `resolveCapabilities` step 7.
  const capGate = await requireCapability(auth.callerUser, "offers");
  if (!capGate.ok) return capGate.res;
  const profileId = capGate.specialistId;

  try {
    const body = await req.json();

    // Input validation (same rules as the previous layer).
    const price = Number(body.price);
    const estimatedDays = Number(body.estimatedDays) || 1;
    if (!Number.isFinite(price) || price < 10000 || price > 1000000000) {
      return NextResponse.json(
        { error: "VALIDATION_ERROR", message: "قیمت پیشنهاد نامعتبر است" },
        { status: 400 }
      );
    }
    if (!Number.isFinite(estimatedDays) || estimatedDays < 1 || estimatedDays > 365) {
      return NextResponse.json(
        { error: "VALIDATION_ERROR", message: "زمان انجام باید بین ۱ تا ۳۶۵ روز باشد" },
        { status: 400 }
      );
    }
    if (!body.description || String(body.description).trim().length < 10) {
      return NextResponse.json(
        { error: "VALIDATION_ERROR", message: "توضیحات پیشنهاد باید حداقل ۱۰ کاراکتر باشد" },
        { status: 400 }
      );
    }
    if (!body.requestId) {
      return NextResponse.json(
        { error: "VALIDATION_ERROR", message: "شناسه درخواست الزامی است" },
        { status: 400 }
      );
    }

    // Optional attachments: URLs produced by the global upload endpoint.
    const attachments = Array.isArray(body.attachments)
      ? body.attachments
          .map((a: unknown) => String(a).trim())
          .filter((a: string) => a.startsWith("/mock-storage/") || a.startsWith("https://") || a.startsWith("http://"))
          .slice(0, 10)
      : [];

    // The request must exist and be open for offers.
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
    if (!["waiting_for_offers", "offers_received"].includes(request.status)) {
      return NextResponse.json(
        { error: "REQUEST_CLOSED", message: "این درخواست دیگر امکان دریافت پیشنهاد ندارد" },
        { status: 409 }
      );
    }

    // ── Per-service qualification gate (identity ≠ qualification) ──────────
    // The identity gate above answers "who you are"; this gate answers "may
    // you do THIS service". The qualification is resolved server-side from
    // specialist_service_qualifications — a client-supplied badge or
    // verification flag is never trusted here. Requests without a service
    // (generic) remain gated by identity only.
    if (request.serviceId) {
      const serviceEligibility = await checkServiceEligibility(db, {
        specialistId: profileId,
        // Identity gate above already passed for the caller's profile.
        identityApproved: true,
        serviceId: request.serviceId,
      });
      if (!serviceEligibility.allowed) {
        return NextResponse.json(
          {
            error:
              serviceEligibility.code === "LICENSE_REQUIRED"
                ? "LICENSE_REQUIRED"
                : "QUALIFICATION_REQUIRED",
            message: serviceEligibility.messageFa,
          },
          { status: 403 }
        );
      }
    }

    const newOffer = {
      // FORENSIC FIX (audit round 2): `Date.now()` alone could collide for
      // two offers created in the same millisecond. Adopt the repo's
      // established timestamp + random-bytes pattern (sessions,
      // bookings) so two concurrent submissions never collide on the
      // primary key.
      id: `off_${Date.now()}_${randomBytes(4).toString("hex")}`,
      requestId: request.id,
      specialistId: profileId,
      userId: auth.callerUser.user.id,
      price: price.toFixed(2),
      estimatedDays,
      description: String(body.description).trim(),
      attachments,
      status: "pending" as const,
      createdAt: new Date(),
      updatedAt: new Date(),
    };

    try {
      const inserted = await db.transaction(async (tx) => {
        // Serialize against request expiry. Do not insert an offer using a
        // status that was only checked before this transaction.
        const [current] = await tx.select({ status: requests.status }).from(requests)
          .where(eq(requests.id, request.id)).for("update");
        if (!current || !["waiting_for_offers", "offers_received"].includes(current.status)) return null;
        const [row] = await tx.insert(offers).values(newOffer).returning();
        return row;
      });
      if (!inserted) {
        return NextResponse.json(
          { error: "REQUEST_UNAVAILABLE", message: "این درخواست دیگر پیشنهاد نمی‌پذیرد" },
          { status: 409 },
        );
      }

      // Notify the request owner that a new offer arrived.
      await createNotification({
        userId: request.userId,
        actorUserId: auth.callerUser.user.id,
        operation: "offer_event",
        type: "offer",
        title: "پیشنهاد جدید دریافت شد",
        body: `متخصص ${auth.callerUser.user.firstName ?? ""} ${auth.callerUser.user.lastName ?? ""} برای درخواست «${request.title}» پیشنهاد ارسال کرد`,
        link: `/client/requests/${request.id}`,
      });
      await logActivity({
        userId: auth.callerUser.user.id,
        action: "offer_created",
        entityType: "offer",
        entityId: inserted.id,
        metadata: { requestId: request.id, price },
      });

      return NextResponse.json({
        success: true,
        message: "پیشنهاد شما با موفقیت ثبت شد",
        data: {
          ...inserted,
          price: Number(inserted.price),
          specialistName: `${auth.callerUser.user.firstName ?? ""} ${auth.callerUser.user.lastName ?? ""}`.trim(),
        },
      });
    } catch (err) {
      // The DB partial unique index backstops the application-level duplicate
      // check (race-safe): one active offer per specialist per request.
      // Drizzle wraps pg errors — the SQLSTATE code lives on err.cause.
      const dbErr = err as { code?: string; cause?: { code?: string } };
      const isUniqueViolation = dbErr.code === "23505" || dbErr.cause?.code === "23505";
      if (isUniqueViolation) {
        return NextResponse.json(
          { error: "DUPLICATE_OFFER", message: "شما قبلاً برای این درخواست پیشنهاد ثبت کرده‌اید" },
          { status: 409 }
        );
      }
      throw err;
    }
  } catch {
    return NextResponse.json(
      { error: "VALIDATION_ERROR", message: "اطلاعات پیشنهاد معتبر نیست" },
      { status: 400 }
    );
  }
  });
}
