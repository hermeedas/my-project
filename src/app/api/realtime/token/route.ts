import { NextRequest, NextResponse } from "next/server";
import { requireChatCaller } from "../../_lib/chat-access";
import { enforceRateLimit } from "../../_lib/rate-limit";
import { RATE_LIMITS } from "@/core/security/rateLimiter";
import { mintRealtimeToken } from "@/core/realtime/supabaseJwt";

// ─── KARIXO REALTIME TOKEN (P1) ────────────────────────────────────────────
// POST /api/realtime/token
// Authenticated users trade their HttpOnly session cookie for a short-lived
// Supabase Realtime JWT (HS256, role=authenticated, sub=userId, 5 min TTL).
// The client applies it with `supabase.realtime.setAuth(jwt)` so the Realtime
// connection is authorized and RLS (migration 0029) filters delivered rows.
//
// Security:
//   * Session auth first (existing getCaller()); no new auth surface.
//   * Rate-limited per user (30/min) — the only cost of a mint is a signed
//     token, but the endpoint must stay cheap under reconnect storms.
//   * Fail-closed: if SUPABASE_JWT_SECRET is not configured we return 503;
//     the client falls back to REST polling. No privileged action depends on
//     realtime.

export async function POST(req: NextRequest) {
  const headers = { "Cache-Control": "private, no-store" };
  const auth = await requireChatCaller(req);
  if (!auth.ok) return auth.res;

  const rateLimit = await enforceRateLimit(
    req,
    "realtimeToken",
    RATE_LIMITS.realtimeToken,
    auth.callerUser.user.id
  );
  if (rateLimit) return rateLimit;

  const minted = await mintRealtimeToken(auth.callerUser.user.id);
  if (!minted) {
    return NextResponse.json(
      {
        error: "REALTIME_NOT_CONFIGURED",
        message: "پیام‌رسانی زنده فعلاً در دسترس نیست؛ از حالت عادی استفاده کنید.",
      },
      { status: 503, headers }
    );
  }

  return NextResponse.json({
    success: true,
    data: { token: minted.token, expiresAt: minted.expiresAt },
  }, { headers });
}
