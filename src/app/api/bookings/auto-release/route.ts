import { NextRequest, NextResponse } from "next/server";
import { withCallerUser } from "../../_lib/slice";
import { autoReleaseExpiredConfirmations } from "@/core/booking/autoRelease";

// POST /api/bookings/auto-release — system cron or admin triggers auto-release after safety window
export async function POST(req: NextRequest) {
  return withCallerUser(req, async (auth) => {

  const role = auth.callerUser.user.role;
  if (role !== "admin" && role !== "super_admin") {
    return NextResponse.json({ error: "FORBIDDEN", message: "فقط ادمین" }, { status: 403 });
  }

  const result = await autoReleaseExpiredConfirmations();
  return NextResponse.json({ success: true, data: result, message: `${result.processed} رزرو به صورت خودکار تایید شد` });
  });
}

// GET for monitoring
export async function GET(req: NextRequest) {
  return withCallerUser(req, async (auth) => {
  if (auth.callerUser.user.role !== "admin" && auth.callerUser.user.role !== "super_admin") {
    return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
  }
  const result = await autoReleaseExpiredConfirmations();
  return NextResponse.json({ success: true, data: result });
  });
}
