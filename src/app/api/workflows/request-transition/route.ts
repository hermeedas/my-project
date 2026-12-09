import { NextRequest, NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { requests, escrows } from "@/db/schema";
import { analyticsService } from "@/core/services/analyticsService";
import { transitionRequest, type RequestAction, type RequestStatus } from "@/core/workflows/requestStateMachine";
import { transitionEscrow } from "@/core/workflows/escrowStateMachine";
import { getSpecialistProfileForUser, withCallerUser } from "../../_lib/slice";
import { requireCapability } from "../../_lib/capability";
import { notificationService } from "@/services/notification/notification-service";
import { getContractByRequest } from "@/services/finance/contract-service";
import { logActivity } from "../../_lib/activity";

// ─── KARIXO REQUEST TRANSITION (workflow service) ───────────────────────────
// FORENSIC FIX (audit round 3):
//   1. The previous handler did an unguarded `db.update(requests).set(...)`
//      after a non-locking read, so two concurrent transitions could each
//      pass the `request.status === currentStatus` check and both write —
//      last-write-wins, with the loser's transition recorded as the new
//      status even though the state machine validated a different one. The
//      UPDATE is now a compare-and-swap against the validated status.
//   2. No audit log was written. Admin-initiated transitions on a financial
//      workflow are now logged (the activity log is the only place that
//      remembers "admin X changed request Y from state A to state B").

export async function POST(req: NextRequest) {
  return withCallerUser(req, async (auth) => {
  try {

    const body = await req.json();
    const currentStatus = body.currentStatus as RequestStatus;
    const action = body.action as RequestAction;
    const reqId: string = body.requestId || "";
    const completionNote = typeof body.completionNote === "string" ? body.completionNote.trim().slice(0, 2000) : undefined;
    const completionEvidence: string[] = Array.isArray(body.completionEvidence)
      ? body.completionEvidence
          .map((a: unknown) => String(a).trim())
          .filter(
            (a: string) =>
              a.startsWith("/mock-storage/") ||
              a.startsWith("https://") ||
              a.startsWith("http://")
          )
          .slice(0, 10)
      : [];

    if (!currentStatus || !action) {
      return NextResponse.json(
        { error: "VALIDATION_ERROR", message: "وضعیت فعلی و عملیات الزامی هستند" },
        { status: 400 }
      );
    }
    if (!reqId) {
      return NextResponse.json(
        { error: "VALIDATION_ERROR", message: "شناسه درخواست الزامی است" },
        { status: 400 }
      );
    }

    // The actor role comes from the database user — never from the request
    // body (M4 guarantee: no actor-role spoofing).
    const result = transitionRequest(currentStatus, action, auth.callerUser.user.role);

    if (!result.allowed) {
      return NextResponse.json(
        { success: false, message: result.message, data: result },
        { status: 403 }
      );
    }

    // ── OWNERSHIP GATE (security pass) ────────────────────────────────────
    // The request is resolved from PostgreSQL and the caller must actually
    // be allowed to act on THIS request:
    //   - client   → only the request owner
    //   - specialist → only the SELECTED specialist of the request
    //   - staff    → any request
    // Without this, any client could cancel someone else's request and any
    // specialist could start/complete a project they were never assigned to.
    const [request] = await db
      .select()
      .from(requests)
      .where(eq(requests.id, reqId))
      .limit(1);
    if (!request) {
      return NextResponse.json(
        { error: "NOT_FOUND", message: "درخواست یافت نشد" },
        { status: 404 }
      );
    }

    const role = auth.callerUser.user.role;
    const isStaff = ["admin", "super_admin"].includes(role);

    if (role === "client" && !isStaff && request.userId !== auth.callerUser.user.id) {
      return NextResponse.json(
        { error: "FORBIDDEN", message: "این درخواست متعلق به شما نیست" },
        { status: 403 }
      );
    }

    if (role === "specialist" && !isStaff) {
      const profile = await getSpecialistProfileForUser(auth.callerUser.user.id);
      const isSelected = profile && request.selectedSpecialistId === profile.id;
      if (!isSelected) {
        return NextResponse.json(
          { error: "FORBIDDEN", message: "شما متخصص منتخب این پروژه نیستید" },
          { status: 403 }
        );
      }
      // §I.3.4 (fixes F-13): ownership is necessary but not sufficient. The
      // capability is re-resolved on EVERY transition, so a specialist whose
      // identity was revoked or whose qualification was suspended mid-project
      // loses `start_service` / `complete_service` at the next call — not at the
      // next page load. Without this the state machine happily advanced a job
      // belonging to a suspended specialist, and completing a job is what
      // releases escrow.
      const capGate = await requireCapability(auth.callerUser, "jobs");
      if (!capGate.ok) return capGate.res;
    }

    // State consistency: the caller's currentStatus must match the persisted
    // status (prevents racing/stale transitions from silently overwriting).
    if (request.status !== currentStatus) {
      return NextResponse.json(
        { error: "STATE_CONFLICT", message: "وضعیت درخواست تغییر کرده است؛ صفحه را به‌روزرسانی کنید" },
        { status: 409 }
      );
    }

    if (action === "start_service" && request.status === "specialist_selected") {
      const contract = await getContractByRequest(reqId);
      if (!contract || contract.paymentMode !== "post_completion") {
        return NextResponse.json(
          { error: "PAYMENT_POLICY", message: "طبق سیاست پرداخت این خدمت، شروع کار پیش از پرداخت مجاز نیست" },
          { status: 409 }
        );
      }
    }
    if (action === "unlock_contact" && request.status === "specialist_selected") {
      const contract = await getContractByRequest(reqId);
      if (!contract || contract.contactUnlockRule !== "on_contract") {
        return NextResponse.json(
          { error: "PAYMENT_POLICY", message: "آزادسازی تماس برای این قرارداد منوط به پرداخت است" },
          { status: 409 }
        );
      }
    }

    // ── Persist the new status + completion metadata (if any) ────────────
    // For service_completed we store specialist's completion note/evidence and timestamp.
    // This makes completion auditable and generic for any service type (online/offline/etc).
    const now = new Date();
    const updateData: any = { status: result.nextStatus, updatedAt: now };

    if (action === "complete_service") {
      if (completionNote) updateData.completionNote = completionNote;
      if (completionEvidence.length > 0) updateData.completionEvidence = completionEvidence;
      updateData.completedAt = now;
    }

    // Compare-and-swap: only the request whose status still matches the
    // status we validated is updated. If a concurrent transition won the
    // race, we report 409 instead of silently applying a transition from
    // stale state.
    const [updatedRow] = await db
      .update(requests)
      .set(updateData)
      .where(and(eq(requests.id, reqId), eq(requests.status, currentStatus)))
      .returning({ id: requests.id, status: requests.status });
    if (!updatedRow) {
      return NextResponse.json(
        { error: "STATE_CONFLICT", message: "وضعیت درخواست همزمان تغییر کرده است؛ دوباره تلاش کنید" },
        { status: 409 }
      );
    }

    // Audit log — every transition is recorded with actor + before/after.
    // Admin and staff transitions on a financial workflow were previously
    // invisible, which is the exact audit gap this row closes.
    await logActivity({
      userId: auth.callerUser.user.id,
      action: `request_transition_${action}`,
      entityType: "request",
      entityId: reqId,
      metadata: {
        fromStatus: currentStatus,
        toStatus: result.nextStatus,
        completionNote: action === "complete_service" ? completionNote : undefined,
        evidenceCount: action === "complete_service" ? completionEvidence.length : 0,
        role: auth.callerUser.user.role,
      },
    });

    // ── Escrow state sync: when request moves to service_completed, move escrow to same ──
    // This keeps payment/escrow in sync with project lifecycle (held_in_escrow → service_completed)
    // and is idempotent (escrow may already be service_completed).
    if (action === "complete_service") {
      try {
        const [escrow] = await db.select().from(escrows).where(eq(escrows.requestId, reqId)).limit(1);
        if (escrow) {
          const escrowTransition = transitionEscrow(escrow.status as never, "complete_service", auth.callerUser.user.role);
          if (escrowTransition.allowed && escrowTransition.nextStatus) {
            await db
              .update(escrows)
              .set({ status: escrowTransition.nextStatus, updatedAt: now })
              .where(eq(escrows.id, escrow.id));
          }
        }
      } catch (err) {
        // Non-fatal: escrow sync failure shouldn't block request transition,
        // but it MUST be visible — a desynced escrow (request service_completed
        // while escrow still held) blocks the specialist's release request
        // with a confusing state error. Log it so ops can reconcile.
        console.error(`[request-transition] escrow sync failed for ${reqId}`, err);
      }
    }

    // Track analytics for key transitions
    if (action === "publish") analyticsService.trackRequestCreated(reqId, body.categoryId || "");
    if (action === "select_specialist") analyticsService.trackOfferAccepted("", reqId);
    if (action === "confirm_payment") analyticsService.trackPaymentCompleted("", 0);
    if (action === "complete_service") analyticsService.trackServiceCompleted(reqId);

    // Customer notifications for lifecycle events (non-fatal).
    if (action === "start_service") {
      await notificationService.send({
        userId: request.userId,
        actorUserId: auth.callerUser.user.id,
        operation: "request_lifecycle",
        type: "request",
        title: "پروژه شما آغاز شد",
        body: "متخصص کار روی پروژه شما را شروع کرد",
        link: `/client/requests/${reqId}`,
      });
    }
    if (action === "complete_service") {
      await notificationService.send({
        userId: request.userId,
        actorUserId: auth.callerUser.user.id,
        operation: "request_lifecycle",
        type: "request",
        title: "پروژه تکمیل شد",
        body: completionNote
          ? `متخصص پایان کار را اعلام کرد: ${completionNote.slice(0, 120)}`
          : "متخصص پایان کار را اعلام کرد. لطفا تایید کنید و نظر بدهید.",
        link: `/client/requests/${reqId}`,
      });
    }
    if (action === "confirm_completion") {
      // Notify specialist that customer confirmed, and review will be available
      try {
        if (request.selectedSpecialistId) {
          const { specialistProfiles, users } = await import("@/db/schema");
          const { eq } = await import("drizzle-orm");
          const { db } = await import("@/db");
          const [profile] = await db
            .select({ userId: specialistProfiles.userId })
            .from(specialistProfiles)
            .where(eq(specialistProfiles.id, request.selectedSpecialistId))
            .limit(1);
          if (profile) {
            await notificationService.send({
              userId: profile.userId,
              actorUserId: auth.callerUser.user.id,
              operation: "request_lifecycle",
              type: "request",
              title: "پایان کار تایید شد",
              body: "مشتری پایان کار را تایید کرد. پروژه آماده تسویه است.",
              link: `/specialist/projects`,
            });
          }
        }
      } catch {
        // non-fatal
      }
      // Also notify customer that review is now available
      await notificationService.send({
        userId: request.userId,
        actorUserId: auth.callerUser.user.id,
        operation: "request_lifecycle",
        type: "request",
        title: "امکان ثبت نظر",
        body: "پایان کار تایید شد — اکنون می‌توانید امتیاز و نظر خود را ثبت کنید.",
        link: `/client/requests/${reqId}/review`,
      });
    }

    return NextResponse.json({
      success: true,
      message: result.message,
      data: { ...result, completionNote, completedAt: now.toISOString() },
    });
  } catch (err) {
    console.error("[request-transition] error", err);
    return NextResponse.json(
      { error: "WORKFLOW_ERROR", message: "خطا در پردازش تغییر وضعیت" },
      { status: 500 }
    );
  }
  });
}
