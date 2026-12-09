// ─── KARIXO PASSWORD HASHING (NODE-ONLY) ───────────────────────────────────
// Organizational (staff) accounts authenticate with username + password. This
// module is the ONLY place a password is ever turned into, or checked against,
// a stored verifier.
//
// Algorithm: scrypt (RFC 7914) — memory-hard, in Node core (no native build,
// no supply-chain surface), and available in every Node version this project
// supports. Parameters are stored INSIDE the verifier string, so the cost can be
// raised later and old verifiers still verify (and get upgraded on next login).
//
// Stored format (single column, varchar(255)):
//
//     scrypt$1$<N>$<r>$<p>$<salt-b64>$<derived-key-b64>
//
// Properties:
//   • unique 16-byte random salt per password
//   • optional server-side pepper from `AUTH_PASSWORD_PEPPER` (HMAC-SHA256),
//     so a stolen database alone is not enough to run an offline attack
//   • comparison with `timingSafeEqual` (no early-exit byte comparison)
//   • unknown-username logins verify against a real dummy verifier, so the
//     response time does not reveal whether an account exists
//   • work is capped and the input is length-bounded by the caller, so a
//     request can never turn into an unbounded CPU/memory burn
//
// ⚠️  Never import this file from `src/proxy.ts` or any edge-runtime module.
//     `node:crypto`'s scrypt is not available on the edge runtime.

import { createHmac, randomBytes, scrypt as scryptCallback, timingSafeEqual } from "node:crypto";

const ALGORITHM_TAG = "scrypt";
const FORMAT_VERSION = 1;

/** Cost parameters. ~64 MiB, ~120-200 ms on current server hardware. */
export const SCRYPT_PARAMS = { N: 32768, r: 8, p: 1 } as const;
const SALT_BYTES = 16;
const KEY_BYTES = 64;
/** scrypt needs ~128 * N * r bytes; give it headroom and never more. */
const MAX_MEM = 128 * 1024 * 1024;

const DEV_PEPPER = "karixo-development-pepper-do-not-use-in-production";

/**
 * Server-side pepper.
 *
 * In production a missing pepper is a hard error (fail-closed): silently
 * hashing without it would quietly downgrade every stored verifier.
 */
export function authPasswordPepper(): string {
  const configured = process.env.AUTH_PASSWORD_PEPPER;
  if (typeof configured === "string" && configured.trim().length >= 16) {
    return configured.trim();
  }
  if (process.env.NODE_ENV === "production") {
    throw new Error("[auth] AUTH_PASSWORD_PEPPER is missing or too short (min 16 chars)");
  }
  return DEV_PEPPER;
}

/** True when a pepper is configured (used by the readiness/diagnostics view). */
export function hasAuthPasswordPepper(): boolean {
  const configured = process.env.AUTH_PASSWORD_PEPPER;
  return typeof configured === "string" && configured.trim().length >= 16;
}

function pepper(password: string): Buffer {
  return createHmac("sha256", authPasswordPepper()).update(password, "utf8").digest();
}

function scryptAsync(
  password: Buffer,
  salt: Buffer,
  keylen: number,
  params: { N: number; r: number; p: number }
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scryptCallback(
      password,
      salt,
      keylen,
      { N: params.N, r: params.r, p: params.p, maxmem: MAX_MEM },
      (err, derived) => {
        if (err) reject(err);
        else resolve(derived as Buffer);
      }
    );
  });
}

/** Hash a plaintext password into a storable verifier. */
export async function hashPassword(plaintext: string): Promise<string> {
  if (typeof plaintext !== "string" || plaintext.length === 0) {
    throw new Error("password must be a non-empty string");
  }
  const salt = randomBytes(SALT_BYTES);
  const derived = await scryptAsync(pepper(plaintext), salt, KEY_BYTES, SCRYPT_PARAMS);
  return [
    ALGORITHM_TAG,
    String(FORMAT_VERSION),
    String(SCRYPT_PARAMS.N),
    String(SCRYPT_PARAMS.r),
    String(SCRYPT_PARAMS.p),
    salt.toString("base64"),
    derived.toString("base64"),
  ].join("$");
}

interface ParsedVerifier {
  params: { N: number; r: number; p: number };
  salt: Buffer;
  derived: Buffer;
}

function parseVerifier(stored: string): ParsedVerifier | null {
  if (typeof stored !== "string") return null;
  const parts = stored.split("$");
  if (parts.length !== 7) return null;
  const [tag, version, n, r, p, saltB64, derivedB64] = parts;
  if (tag !== ALGORITHM_TAG || version !== String(FORMAT_VERSION)) return null;

  const N = Number(n);
  const rr = Number(r);
  const pp = Number(p);
  // Reject values outside sane bounds: a tampered row must not be able to make
  // the verifier allocate gigabytes or spin forever.
  if (!Number.isInteger(N) || N < 16384 || N > 1 << 20) return null;
  if (!Number.isInteger(rr) || rr < 8 || rr > 32) return null;
  if (!Number.isInteger(pp) || pp < 1 || pp > 4) return null;

  let salt: Buffer;
  let derived: Buffer;
  try {
    salt = Buffer.from(saltB64, "base64");
    derived = Buffer.from(derivedB64, "base64");
  } catch {
    return null;
  }
  if (salt.length < 8 || salt.length > 64) return null;
  if (derived.length < 32 || derived.length > 128) return null;

  return { params: { N, r: rr, p: pp }, salt, derived };
}

/** True when a stored string looks like a verifier this module can check. */
export function isPasswordVerifier(stored: unknown): stored is string {
  return typeof stored === "string" && parseVerifier(stored) !== null;
}

/**
 * Verify a plaintext password against a stored verifier.
 *
 * Returns `false` — never throws — for malformed, empty, or unknown formats,
 * and always burns one scrypt call so callers cannot distinguish "no account"
 * from "wrong password" by timing.
 */
export async function verifyPassword(plaintext: string, stored: unknown): Promise<boolean> {
  if (typeof plaintext !== "string" || plaintext.length === 0) {
    await verifyPasswordWithDummyWork("");
    return false;
  }

  const parsed = isPasswordVerifier(stored) ? parseVerifier(stored) : null;
  if (!parsed) {
    await verifyPasswordWithDummyWork(plaintext);
    return false;
  }

  let candidate: Buffer;
  try {
    candidate = await scryptAsync(pepper(plaintext), parsed.salt, parsed.derived.length, parsed.params);
  } catch {
    return false;
  }

  if (candidate.length !== parsed.derived.length) return false;
  return timingSafeEqual(candidate, parsed.derived);
}

/**
 * Constant-work verification used when the account does not exist (or has no
 * password set yet). The verifier below was generated with the same
 * algorithm/parameters and a random salt; it can never match a real password.
 */
const DUMMY_VERIFIER =
  "scrypt$1$32768$8$1$oIhbMmN48wP1EAxEbDQjQw==$dOmt0E2qs1cenaoMfCjMhfvz9qjf/OyWsFZIsTY04Pw1fCUorx3FCedoumdphtXTU+o6vwJinwAz3nMlgn9dSQ==";

export async function verifyPasswordWithDummyWork(plaintext: string): Promise<false> {
  const parsed = parseVerifier(DUMMY_VERIFIER);
  if (parsed) {
    try {
      const candidate = await scryptAsync(
        pepper(typeof plaintext === "string" ? plaintext : ""),
        parsed.salt,
        parsed.derived.length,
        parsed.params
      );
      timingSafeEqual(candidate, parsed.derived);
    } catch {
      /* the result is discarded — this call only equalises timing */
    }
  }
  return false;
}

/**
 * True when a verifier was produced with weaker parameters than today's and
 * should be transparently replaced after a successful login.
 */
export function passwordNeedsRehash(stored: unknown): boolean {
  const parsed = isPasswordVerifier(stored) ? parseVerifier(stored) : null;
  if (!parsed) return true;
  return (
    parsed.params.N < SCRYPT_PARAMS.N ||
    parsed.params.r < SCRYPT_PARAMS.r ||
    parsed.params.p < SCRYPT_PARAMS.p ||
    parsed.derived.length < KEY_BYTES
  );
}

/**
 * Compare two secrets without leaking length or content through timing.
 * Used for the env-defined bootstrap credential check.
 */
export function safeEqualSecret(a: string, b: string): boolean {
  const left = Buffer.from(typeof a === "string" ? a : "", "utf8");
  const right = Buffer.from(typeof b === "string" ? b : "", "utf8");
  // Hash both sides first so differing lengths still take the same path.
  const leftDigest = createHmac("sha256", "karixo-secret-compare").update(left).digest();
  const rightDigest = createHmac("sha256", "karixo-secret-compare").update(right).digest();
  return timingSafeEqual(leftDigest, rightDigest);
}
