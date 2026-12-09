// ─── KARIXO API RATE-LIMIT GUARD ──────────────────────────────────────────
// Thin route-level wrapper over the limiter so every rate-limited endpoint
// returns an identical 429 contract.

import { NextRequest, NextResponse } from "next/server";
import { consumeRateLimit } from "@/core/security/rateLimiter";
import { extractIp } from "@/core/utils/userAgent";

export interface RateLimitBudget {
  readonly max: number;
  readonly windowMs: number;
}

export async function enforceRateLimit(
  req: NextRequest,
  scope: string,
  budget: RateLimitBudget,
  subject?: string | null
): Promise<NextResponse | null> {
  const key = `${scope}:${subject || extractIp(req.headers) || "unknown"}`;
  const limit = await consumeRateLimit(key, budget.max, budget.windowMs);

  if (limit.allowed) return null;

  return NextResponse.json(
    {
      error: "RATE_LIMITED",
      message: `تعداد درخواست‌های شما بیش از حد مجاز است. لطفا ${limit.retryAfterSeconds} ثانیه صبر کنید.`,
      retryAfterSeconds: limit.retryAfterSeconds,
    },
    { status: 429, headers: { "Retry-After": String(limit.retryAfterSeconds) } }
  );
}
