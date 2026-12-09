import { createHmac } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { getKivPool } from "@/core/kiv/database";

export interface KivRateLimitBudget {
  readonly max: number;
  readonly windowMs: number;
}

function makeBucketKey(scope: string, subject: string, secretHex: string): string {
  return createHmac("sha256", Buffer.from(secretHex, "hex"))
    .update(`kiv-rate-v1\0${scope}\0${subject}`)
    .digest("hex");
}

async function consumeKivBucket(key: string, budget: KivRateLimitBudget): Promise<{ allowed: boolean; retryAfterSeconds: number }> {
  const result = await getKivPool().query<{ hit_count: number; window_started_at: Date | string }>(
    `INSERT INTO kiv_rate_limit_buckets (bucket_key, window_started_at, hit_count, updated_at)
     VALUES ($1, now(), 1, now())
     ON CONFLICT (bucket_key) DO UPDATE
     SET hit_count = CASE
           WHEN kiv_rate_limit_buckets.window_started_at > now() - ($2::text || ' milliseconds')::interval
             THEN kiv_rate_limit_buckets.hit_count + 1
           ELSE 1
         END,
         window_started_at = CASE
           WHEN kiv_rate_limit_buckets.window_started_at > now() - ($2::text || ' milliseconds')::interval
             THEN kiv_rate_limit_buckets.window_started_at
           ELSE now()
         END,
         updated_at = now()
     RETURNING hit_count, window_started_at`,
    [key, budget.windowMs]
  );
  const row = result.rows[0];
  const count = Number(row?.hit_count ?? 0);
  if (count <= budget.max) return { allowed: true, retryAfterSeconds: 0 };
  const started = row?.window_started_at ? new Date(row.window_started_at).getTime() : Date.now();
  return {
    allowed: false,
    retryAfterSeconds: Math.max(1, Math.ceil((started + budget.windowMs - Date.now()) / 1000)),
  };
}

/** KIV rate-limit state stays in the isolated database; identities are HMACed at rest. */
export async function enforceKivRateLimit(
  _req: NextRequest,
  scope: string,
  budget: KivRateLimitBudget,
  subject: string | null | undefined
): Promise<NextResponse | null> {
  const secret = process.env.KIV_RATE_LIMIT_HMAC_SECRET || "";
  if (!/^[a-fA-F0-9]{64}$/.test(secret) || !subject?.trim()) {
    return NextResponse.json({ error: "KIV_RATE_LIMIT_UNAVAILABLE" }, { status: 503 });
  }
  try {
    const key = makeBucketKey(scope, subject.trim(), secret);
    const limit = await consumeKivBucket(key, budget);
    if (limit.allowed) return null;
    return NextResponse.json(
      { error: "RATE_LIMITED", retryAfterSeconds: limit.retryAfterSeconds },
      { status: 429, headers: { "Retry-After": String(limit.retryAfterSeconds) } }
    );
  } catch {
    // Never fall back to an external app database, hosted Redis, or a volatile limiter.
    return NextResponse.json({ error: "KIV_RATE_LIMIT_UNAVAILABLE" }, { status: 503 });
  }
}
