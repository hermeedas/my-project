import { NextRequest, NextResponse } from "next/server";
import { and, eq, ne } from "drizzle-orm";
import { db } from "@/db";
import { escrows, requests, disputes } from "@/db/schema";
import { withCallerUser } from "../../../_lib/slice";
import { getSpecialistContext } from "../../../_lib/specialist";
import { transitionEscrow } from "@/core/workflows/escrowStateMachine";
import { transitionRequest } from "@/core/workflows/requestStateMachine";
import { logActivity } from "../../../_lib/activity";
import { requireCapability } from "../../../_lib/capability";

// ─── ESCROW RELEASE REQUEST (SPECIALIST) ───────────────────────────────────
// POST /api/specialists/me/escrow-release  { requestId }
//
// After the customer confirms completion, the specialist asks the platform
// to release the escrowed funds. Both state machines are validated server-
// side; the persisted rows are updated atomically.

export async function POST(req: NextRequest) {
  return withCallerUser(req, async (auth) => {

  if (auth.callerUser.user.role !== "specialist") {
    return NextResponse.json(
      { error: "FORBIDDEN", message: "این مسیر مخصوص متخصصین است" },
      { status: 403 }
    );
  }

  // Capability gate (§I.3.1 / §I.3.4): re-resolved on EVERY call and never
  // cached, so an account suspended mid-flight loses this action at the next
  // request rather than at the next page load. `hidden` is refused exactly
  // like `locked` — hiding a module in the UI never permits it by URL.
  const capGate = await requireCapability(auth.callerUser, "jobs");
  if (!capGate.ok) return capGate.res;

  const ctx = await getSpecialistContext(auth.callerUser);
  if (!ctx) {
    return NextResponse.json(
      { error: "NOT_FOUND", message: "پروفایل متخصص برای این حساب یافت نشد" },
      { status: 404 }
    );
  }

  try {
    const body = await req.json();
    const requestId = String(body.requestId ?? "");
    if (!requestId) {
      return NextResponse.json(
        { error: "VALIDATION_ERROR", message: "شناسه درخواست الزامی است" },
        { status: 400 }
      );
    }

    const result = await db.transaction(async (tx) => {
      const [request] = await tx
        .select()
        .from(requests)
        .where(eq(requests.id, requestId))
        .for("update")
        .limit(1);
      if (!request) return { kind: "request_not_found" as const };

      // Only the selected specialist may request the release.
      if (request.selectedSpecialistId !== ctx.profile.id) {
        return { kind: "forbidden" as const };
      }

      // Request workflow: service_completed / customer_confirmed → waiting_settlement.
      const requestTransition = transitionRequest(
        request.status as never,
        "request_settlement",
        auth.callerUser.user.role
      );
      if (!requestTransition.allowed || !requestTransition.nextStatus) {
        return { kind: "request_state" as const, message: requestTransition.message };
      }

      const [escrow] = await tx
        .select()
        .from(escrows)
        .where(eq(escrows.requestId, requestId))
        .for("update")
        .limit(1);
      if (!escrow) return { kind: "escrow_not_found" as const };

      const [openDispute] = await tx
        .select({ id: disputes.id })
        .from(disputes)
        .where(
          and(
            eq(disputes.requestId, requestId),
            ne(disputes.status, "closed")
          )
        )
        .limit(1);
      if (openDispute) return { kind: "disputed" as const };

      const escrowTransition = transitionEscrow(
        escrow.status as never,
        "request_release",
        auth.callerUser.user.role
      );
      if (!escrowTransition.allowed || !escrowTransition.nextStatus) {
        return { kind: "escrow_state" as const, message: escrowTransition.message };
      }

      const now = new Date();
      await tx
        .update(requests)
        .set({ status: "waiting_settlement", updatedAt: now })
        .where(eq(requests.id, requestId));
      await tx
        .update(escrows)
        .set({
          status: "release_requested",
          releaseRequestedAt: now,
          updatedAt: now,
        })
        .where(eq(escrows.id, escrow.id));

      return {
        kind: "ok" as const,
        escrowId: escrow.id,
        amount: Number(escrow.settlementAmount),
      };
    });

    switch (result.kind) {
      case "request_not_found":
        return NextResponse.json(
          { error: "NOT_FOUND", message: "درخواست یافت نشد" },
          { status: 404 }
        );
      case "escrow_not_found":
        return NextResponse.json(
          { error: "NOT_FOUND", message: "پرداخت ثبت‌شده‌ای برای این درخواست یافت نشد" },
          { status: 404 }
        );
      case "forbidden":
        return NextResponse.json(
          { error: "FORBIDDEN", message: "شما متخصص منتخب این پروژه نیستید" },
          { status: 403 }
        );
      case "request_state":
        return NextResponse.json(
          { error: "STATE_CONFLICT", message: result.message },
          { status: 409 }
        );
      case "disputed":
        return NextResponse.json(
          { error: "DISPUTE_HOLD", message: "تا تعیین تکلیف اختلاف، تسویه متوقف است" },
          { status: 409 }
        );
      case "escrow_state":
        return NextResponse.json(
          { error: "STATE_CONFLICT", message: result.message },
          { status: 409 }
        );
      case "ok":
        await logActivity({
          userId: auth.callerUser.user.id,
          action: "escrow_release_requested",
          entityType: "escrow",
          entityId: result.escrowId,
          metadata: { requestId, amount: result.amount },
        });
        return NextResponse.json({
          success: true,
          message: "درخواست تسویه ثبت شد و در انتظار پردازش مالی است",
          data: { escrowId: result.escrowId, amount: result.amount, status: "release_requested" },
        });
    }
  } catch {
    return NextResponse.json(
      { error: "VALIDATION_ERROR", message: "درخواست نامعتبر است" },
      { status: 400 }
    );
  }
  });
}
