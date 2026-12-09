// ─── KARIXO CLIENT SESSION HELPERS ─────────────────────────────────────────
// The session credential is an HttpOnly cookie — same-origin fetch() sends it
// automatically, so no call site needs any auth header.
//
// The legacy `karixo_token` localStorage / `Authorization: Bearer` channel has
// been removed. The server `getSessionToken()` no longer accepts a Bearer
// header; a raw token is never stored in the browser.

export function getStoredToken(): string | null {
  // Legacy channel removed. Callers must not rely on a client-side token.
  return null;
}

/** Cookie-based auth needs no explicit headers. Kept for call-site stability. */
export function authHeaders(): Record<string, string> {
  return {};
}

/** Only a positive server acknowledgment permits the UI to report logout. */
export async function confirmBrowserLogout(): Promise<boolean> {
  try {
    const response = await fetch("/api/auth/logout", {
      method: "POST", cache: "no-store", redirect: "error", keepalive: true, signal: AbortSignal.timeout(8_000),
    });
    return response.ok && (await response.json()).success === true;
  } catch { return false; }
}
