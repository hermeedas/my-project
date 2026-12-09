import { NextRequest, NextResponse } from "next/server";
import { requireCallerUser } from "../../../_lib/slice";
import {
  fetchEarningsSummary,
  getSpecialistContext,
} from "../../../_lib/specialist";

// ─── SPECIALIST FINANCIAL CENTER ───────────────────────────────────────────
// Wallet + escrow + withdrawal summary. Every figure comes from PostgreSQL
// (wallets / escrows / settlements) — never from client-supplied numbers.

export async function GET(req: NextRequest) {
  const auth = await requireCallerUser(req);
  if (!auth.ok) return auth.res;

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

  const data = await fetchEarningsSummary(ctx);
  return NextResponse.json({ success: true, data });
}
