import { NextRequest, NextResponse } from "next/server";
import { requireStaffAccess } from "../../_lib/authorization";
import { db } from "@/db";
import { permissions } from "@/db/schema";
import { RBAC_DEFAULT_PERMISSIONS } from "@/db/rbacSeed";

async function bootstrapPermsIfEmpty() {
  const existing = await db.select({ id: permissions.id }).from(permissions).limit(1);
  if (existing.length === 0) {
    await db.insert(permissions).values(RBAC_DEFAULT_PERMISSIONS).onConflictDoNothing();
  }
}

export async function GET(req: NextRequest) {
  const auth = await requireStaffAccess(req, "staff.roles.manage");
  if (!auth.ok) return auth.res;

  await bootstrapPermsIfEmpty();
  const url = new URL(req.url);
  const search = url.searchParams.get("search")?.toLowerCase();
  const moduleFilter = url.searchParams.get("module");

  let rows = await db.select().from(permissions).orderBy(permissions.module, permissions.key);

  if (moduleFilter) rows = rows.filter((p) => p.module === moduleFilter);
  if (search) {
    rows = rows.filter(
      (p) =>
        p.name.toLowerCase().includes(search) ||
        p.key.toLowerCase().includes(search) ||
        (p.description || "").toLowerCase().includes(search)
    );
  }

  const modules = Array.from(new Set(rows.map((p) => p.module)));

  return NextResponse.json({
    success: true,
    data: { permissions: rows, modules },
  });
}
