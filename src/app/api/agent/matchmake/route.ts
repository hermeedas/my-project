import { NextRequest, NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { requests } from "@/db/schema";
import { withCallerUser } from "../../_lib/slice";
import { enforceRateLimit } from "../../_lib/rate-limit";
import { RATE_LIMITS } from "@/core/security/rateLimiter";
import { karixoAgent } from "@/core/agent/KarixoAgentCore";

// ─── AGENT MATCHMAKING (P1) ─────────────────────────────────────────────────
// FORENSIC FIX (audit round 3):
//   1. The previous handler did not enforce ownership — any signed-in user
//      could fire matchmake for someone else's request. Now the request
//      owner OR staff only.
//   2. No rate limit existed. matchmakeRequest() inserts one notifications
//      row per matched candidate (5 max), so a determined caller could
//      pump thousands of notifications to specialists by matchmake-ing
//      many random requestIds. Now capped at 10/min per user.
export async function POST(req: NextRequest) {
  return withCallerUser(req, async (auth) => {

  const limited = await enforceRateLimit(
    req,
    "agent:matchmake",
    RATE_LIMITS.agentMatchmake ?? { max: 10, windowMs: 60_000 },
    auth.callerUser.user.id
  );
  if (limited) return limited;

  try {
    const { requestId } = await req.json();
    if (!requestId || typeof requestId !== "string") {
      return NextResponse.json(
        { error: "VALIDATION_ERROR", message: "شناسه درخواست الزامی است" },
        { status: 400 }
      );
    }

    // Ownership / staff gate — a random authenticated user must not be able
    // to spam matchmake on requests they do not own.
    const [row] = await db
      .select({ userId: requests.userId })
      .from(requests)
      .where(eq(requests.id, requestId))
      .limit(1);
    if (!row) {
      return NextResponse.json(
        { error: "NOT_FOUND", message: "درخواست یافت نشد" },
        { status: 404 }
      );
    }
    const role = auth.callerUser.user.role;
    const isStaff = ["admin", "super_admin", "moderator", "support_agent"].includes(role);
    if (!isStaff && row.userId !== auth.callerUser.user.id) {
      return NextResponse.json(
        { error: "FORBIDDEN", message: "این درخواست متعلق به شما نیست" },
        { status: 403 }
      );
    }

    const result = await karixoAgent.matchmakeRequest(requestId);

    return NextResponse.json({
      success: true,
      message: `تطبیق هوشمند انجام شد: ${result.matchedCount} متخصص واجد شرایط مطلع شدند`,
      data: result,
    });
  } catch (err) {
    console.error("[api/agent/matchmake] failed:", err);
    return NextResponse.json(
      { error: "MATCHMAKING_ERROR", message: "خطا در تطبیق خودکار متخصصین" },
      { status: 500 }
    );
  }
  });
}
