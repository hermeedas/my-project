import { NextRequest, NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { sessions } from "@/db/schema";
import { requireCallerUser } from "../../../../_lib/slice";
import { getSessionToken, hashToken, isCurrentSession } from "../../../../_lib/session-manager";
import { logActivity } from "../../../../_lib/activity";

// ─── SESSION REVOKE (P10) ───────────────────────────────────────────────────
// POST /api/auth/sessions/[id]/revoke — revokes ANOTHER of the caller's
// sessions (ownership enforced by userId). The CURRENT session can never be
// revoked here: that would be a logout, which requires the explicit logout
// flow (and re-auth), so an attacker who stole a cookie cannot silently kill
// the victim's active session to cause denial.

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireCallerUser(req);
  if (!auth.ok) return auth.res;

  const { id } = await params;
  if (!id) {
    return NextResponse.json({ error: "NOT_FOUND", message: "نشست یافت نشد" }, { status: 404 });
  }

  const [session] = await db
    .select({ id: sessions.id, userId: sessions.userId, revokedAt: sessions.revokedAt, ipAddress: sessions.ipAddress })
    .from(sessions)
    .where(and(eq(sessions.id, id), eq(sessions.userId, auth.callerUser.user.id)))
    .limit(1);

  if (!session) {
    return NextResponse.json({ error: "NOT_FOUND", message: "نشست یافت نشد" }, { status: 404 });
  }

  // Never allow self-revoke of the current session without re-auth.
  const currentToken = getSessionToken(req);
  const currentHash = currentToken ? hashToken(currentToken) : null;
  if (await isCurrentSession(session.id, auth.callerUser.user.id, currentHash)) {
    return NextResponse.json(
      { error: "CANNOT_REVOKE_CURRENT", message: "نشست فعلی را نمی‌توانید از اینجا قطع کنید — از خروج استفاده کنید" },
      { status: 400 }
    );
  }

  if (session.revokedAt) {
    return NextResponse.json({ success: true, message: "نشست قبلاً قطع شده است" });
  }

  await db
    .update(sessions)
    .set({ revokedAt: new Date() })
    .where(and(eq(sessions.id, session.id), eq(sessions.userId, auth.callerUser.user.id)));

  await logActivity({
    userId: auth.callerUser.user.id,
    action: "session_revoked",
    entityType: "auth",
    metadata: {
      targetSessionId: session.id,
      targetIp: session.ipAddress,
      isOwnDevice: true,
    },
  });

  return NextResponse.json({ success: true, message: "نشست قطع شد" });
}
