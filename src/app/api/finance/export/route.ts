import { NextRequest, NextResponse } from "next/server";
import { desc, eq } from "drizzle-orm";
import { db } from "@/db";
import { payments, requests, users } from "@/db/schema";
import { withStaffAccess } from "../../_lib/authorization";
import { requireRecentStepUp } from "../../_lib/step-up";

function csvText(value: unknown): string {
  let text = String(value ?? "");
  // Spreadsheet programs may execute formula-leading text even in quoted cells.
  if (/^[\t\r\n ]*[=+@-]/.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}

// ─── KARIXO FINANCE EXPORT (stability pass) ─────────────────────────────────
// GET /api/finance/export — real payment ledger as Persian-friendly CSV.
// Replaces the former mock export (fake TXN rows, no auth). Staff-only
// (finance.transactions.view). No client-supplied filters — the export is a
// complete, deterministic snapshot of the payments table.

export async function GET(req: NextRequest) {
  return withStaffAccess(req, "finance.transactions.view", async (staff) => {
  const stepUp = await requireRecentStepUp(req, staff.ctx.user.id);
  if (!stepUp.ok) return stepUp.res;

  const rows = await db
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
    .limit(5000);

  const header = "شناسه,درخواست,مشتری,دریافتی از مشتری (تومان),مبلغ خدمت (تومان),کارمزد مشتری (تومان),درآمد پلتفرم (تومان),سهم متخصص (تومان),وضعیت,ارجاع درگاه,تاریخ";
  const body = rows.map((r) =>
    [
      csvText(r.payment.id),
      csvText(r.requestTitle ?? r.payment.requestId),
      csvText(`${r.customerFirstName ?? ""} ${r.customerLastName ?? ""}`.trim()),
      Number(r.payment.amount) + Number(r.payment.customerFeeAmount ?? 0),
      Number(r.payment.amount),
      Number(r.payment.customerFeeAmount ?? 0),
      Number(r.payment.platformFeeAmount ?? r.payment.commissionAmount),
      Number(r.payment.settlementAmount),
      csvText(r.payment.status),
      csvText(r.payment.gatewayRef ?? ""),
      csvText(r.payment.paidAt?.toISOString() ?? r.payment.createdAt.toISOString()),
    ].join(",")
  );

  const csv = "\uFEFF" + header + "\n" + body.join("\n");

  return new NextResponse(csv, {
    status: 200,
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="karixo-transactions-${Date.now()}.csv"`,
    },
  });
  });
}
