/** One trusted origin for the browser client and its CSP allowlist. */
export function getRealtimeEndpoint(value: string | undefined) {
  try {
    const url = new URL(value ?? "");
    if (url.protocol !== "https:" || url.pathname !== "/" || url.username || url.password || url.search || url.hash) return null;
    // Don't let valid URL punctuation become syntax in a CSP source token.
    if (!/^[a-z0-9.:[\]-]+$/i.test(url.host) || url.href !== `${url.origin}/`) return null;
    url.protocol = "wss:";
    return { origin: url.origin, endpoint: new URL("/realtime/v1", url).href };
  } catch { return null; }
}
