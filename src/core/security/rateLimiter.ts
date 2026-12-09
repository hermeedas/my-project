// ─── KARIXO RATE LIMITER ──────────────────────────────────────────────────
// Two backends:
//   - in-memory sliding window (dev / tests / fallback when nothing configured)
//   - durable Postgres fixed window (production default when DATABASE_URL is set)
//
// Optional Redis/Upstash: if UPSTASH_REDIS_REST_URL + TOKEN are both set,
// that backend is preferred. A configured durable backend that fails
// MUST NOT be bypassed in production — the request is denied. The same applies
// when production has NO durable backend (including an explicit
// `RATE_LIMIT_BACKEND=memory`): a process-local counter cannot limit an
// attacker across instances, so it is never used as a silent production
// fallback.

import { sql } from "drizzle-orm";
import { safeServiceErrorCode } from "@/core/observability/error-code";

interface WindowEntry {
  timestamps: number[];
  lastAccessed: number;
}

const buckets = new Map<string, WindowEntry>();
let operationCount = 0;

function pruneExpiredBuckets(now: number): void {
  const maxAge = 600_000;
  for (const [key, entry] of buckets.entries()) {
    if (now - entry.lastAccessed > maxAge || entry.timestamps.length === 0) {
      buckets.delete(key);
    }
  }
}

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  retryAfterSeconds: number;
}

export function checkRateLimit(
  key: string,
  maxHits: number,
  windowMs: number
): RateLimitResult {
  const now = Date.now();
  operationCount++;
  if (operationCount % 100 === 0) {
    pruneExpiredBuckets(now);
  }

  const entry = buckets.get(key) || { timestamps: [], lastAccessed: now };
  entry.lastAccessed = now;
  entry.timestamps = entry.timestamps.filter((t) => now - t < windowMs);

  if (entry.timestamps.length >= maxHits) {
    const oldest = entry.timestamps[0];
    const retryAfterSeconds = Math.ceil((oldest + windowMs - now) / 1000);
    buckets.set(key, entry);
    return { allowed: false, remaining: 0, retryAfterSeconds };
  }

  entry.timestamps.push(now);
  buckets.set(key, entry);

  return {
    allowed: true,
    remaining: maxHits - entry.timestamps.length,
    retryAfterSeconds: 0,
  };
}

export function resetRateLimit(key: string): void {
  buckets.delete(key);
}

function configuredDurableBackend(): "redis" | "postgres" | null {
  const explicit = (process.env.RATE_LIMIT_BACKEND || "").trim().toLowerCase();
  if (explicit === "memory") return null;
  if (explicit === "redis") return "redis";
  if (explicit === "postgres") return "postgres";
  // Redis is only selected when the REST credentials the implementation
  // actually uses are present. A lone RATE_LIMIT_REDIS_URL must not flip
  // production into a backend that immediately throws (and then 429s everyone).
  if (process.env.UPSTASH_REDIS_REST_URL && process.env.UPSTASH_REDIS_REST_TOKEN) return "redis";
  if (process.env.NODE_ENV === "production" && process.env.DATABASE_URL) return "postgres";
  return null;
}

const DENY: RateLimitResult = { allowed: false, remaining: 0, retryAfterSeconds: 30 };

async function redisLimit(key: string, maxHits: number, windowMs: number): Promise<RateLimitResult> {
  const url = process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN;
  if (!url || !token) {
    throw new Error("redis rate limiter configured without REST credentials");
  }
  const windowSec = Math.max(1, Math.ceil(windowMs / 1000));
  const res = await fetch(`${url.replace(/\/+$/, "")}/pipeline`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify([
      ["INCR", key],
      ["EXPIRE", key, String(windowSec), "NX"],
      ["PTTL", key],
    ]),
  });
  if (!res.ok) throw new Error(`redis rate limiter HTTP ${res.status}`);
  const payload = (await res.json()) as Array<{ result: number }>;
  const count = Number(payload?.[0]?.result ?? 0);
  const pttl = Number(payload?.[2]?.result ?? windowMs);
  if (count > maxHits) {
    return {
      allowed: false,
      remaining: 0,
      retryAfterSeconds: Math.max(1, Math.ceil(Math.max(pttl, 0) / 1000)),
    };
  }
  return {
    allowed: true,
    remaining: Math.max(0, maxHits - count),
    retryAfterSeconds: 0,
  };
}

async function postgresLimit(key: string, maxHits: number, windowMs: number): Promise<RateLimitResult> {
  const { db } = await import("@/db");
  const windowSeconds = Math.max(1, Math.ceil(windowMs / 1000));
  const result = await db.execute<{ hit_count: number; window_start: Date | string }>(sql`
    INSERT INTO rate_limit_buckets (bucket_key, window_start, hit_count, updated_at)
    VALUES (${key}, now(), 1, now())
    ON CONFLICT (bucket_key) DO UPDATE
    SET
      hit_count = CASE
        WHEN rate_limit_buckets.window_start > now() - (${windowSeconds}::text || ' seconds')::interval
          THEN rate_limit_buckets.hit_count + 1
        ELSE 1
      END,
      window_start = CASE
        WHEN rate_limit_buckets.window_start > now() - (${windowSeconds}::text || ' seconds')::interval
          THEN rate_limit_buckets.window_start
        ELSE now()
      END,
      updated_at = now()
    RETURNING hit_count, window_start
  `);
  const row = result.rows[0];
  const count = Number(row?.hit_count ?? 0);
  if (count > maxHits) {
    const started = row?.window_start ? new Date(row.window_start).getTime() : Date.now();
    const retryAfterSeconds = Math.max(1, Math.ceil((started + windowMs - Date.now()) / 1000));
    return { allowed: false, remaining: 0, retryAfterSeconds };
  }
  return { allowed: true, remaining: Math.max(0, maxHits - count), retryAfterSeconds: 0 };
}

/**
 * Production-facing limiter. Uses a configured durable backend when present.
 * A configured backend that errors in production denies the request
 * (fail-closed). Development falls back to the in-memory window.
 */
export async function consumeRateLimit(
  key: string,
  maxHits: number,
  windowMs: number
): Promise<RateLimitResult> {
  const backend = configuredDurableBackend();
  if (!backend) {
    if (process.env.NODE_ENV === "production") {
      console.error(
        "[rate-limit] no durable backend in production — denying request (fail-closed)",
        { backend: (process.env.RATE_LIMIT_BACKEND || "unset").trim().toLowerCase() }
      );
      return DENY;
    }
    return checkRateLimit(key, maxHits, windowMs);
  }

  try {
    if (backend === "redis") return await redisLimit(key, maxHits, windowMs);
    return await postgresLimit(key, maxHits, windowMs);
  } catch (err) {
    if (process.env.NODE_ENV === "production") {
      console.error(
        "[rate-limit] durable backend failed — denying request (fail-closed)",
        { backend, code: safeServiceErrorCode(err) }
      );
      return DENY;
    }
    return checkRateLimit(key, maxHits, windowMs);
  }
}

export const RATE_LIMITS = {
  otpRequest: { max: 3, windowMs: 120_000 },
  otpVerify: { max: 5, windowMs: 120_000 },
  login: { max: 5, windowMs: 300_000 },
  agentSearch: { max: 20, windowMs: 60_000 },
  agentSupport: { max: 15, windowMs: 60_000 },
  agentMatchmake: { max: 10, windowMs: 60_000 },
  paymentCreate: { max: 10, windowMs: 3_600_000 },
  paymentVerify: { max: 10, windowMs: 3_600_000 },
  refundRequest: { max: 5, windowMs: 3_600_000 },
  requestCreate: { max: 20, windowMs: 3_600_000 },
  offerCreate: { max: 30, windowMs: 3_600_000 },
  reviewCreate: { max: 10, windowMs: 3_600_000 },
  appealCreate: { max: 5, windowMs: 3_600_000 },
  messageSend: { max: 100, windowMs: 3_600_000 },
  fileUpload: { max: 30, windowMs: 3_600_000 },
  fileAccess: { max: 60, windowMs: 60_000 },
  search: { max: 60, windowMs: 60_000 },
  specialistsList: { max: 60, windowMs: 60_000 },
  realtimeToken: { max: 30, windowMs: 60_000 },
  bookingSlotReserve: { max: 60, windowMs: 60_000 },
  bookingSlotRelease: { max: 60, windowMs: 60_000 },
  recoveryGenerate: { max: 3, windowMs: 600_000 },
  recoveryVerify: { max: 5, windowMs: 120_000 },
  totpVerify: { max: 5, windowMs: 120_000 },
  webauthnRegisterOptions: { max: 10, windowMs: 300_000 },
  webauthnLoginOptions: { max: 10, windowMs: 300_000 },
  webauthnVerify: { max: 8, windowMs: 120_000 },
  superAdminBootstrap: { max: 5, windowMs: 3_600_000 },
  // Organizational (username + password) login. Two independent buckets are
  // consumed per attempt: one per IP (shared by everyone behind it) and one per
  // username (so rotating IPs does not multiply the guesses per account).
  staffLoginIp: { max: 12, windowMs: 300_000 },
  staffLoginUser: { max: 6, windowMs: 300_000 },
  // Self-service password change (session required).
  staffPasswordChange: { max: 5, windowMs: 900_000 },
} as const;
