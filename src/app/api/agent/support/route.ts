import { NextRequest, NextResponse } from "next/server";
import { askLivingAiAgent } from "@/core/agent/realAiAgent";
import { readChatJson, requireChatCaller } from "../../_lib/chat-access";
import { enforceRateLimit } from "../../_lib/rate-limit";
import { RATE_LIMITS } from "@/core/security/rateLimiter";

// ─── AGENT SUPPORT (P1) ────────────────────────────────────────────────────
// Authenticated AI support assistant.
//
// FORENSIC FIX (audit round 3): the previous version was an unauthenticated
// public endpoint that called the real OpenAI/Groq/etc. API. With only
// 15/min per IP a 100-IP botnet drove 90k AI calls/min through the
// platform, with the bill landing on the operator. Now requires a session.
// Anonymous discovery still works through the public marketing endpoints;
// the support assistant is an authenticated, billable product surface.
export async function POST(req: NextRequest) {
  const auth = await requireChatCaller(req);
  if (!auth.ok) return auth.res;

  try {
    const limited = await enforceRateLimit(req, "agent:support", RATE_LIMITS.agentSupport, auth.callerUser.user.id);
    if (limited) return limited;

    const body = await readChatJson(req);
    const message = body?.message;
    const history = body?.history;
    if (typeof message !== "string" || !message.trim() || message.length > 4_000 ||
      (history !== undefined && (!Array.isArray(history) || history.length > 12 || !history.every((entry) =>
        entry && (entry.sender === "user" || entry.sender === "agent") && typeof entry.text === "string" && entry.text.length <= 4_000)))) {
      return NextResponse.json(
        { error: "VALIDATION_ERROR", message: "متن پیام یا تاریخچه معتبر نیست" },
        { status: 400 }
      );
    }

    const result = await askLivingAiAgent({
      userId: auth.callerUser.user.id,
      message,
      history,
    });

    return NextResponse.json({
      success: true,
      data: result,
    });
  } catch (err) {
    console.error("[api/agent/support] failed:", err instanceof Error ? err.name : "unknown");
    return NextResponse.json(
      { error: "AGENT_SUPPORT_ERROR", message: "خطا در پردازش پشتیبان هوشمند" },
      { status: 500 }
    );
  }
}
