// Driver errors (including nested Drizzle errors) can contain bound SQL values.
// Only emit a known transport code or a five-character PostgreSQL SQLSTATE.
const TRANSPORT_CODES = new Set([
  "ECONNREFUSED", "ECONNRESET", "ENETUNREACH", "EHOSTUNREACH", "ETIMEDOUT",
  "EPIPE", "ENOTFOUND", "EAI_AGAIN", "CERT_HAS_EXPIRED", "ERR_TLS_CERT_ALTNAME_INVALID",
  "SELF_SIGNED_CERT_IN_CHAIN", "UNABLE_TO_VERIFY_LEAF_SIGNATURE",
]);

export function safeServiceErrorCode(error: unknown): string {
  let current = error;
  for (let depth = 0; depth < 3 && typeof current === "object" && current !== null; depth++) {
    const { code, cause } = current as { code?: unknown; cause?: unknown };
    if (typeof code === "string" && (TRANSPORT_CODES.has(code) || /^[A-Z0-9]{5}$/.test(code))) return code;
    current = cause;
  }
  return "unavailable";
}
