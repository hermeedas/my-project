import { NextRequest, NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import {
  disputes,
  requests,
  users,
  escrows,
  specialistProfiles,
  clientProfiles,
} from "@/db/schema";
import { withStaffAccess } from "../../../_lib/authorization";
import { isUuid } from "@/core/validation/identifiers";

// ─── KARIXO ADMIN DISPUTE DETAIL (stability pass) ───────────────────────────
// GET /api/admin/disputes/[id] — full dispute context from PostgreSQL:
// request, filer, client, specialist, escrow state, evidence and timeline
// anchors. Staff-only (disputes.manage).

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  return withStaffAccess(req, "disputes.manage", async (_staff) => {
  const { id } = await params;
  if (!isUuid(id)) {
    return NextResponse.json({ error: "NOT_FOUND", message: "اختلاف یافت نشد" }, { status: 404 });
  }

  const [row] = await db
    .select({
      dispute: {
        id: disputes.id,
        requestId: disputes.requestId,
        filedById: disputes.filedById,
        filedByRole: disputes.filedByRole,
        reason: disputes.reason,
        description: disputes.description,
        evidence: disputes.evidence,
        status: disputes.status,
        decision: disputes.decision,
        resolution: disputes.resolution,
        decidedBy: disputes.decidedBy,
        decidedAt: disputes.decidedAt,
        createdAt: disputes.createdAt,
        updatedAt: disputes.updatedAt,
      },
      requestTitle: requests.title,
      requestStatus: requests.status,
      filerFirstName: users.firstName,
      filerLastName: users.lastName,
    })
    .from(disputes)
    .leftJoin(requests, eq(disputes.requestId, requests.id))
    .leftJoin(users, eq(disputes.filedById, users.id))
    .where(eq(disputes.id, id))
    .limit(1);

  if (!row) {
    return NextResponse.json(
      { error: "NOT_FOUND", message: "اختلاف یافت نشد" },
      { status: 404 }
    );
  }

  // Client + specialist display names (via the request).
  let clientName: string | null = null;
  let specialistName: string | null = null;
  let escrowStatus: string | null = null;
  let escrowAmount: number | null = null;
  let escrowSettlement: number | null = null;

  if (row.dispute.requestId) {
    const [requestRow] = await db
      .select({ clientId: requests.clientId, selectedSpecialistId: requests.selectedSpecialistId })
      .from(requests)
      .where(eq(requests.id, row.dispute.requestId))
      .limit(1);
    if (requestRow) {
      if (requestRow.clientId) {
        const [client] = await db
          .select({ firstName: users.firstName, lastName: users.lastName })
          .from(clientProfiles)
          .innerJoin(users, eq(clientProfiles.userId, users.id))
          .where(eq(clientProfiles.id, requestRow.clientId))
          .limit(1);
        if (client) clientName = `${client.firstName ?? ""} ${client.lastName ?? ""}`.trim() || null;
      }
      if (requestRow.selectedSpecialistId) {
        const [specialist] = await db
          .select({ firstName: users.firstName, lastName: users.lastName })
          .from(specialistProfiles)
          .innerJoin(users, eq(specialistProfiles.userId, users.id))
          .where(eq(specialistProfiles.id, requestRow.selectedSpecialistId))
          .limit(1);
        if (specialist) specialistName = `${specialist.firstName ?? ""} ${specialist.lastName ?? ""}`.trim() || null;
      }
    }

    const [escrow] = await db
      .select({ status: escrows.status, amount: escrows.amount, settlementAmount: escrows.settlementAmount })
      .from(escrows)
      .where(eq(escrows.requestId, row.dispute.requestId))
      .limit(1);
    if (escrow) {
      escrowStatus = escrow.status;
      escrowAmount = Number(escrow.amount);
      escrowSettlement = Number(escrow.settlementAmount);
    }
  }

  return NextResponse.json({
    success: true,
    data: {
      id: row.dispute.id,
      requestId: row.dispute.requestId,
      requestTitle: row.requestTitle,
      requestStatus: row.requestStatus,
      filedById: row.dispute.filedById,
      filedByName:
        `${row.filerFirstName ?? ""} ${row.filerLastName ?? ""}`.trim() || null,
      filedByRole: row.dispute.filedByRole,
      clientName,
      specialistName,
      reason: row.dispute.reason,
      description: row.dispute.description,
      evidence: row.dispute.evidence,
      status: row.dispute.status,
      decision: row.dispute.decision,
      resolution: row.dispute.resolution,
      decidedBy: row.dispute.decidedBy,
      decidedAt: row.dispute.decidedAt?.toISOString() ?? null,
      createdAt: row.dispute.createdAt.toISOString(),
      updatedAt: row.dispute.updatedAt.toISOString(),
      escrowStatus,
      escrowAmount,
      escrowSettlement,
    },
  });
  });
}
