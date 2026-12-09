import { NextRequest, NextResponse } from "next/server";
import { withStaffAccess } from "../../../../_lib/authorization";
import { eq, isNull, and } from "drizzle-orm";
import { db } from "@/db";
import { systemUsers, roles } from "@/db/schema";
import { isUuid } from "@/core/validation/identifiers";

/** Lists every staff member currently assigned to a role. */
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  // system_users is RLS-protected (0102): the member list only resolves when
  // the staff caller's verified identity is carried into the query scope.
  return withStaffAccess(req, "staff.roles.manage", async () => {
    if (!isUuid(id)) {
      return NextResponse.json({ error: "NOT_FOUND", message: "نقش یافت نشد" }, { status: 404 });
    }

    const [role] = await db.select().from(roles).where(eq(roles.id, id)).limit(1);
    if (!role) {
      return NextResponse.json({ error: "NOT_FOUND", message: "نقش یافت نشد" }, { status: 404 });
    }

    const members = await db
      .select({
        id: systemUsers.id,
        firstName: systemUsers.firstName,
        lastName: systemUsers.lastName,
        phone: systemUsers.phone,
        status: systemUsers.status,
        isActive: systemUsers.isActive,
        lastLoginAt: systemUsers.lastLoginAt,
      })
      .from(systemUsers)
      .where(and(eq(systemUsers.roleId, id), isNull(systemUsers.deletedAt)));

    return NextResponse.json({
      success: true,
      data: { role: { id: role.id, name: role.name, key: role.key }, members },
    });
  });
}