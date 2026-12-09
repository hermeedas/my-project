import { NextRequest, NextResponse } from "next/server";
import { desc, eq, inArray, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { db } from "@/db";
import {
  payments,
  escrows,
  requests,
  refunds,
  settlements,
  users,
  clientProfiles,
  specialistProfiles,
  ledgerEntries,
} from "@/db/schema";
import { withStaffAccess } from "../../_lib/authorization";

const clientUsers = alias(users, "client_users");
const specUsers = alias(users, "spec_users");

// ─── KARIXO ADMIN FINANCE CENTER (final completion) ─────────────────────────
// GET /api/admin/finance
// One real, PostgreSQL-backed snapshot for the finance panel:
//   - summary KPIs (payments, revenue, commission, withdrawals, refunds)
//   - payments list (with request + customer)
//   - escrows list (with request + client + specialist)
//   - refunds list (staff-scoped)
//   - withdrawals list (staff-scoped)
// No mock figures anywhere.

export async function GET(req: NextRequest) {
  return withStaffAccess(req, "finance.transactions.view", async (staff) => {

  const [kpi] = await db
    .select({
      totalPayments: sql<number>`count(*)`,
      totalAmount: sql<number>`coalesce(sum(${payments.amount} + coalesce(${payments.customerFeeAmount}, 0)), 0)`,
    })
    .from(payments)
    .where(inArray(payments.status, ["paid", "held_in_escrow", "service_completed", "release_requested", "settled", "refund_processing", "partially_refunded", "refunded"]));

  const [revenueKpi] = await db
    .select({
      totalCommission: sql<number>`coalesce(sum(case when ${ledgerEntries.direction} = 'credit' then ${ledgerEntries.amountMinor} else -${ledgerEntries.amountMinor} end), 0)`,
    })
    .from(ledgerEntries)
    .where(sql`${ledgerEntries.account} = 'platform_revenue' and ${ledgerEntries.status} = 'posted'`);

  const [escrowKpi] = await db
    .select({
      heldCount: sql<number>`count(*) filter (where ${escrows.status} = 'held_in_escrow')`,
      heldAmount: sql<number>`coalesce(sum(${escrows.settlementAmount}) filter (where ${escrows.status} = 'held_in_escrow'), 0)`,
      settledAmount: sql<number>`coalesce(sum(${escrows.settlementAmount}) filter (where ${escrows.status} = 'settled'), 0)`,
    })
    .from(escrows);

  const [withdrawalKpi] = await db
    .select({
      pendingCount: sql<number>`count(*) filter (where ${settlements.status} in ('pending', 'processing'))`,
      pendingAmount: sql<number>`coalesce(sum(${settlements.amount}) filter (where ${settlements.status} in ('pending', 'processing')), 0)`,
      withdrawnAmount: sql<number>`coalesce(sum(${settlements.amount}) filter (where ${settlements.status} = 'completed'), 0)`,
    })
    .from(settlements);

  const [refundKpi] = await db
    .select({
      activeCount: sql<number>`count(*) filter (where ${refunds.status} in ('requested', 'under_review', 'approved', 'processing'))`,
      refundedAmount: sql<number>`coalesce(sum(${refunds.amount}) filter (where ${refunds.status} = 'completed'), 0)`,
    })
    .from(refunds);

  // Payments with request + customer.
  const paymentRows = await db
    .select({
      payment: payments,
      requestTitle: requests.title,
      customerFirstName: users.firstName,
      customerLastName: users.lastName,
    })
    .from(payments)
    .leftJoin(requests, eq(payments.requestId, requests.id))
    .leftJoin(users, eq(payments.userId, users.id))
    .orderBy(desc(payments.createdAt))
    .limit(100);

  // Escrows with request + client + specialist.
  const escrowRows = await db
    .select({
      escrow: escrows,
      requestTitle: requests.title,
      clientFirstName: clientUsers.firstName,
      clientLastName: clientUsers.lastName,
      specialistFirstName: specUsers.firstName,
      specialistLastName: specUsers.lastName,
    })
    .from(escrows)
    .leftJoin(requests, eq(escrows.requestId, requests.id))
    .leftJoin(clientProfiles, eq(escrows.clientId, clientProfiles.id))
    .leftJoin(clientUsers, eq(clientProfiles.userId, clientUsers.id))
    .leftJoin(specialistProfiles, eq(escrows.specialistId, specialistProfiles.id))
    .leftJoin(specUsers, eq(specialistProfiles.userId, specUsers.id))
    .orderBy(desc(escrows.createdAt))
    .limit(100);

  // Refunds (staff scope = all).
  const refundRows = await db
    .select({
      refund: refunds,
      requestTitle: requests.title,
      customerFirstName: users.firstName,
      customerLastName: users.lastName,
    })
    .from(refunds)
    .leftJoin(requests, eq(refunds.requestId, requests.id))
    .leftJoin(users, eq(refunds.customerId, users.id))
    .orderBy(desc(refunds.createdAt))
    .limit(100);

  // Withdrawals.
  const withdrawalRows = await db
    .select({
      settlement: settlements,
      specialistFirstName: specUsers.firstName,
      specialistLastName: specUsers.lastName,
    })
    .from(settlements)
    .leftJoin(specialistProfiles, eq(settlements.specialistId, specialistProfiles.id))
    .leftJoin(specUsers, eq(specialistProfiles.userId, specUsers.id))
    .orderBy(desc(settlements.createdAt))
    .limit(100);

  return NextResponse.json({
    success: true,
    data: {
      summary: {
        totalPayments: Number(kpi?.totalPayments ?? 0),
        totalAmount: Number(kpi?.totalAmount ?? 0),
        totalCommission: Number(revenueKpi?.totalCommission ?? 0),
        escrowHeldCount: Number(escrowKpi?.heldCount ?? 0),
        escrowHeldAmount: Number(escrowKpi?.heldAmount ?? 0),
        escrowSettledAmount: Number(escrowKpi?.settledAmount ?? 0),
        pendingWithdrawals: Number(withdrawalKpi?.pendingCount ?? 0),
        pendingWithdrawalAmount: Number(withdrawalKpi?.pendingAmount ?? 0),
        withdrawnAmount: Number(withdrawalKpi?.withdrawnAmount ?? 0),
        activeRefunds: Number(refundKpi?.activeCount ?? 0),
        refundedAmount: Number(refundKpi?.refundedAmount ?? 0),
      },
      payments: paymentRows.map((r) => ({
        id: r.payment.id,
        requestId: r.payment.requestId,
        requestTitle: r.requestTitle,
        customerName: `${r.customerFirstName ?? ""} ${r.customerLastName ?? ""}`.trim() || null,
        amount: Number(r.payment.amount),
        customerPayableAmount: Number(r.payment.amount) + Number(r.payment.customerFeeAmount ?? 0),
        platformFeeAmount: Number(r.payment.platformFeeAmount ?? r.payment.commissionAmount),
        commissionAmount: Number(r.payment.commissionAmount),
        settlementAmount: Number(r.payment.settlementAmount),
        status: r.payment.status,
        gatewayRef: r.payment.gatewayRef,
        paidAt: r.payment.paidAt?.toISOString() ?? null,
        createdAt: r.payment.createdAt.toISOString(),
      })),
      escrows: escrowRows.map((r) => ({
        id: r.escrow.id,
        requestId: r.escrow.requestId,
        requestTitle: r.requestTitle,
        clientName: `${r.clientFirstName ?? ""} ${r.clientLastName ?? ""}`.trim() || null,
        specialistName: `${r.specialistFirstName ?? ""} ${r.specialistLastName ?? ""}`.trim() || null,
        amount: Number(r.escrow.amount),
        commissionAmount: Number(r.escrow.commissionAmount),
        settlementAmount: Number(r.escrow.settlementAmount),
        status: r.escrow.status,
        createdAt: r.escrow.createdAt.toISOString(),
      })),
      refunds: refundRows.map((r) => ({
        id: r.refund.id,
        requestId: r.refund.requestId,
        requestTitle: r.requestTitle,
        customerName: `${r.customerFirstName ?? ""} ${r.customerLastName ?? ""}`.trim() || null,
        amount: Number(r.refund.amount),
        reason: r.refund.reason,
        status: r.refund.status,
        reviewNote: r.refund.reviewNote,
        createdAt: r.refund.createdAt.toISOString(),
      })),
      withdrawals: withdrawalRows.map((r) => ({
        id: r.settlement.id,
        specialistName:
          `${r.specialistFirstName ?? ""} ${r.specialistLastName ?? ""}`.trim() || null,
        amount: Number(r.settlement.amount),
        status: r.settlement.status,
        approvedBy: r.settlement.approvedBy,
        providerReference: r.settlement.providerReference,
        processedAt: r.settlement.processedAt?.toISOString() ?? null,
        createdAt: r.settlement.createdAt.toISOString(),
      })),
    },
  });
  });
}
