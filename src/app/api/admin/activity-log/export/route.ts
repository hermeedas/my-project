import { NextRequest, NextResponse } from "next/server";
import { withStaffAccess } from "../../../_lib/authorization";
import { requireRecentStepUp } from "../../../_lib/step-up";
import { desc } from "drizzle-orm";
import { db } from "@/db";
import { adminActivityLogs } from "@/db/schema";
import { formatJalaliDateTime } from "@/core/utils/jalali";

const MODULE_LABELS: Record<string, string> = {
  users: "کاربران",
  specialists: "متخصصین",
  finance: "مالی",
  requests: "درخواست‌ها",
  support: "پشتیبانی",
  system: "سیستم",
  staff: "کاربران داخلی",
  roles: "نقش‌ها",
  security: "امنیت",
};

/** Streams the staff activity log as a Persian-friendly CSV (Excel-safe). */
export async function GET(req: NextRequest) {
  return withStaffAccess(req, "audit.view", async (auth) => {
  const stepUp = await requireRecentStepUp(req, auth.ctx.user.id);
  if (!stepUp.ok) return stepUp.res;

  const rows = await db
    .select()
    .from(adminActivityLogs)
    .orderBy(desc(adminActivityLogs.createdAt))
    .limit(1000);

  const header = "کاربر,نقش,عملیات,بخش,نتیجه,IP,مرورگر,سیستم عامل,تاریخ";
  const escape = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`;

  const body = rows
    .map((r) =>
      [
        r.userName,
        r.roleName,
        r.action,
        MODULE_LABELS[r.module] || r.module,
        r.result === "success" ? "موفق" : "ناموفق",
        r.ipAddress || "-",
        r.browser || "-",
        r.os || "-",
        formatJalaliDateTime(r.createdAt),
      ]
        .map(escape)
        .join(",")
    )
    .join("\n");

  // BOM keeps Excel from mangling RTL Persian text.
  const csv = "\uFEFF" + header + "\n" + body;

  return new NextResponse(csv, {
    status: 200,
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="karixo-activity-${Date.now()}.csv"`,
    },
  });
  });
}
