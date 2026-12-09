/** Browser-safe internal redirects. Do not import server crypto in this module. */
export function sanitizeRedirectUrl(url: string | null | undefined): string | null {
  if (!url || typeof url !== "string") return null;
  const trimmed = url.trim();
  // URL parsers strip embedded tabs/newlines before parsing, which can turn
  // an apparent single-slash path into an external/protocol-relative URL.
  if (!trimmed.startsWith("/") || trimmed.startsWith("//") || trimmed.startsWith("/\\")) return null;
  if (Array.from(trimmed).some(char => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127)) return null;
  return trimmed;
}
