// ─── KARIXO TRUSTED CLIENT-IP EXTRACTION ────────────────────────────────────
// Single source of truth for "who is the caller, network-wise". The platform
// is deployed behind exactly one edge proxy (the Runflare edge) in front of
// the web container; everything before that proxy is controlled by the client
// and MUST NOT be trusted.
//
// Rules (fail closed):
//   1. `X-Forwarded-For` is only honored for the entries the trusted proxies
//      appended. The number of trusted hops is `KARIXO_TRUSTED_PROXY_HOPS`
//      (default 1, clamped to 0–8). With 0 the header is ignored entirely
//      (direct-origin deployments), so a caller cannot pick its own IP.
//   2. Every entry must parse as a strict IPv4 dotted-quad (octets 0–255, no
//      leading zeros) or a strict IPv6 address (compression allowed, optional
//      v4-mapped tail, no zone ids). If ANY entry is invalid, or the header is
//      oversized, or it carries fewer entries than the trusted hops, the whole
//      header is treated as hostile and no IP is reported.
//   3. The client address is the entry at index `length - hops` — i.e. the
//      address the outermost trusted proxy observed, never the left-most
//      (client-supplied) one.
//   4. `x-real-ip` is honored only when at least one hop is trusted and the
//      request carries no XFF header at all. It is validated the same way.
//   5. When no trustworthy IP exists, callers receive `null`. Rate limiters
//      deliberately share one bucket per scope for unidentifiable callers
//      (fail closed — an attacker without a parseable IP is limited just the
//      same), while audit records store NULL instead of a fake address.
//
// This module performs no DNS and no network I/O; it is safe for edge and
// Node runtimes.

const MAX_HEADER_LENGTH = 512;
const MAX_XFF_ENTRIES = 16;
const DEFAULT_TRUSTED_PROXY_HOPS = 1;
const MAX_TRUSTED_PROXY_HOPS = 8;

function isValidIpv4(token: string): boolean {
  const parts = token.split(".");
  if (parts.length !== 4) return false;
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return false;
    if (part.length > 1 && part.charCodeAt(0) === 48 /* "0" */) return false; // no leading zeros
    if (Number(part) > 255) return false;
  }
  return true;
}

function isValidIpv6(token: string): boolean {
  if (token.length === 0 || token.length > 45) return false;
  if (!/^[0-9A-Fa-f:.]+$/.test(token)) return false; // no zone ids ("%"), no other junk

  let s = token;
  // Embedded IPv4 tail (e.g. ::ffff:192.0.2.1) — replace with two hex groups.
  if (s.includes(".")) {
    const lastColon = s.lastIndexOf(":");
    if (lastColon === -1) return false;
    const tail = s.slice(lastColon + 1);
    if (!isValidIpv4(tail)) return false;
    const octets = tail.split(".").map(Number);
    const hi = (((octets[0] << 8) | octets[1]) >>> 0).toString(16);
    const lo = (((octets[2] << 8) | octets[3]) >>> 0).toString(16);
    s = `${s.slice(0, lastColon + 1)}${hi}:${lo}`;
  }

  const halves = s.split("::");
  if (halves.length > 2) return false;
  const sides = halves.map((half) => (half === "" ? [] : half.split(":")));
  for (const side of sides) {
    for (const group of side) {
      if (!/^[0-9A-Fa-f]{1,4}$/.test(group)) return false;
    }
  }
  const total = sides.reduce((count, side) => count + side.length, 0);
  if (halves.length === 2) {
    // "::" must compress at least one group of zeros.
    return total <= 7;
  }
  return total === 8;
}

function isValidIpToken(token: string): boolean {
  // IPv6 embeds an optional IPv4 tail, so a token containing ":" is always IPv6.
  return token.includes(":") ? isValidIpv6(token) : isValidIpv4(token);
}

/** Lowercase and unmap `::ffff:a.b.c.d` to dotted-quad so representations bucket identically. */
function normalizeIp(token: string): string {
  const lower = token.toLowerCase();
  const mappedDotted = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/.exec(lower);
  if (mappedDotted) return mappedDotted[1];
  const mappedHex = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(lower);
  if (mappedHex) {
    const hi = parseInt(mappedHex[1], 16);
    const lo = parseInt(mappedHex[2], 16);
    return `${(hi >> 8) & 255}.${hi & 255}.${(lo >> 8) & 255}.${lo & 255}`;
  }
  return lower;
}

/** Parse the configured trusted proxy hop count. Defaults to 1; clamped to 0–8. */
export function trustedProxyHops(override?: number): number {
  if (override !== undefined) {
    return Number.isFinite(override) ? Math.min(MAX_TRUSTED_PROXY_HOPS, Math.max(0, Math.trunc(override))) : DEFAULT_TRUSTED_PROXY_HOPS;
  }
  const raw = (process.env.KARIXO_TRUSTED_PROXY_HOPS ?? "").trim();
  if (raw === "") return DEFAULT_TRUSTED_PROXY_HOPS;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed < 0) return DEFAULT_TRUSTED_PROXY_HOPS;
  return Math.min(MAX_TRUSTED_PROXY_HOPS, Math.trunc(parsed));
}

export interface ExtractClientIpOptions {
  /** Explicit hop override (tests). Defaults to the KARIXO_TRUSTED_PROXY_HOPS env var. */
  trustedProxyHops?: number;
}

/**
 * Returns the validated client IP, or `null` when the request does not carry
 * a trustworthy one. Never throws.
 */
export function extractClientIp(headers: Headers, options: ExtractClientIpOptions = {}): string | null {
  const hops = trustedProxyHops(options.trustedProxyHops);

  const forwarded = headers.get("x-forwarded-for");
  if (forwarded !== null) {
    if (forwarded.length === 0 || forwarded.length > MAX_HEADER_LENGTH) return null;
    const entries = forwarded.split(",").map((entry) => entry.trim());
    if (entries.length === 0 || entries.length > MAX_XFF_ENTRIES) return null;
    if (!entries.every(isValidIpToken)) return null;
    if (hops === 0) return null; // direct origin: the header is entirely client-controlled
    const index = entries.length - hops;
    if (index < 0) return null; // fewer entries than trusted hops — inconsistent header
    return normalizeIp(entries[index]);
  }

  if (hops > 0) {
    const realIp = headers.get("x-real-ip")?.trim();
    if (realIp && realIp.length <= 45 && isValidIpToken(realIp)) return normalizeIp(realIp);
  }
  return null;
}
