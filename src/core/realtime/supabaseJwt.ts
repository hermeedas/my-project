import { SignJWT, jwtVerify } from "jose";

// ─── KARIXO SUPABASE REALTIME JWT (P1) ─────────────────────────────────────
// Mints short-lived custom JWTs that Supabase Realtime accepts via
// `realtime.setAuth(jwt)`. The token is HS256-signed with the Supabase JWT
// secret (Project Settings → API → JWT settings). Its `role: "authenticated"`
// claim maps the connection to the RLS `authenticated` role, and `sub` is the
// Karixo user id that the RLS policies (migration 0029) compare against.
//
// Security properties:
//   * 5-minute TTL, no extra claims/privileges.
//   * Fail-closed: without SUPABASE_JWT_SECRET we refuse to mint (return
//     null) — the client falls back to REST polling; nothing depends on
//     realtime.
//   * Never exposed to the client except through the authenticated
//     /api/realtime/token endpoint.

const TTL_SECONDS = 300;
const ALG = "HS256";

function secretKey(): Uint8Array | null {
  const secret = process.env.SUPABASE_JWT_SECRET;
  if (!secret || secret.length < 16) return null;
  return new TextEncoder().encode(secret);
}

export interface RealtimeToken {
  token: string;
  /** ISO timestamp of the token's expiry (client re-mints / re-applies before then). */
  expiresAt: string;
}

/** Mint a Supabase-compatible realtime JWT for a Karixo user id. */
export async function mintRealtimeToken(userId: string): Promise<RealtimeToken | null> {
  const key = secretKey();
  if (!key) return null;

  const now = Math.floor(Date.now() / 1000);
  const token = await new SignJWT({ role: "authenticated" })
    .setProtectedHeader({ alg: ALG })
    .setSubject(userId)
    .setIssuedAt(now)
    .setExpirationTime(now + TTL_SECONDS)
    .sign(key);

  return { token, expiresAt: new Date((now + TTL_SECONDS) * 1000).toISOString() };
}

/** Verify a realtime JWT; returns the subject on success, null on any failure. */
export async function verifyRealtimeToken(token: string): Promise<{ sub: string } | null> {
  const key = secretKey();
  if (!key) return null;
  try {
    const { payload } = await jwtVerify(token, key);
    if (typeof payload.sub !== "string" || payload.sub.length === 0) return null;
    return { sub: payload.sub };
  } catch {
    return null;
  }
}
