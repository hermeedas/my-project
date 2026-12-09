import { NextRequest, NextResponse } from "next/server";
import { withCallerUser } from "../../../_lib/slice";
import {
  fetchSpecialistSummary,
  getSpecialistContext,
} from "../../../_lib/specialist";

// ─── SPECIALIST DASHBOARD SUMMARY ──────────────────────────────────────────
// One authenticated call powering every KPI card on the specialist dashboard.
// All figures are derived from PostgreSQL (requests/offers/wallet/escrows).

export async function GET(req: NextRequest) {
  return withCallerUser(req, async (auth) => {

  if (auth.callerUser.user.role !== "specialist") {
    return NextResponse.json(
      { error: "FORBIDDEN", message: "این مسیر مخصوص متخصصین است" },
      { status: 403 }
    );
  }

  const ctx = await getSpecialistContext(auth.callerUser);
  if (!ctx) {
    return NextResponse.json(
      { error: "NOT_FOUND", message: "پروفایل متخصص برای این حساب یافت نشد" },
      { status: 404 }
    );
  }

  const data = await fetchSpecialistSummary(ctx);
  return NextResponse.json({ success: true, data });
  });
}
