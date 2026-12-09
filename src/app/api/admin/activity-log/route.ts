import { NextRequest, NextResponse } from "next/server";
import { requireStaffAccess } from "../../_lib/authorization";
import { db } from "@/db";
import { adminActivityLogs } from "@/db/schema";
import { desc } from "drizzle-orm";

export async function GET(req: NextRequest) {
  const auth = await requireStaffAccess(req, "audit.view");
  if (!auth.ok) return auth.res;

  const url = new URL(req.url);
  const search = url.searchParams.get("search")?.toLowerCase();
  const moduleFilter = url.searchParams.get("module");

  let rows = await db
    .select()
    .from(adminActivityLogs)
    .orderBy(desc(adminActivityLogs.createdAt))
    .limit(100);

  if (moduleFilter) rows = rows.filter((r) => r.module === moduleFilter);
  if (search) {
    rows = rows.filter(
      (r) =>
        r.userName.toLowerCase().includes(search) ||
        r.action.toLowerCase().includes(search) ||
        r.roleName.toLowerCase().includes(search)
    );
  }

  const modules = Array.from(new Set(rows.map((r) => r.module)));

  return NextResponse.json({ success: true, data: { logs: rows, modules } });
}
