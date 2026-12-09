import { NextRequest, NextResponse } from "next/server";
import { and, eq, ne } from "drizzle-orm";
import { db } from "@/db";
import { offers, requests, conversations, specialistProfiles } from "@/db/schema";
import { createContractFromAcceptance } from "@/services/finance/contract-service";
import { createNotification } from "../../../_lib/notify";
import { logActivity } from "../../../_lib/activity";
import { requireCallerUser } from "../../../_lib/slice";
import { runWithRlsUserIdentity } from "@/db/rls-identity";

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;

  const auth = await requireCallerUser(req);
  if (!auth.ok) return auth.res;
  return runWithRlsUserIdentity({ kind: "user", subject: auth.callerUser.user.id }, async () => {

  // Specialists can never accept offers (M4 guarantee).
  if (auth.callerUser.user.role === "specialist") {
    return NextResponse.json(
      { error: "FORBIDDEN", message: "متخصص نمی‌تواند پیشنهاد را بپذیرد" },
      { status: 403 }
    );
  }

  try {
    // Atomic accept: offer status + request state must commit together.
    const result = await db.transaction(async (tx) => {
      const [offer] = await tx
        .select()
        .from(offers)
        .where(eq(offers.id, id))
        .for("update")
        .limit(1);
      if (!offer) {
        return { kind: "not_found" as const };
      }

      // Load the related request under lock too.
      const [request] = await tx
        .select()
        .from(requests)
        .where(eq(requests.id, offer.requestId))
        .for("update")
        .limit(1);
      if (!request) {
        return { kind: "request_not_found" as const };
      }

      // Ownership: only the request owner (or staff) may accept.
      const isStaff = ["admin", "super_admin"].includes(auth.callerUser.user.role);
      if (!isStaff && request.userId !== auth.callerUser.user.id) {
        return { kind: "forbidden" as const };
      }

      if (offer.status === "accepted") {
        return { kind: "already_accepted" as const };
      }
      if (offer.status === "withdrawn" || offer.status === "rejected") {
        return { kind: "not_acceptable" as const };
      }

      // The request must still be in an offer-acceptable state.
      if (!["waiting_for_offers", "offers_received"].includes(request.status)) {
        return { kind: "state_conflict" as const };
      }

      const now = new Date();
      await tx
        .update(offers)
        .set({ status: "accepted", updatedAt: now })
        .where(eq(offers.id, id));

      // M14.1: when a specialist is chosen, every OTHER pending offer on the
      // same request is REJECTED atomically (the customer's decision). The
      // `expired` status is reserved for offers whose request left the
      // marketplace without a decision (cancelled, closed, …).
      await tx
        .update(offers)
        .set({ status: "rejected", updatedAt: now })
        .where(
          and(
            eq(offers.requestId, offer.requestId),
            eq(offers.status, "pending"),
            ne(offers.id, id)
          )
        );

      await tx
        .update(requests)
        .set({
          status: "specialist_selected",
          selectedSpecialistId: offer.specialistId,
          selectedOfferId: offer.id,
          updatedAt: now,
        })
        .where(eq(requests.id, offer.requestId));

      // Open the conversation channel as part of the same atomic operation:
      // request lifecycle (specialist_selected) → communication channel.
      //
      // FORENSIC FIX (audit round 2): the previous participantIds was
      // [request.userId, auth.callerUser.user.id]. When a staff member
      // accepts on behalf of a customer, the staff's user id ended up in
      // participantIds and the specialist's was missing — so the specialist
      // could not be authorised for realtime updates on the conversation.
      // Resolve the specialist's userId and include both parties
      // explicitly. The caller (staff or customer) is irrelevant to the
      // conversation; the two parties are the request owner and the
      // selected specialist.
      const [specialistForConv] = await tx
        .select({ userId: specialistProfiles.userId })
        .from(specialistProfiles)
        .where(eq(specialistProfiles.id, offer.specialistId))
        .limit(1);
      const convParticipants = [request.userId, specialistForConv?.userId].filter(
        (id): id is string => Boolean(id)
      );
      await tx
        .insert(conversations)
        .values({
          id: `conv_${offer.requestId}`,
          requestId: offer.requestId,
          customerId: request.userId,
          specialistId: offer.specialistId,
          status: "active",
          participantIds: convParticipants,
        })
        .onConflictDoNothing();

      await createContractFromAcceptance(tx as never, {
        requestId: request.id,
        offerId: offer.id,
        customerUserId: request.userId,
        specialistId: offer.specialistId,
        price: offer.price,
        categoryId: request.categoryId,
        serviceId: request.serviceId,
      });

      return { kind: "ok" as const, offerId: id, specialistId: offer.specialistId };
    });

    switch (result.kind) {
      case "not_found":
        return NextResponse.json(
          { error: "NOT_FOUND", message: "پیشنهاد یافت نشد" },
          { status: 404 }
        );
      case "request_not_found":
        return NextResponse.json(
          { error: "NOT_FOUND", message: "درخواست مرتبط با این پیشنهاد یافت نشد" },
          { status: 404 }
        );
      case "forbidden":
        return NextResponse.json(
          { error: "FORBIDDEN", message: "این درخواست متعلق به شما نیست" },
          { status: 403 }
        );
      case "already_accepted":
        return NextResponse.json({
          success: true,
          message: "این پیشنهاد قبلاً پذیرفته شده است",
          data: { offerId: id, status: "accepted", nextStep: "payment" },
        });
      case "not_acceptable":
        return NextResponse.json(
          { error: "OFFER_NOT_ACCEPTABLE", message: "این پیشنهاد دیگر قابل پذیرش نیست" },
          { status: 409 }
        );
      case "state_conflict":
        return NextResponse.json(
          { error: "REQUEST_STATE_CONFLICT", message: "وضعیت درخواست اجازه پذیرش پیشنهاد را نمی‌دهد" },
          { status: 409 }
        );
      case "ok":
        // Notify the accepted specialist (non-fatal).
        const [specProfile] = await db
          .select({ userId: specialistProfiles.userId })
          .from(specialistProfiles)
          .where(eq(specialistProfiles.id, result.specialistId))
          .limit(1);
        if (specProfile) {
          await createNotification({
            userId: specProfile.userId,
            actorUserId: auth.callerUser.user.id,
            operation: "offer_event",
            type: "offer",
            title: "پیشنهاد شما پذیرفته شد",
            body: "مشتری پیشنهاد شما را پذیرفت. قرارداد خدمت ثبت شد.",
            link: `/specialist/offers`,
          });
        }
        await logActivity({
          userId: auth.callerUser.user.id,
          action: "offer_accepted",
          entityType: "offer",
          entityId: result.offerId,
        });
        return NextResponse.json({
          success: true,
          message: "پیشنهاد پذیرفته شد. برای ادامه، پرداخت را انجام دهید.",
          data: { offerId: result.offerId, status: "accepted", nextStep: "payment" },
        });
    }
  } catch {
    return NextResponse.json(
      { error: "ACCEPT_ERROR", message: "خطا در پذیرش پیشنهاد" },
      { status: 500 }
    );
  }
  });
}
