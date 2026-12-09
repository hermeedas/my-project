import { NextRequest, NextResponse } from "next/server";
import { withStaffAccess } from "../../../../_lib/authorization";
import { desc, eq } from "drizzle-orm";
import { db } from "@/db";
import { adminActivityLogs, systemUsers, users } from "@/db/schema";
import { isUuid } from "@/core/validation/identifiers";

/** Returns the audit trail for a single staff member. */
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  // system_users and the joined users row are RLS-protected (0102): the
  // lookup only resolves under the caller's verified staff identity.
  return withStaffAccess(req, "staff.manage", async () => {
    if (!isUuid(id)) {
      return NextResponse.json({ error: "NOT_FOUND", message: "کاربر سیستمی یافت نشد" }, { status: 404 });
    }

    const [staff] = await db
      .select({
        id: systemUsers.id,
        firstName: systemUsers.firstName,
        lastName: systemUsers.lastName,
        lastLoginAt: systemUsers.lastLoginAt,
        lastLoginIp: systemUsers.lastLoginIp,
        status: systemUsers.status,
        username: users.username,
      })
      .from(systemUsers)
      .leftJoin(users, eq(users.id, systemUsers.userId))
      .where(eq(systemUsers.id, id))
      .limit(1);
    if (!staff) {
      return NextResponse.json({ error: "NOT_FOUND", message: "کارمند یافت نشد" }, { status: 404 });
    }

    const logs = await db
      .select()
      .from(adminActivityLogs)
      .where(eq(adminActivityLogs.systemUserId, id))
      .orderBy(desc(adminActivityLogs.createdAt))
      .limit(50);

    return NextResponse.json({
      success: true,
      data: {
        staff: {
          id: staff.id,
          fullName: `${staff.firstName} ${staff.lastName}`,
          lastLoginAt: staff.lastLoginAt,
          lastLoginIp: staff.lastLoginIp,
          status: staff.status,
          username: staff.username,
        },
        logs,
      },
    });
  });
}