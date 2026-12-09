/** These paths get an HTTP directive even when the response is a redirect,
 * file, or API error. This is not authorization. Keep exact segment matching. */
export const privateCrawlPrefixes = [
  "api", "identity-verification", "admin", "client", "specialist", "chat", "finance", "moderator", "super-admin",
  "support", "notifications", "profile", "requests", "payment-gateway",
] as const;

// Auth tools/noindex pages and public marketplace profiles can expose their
// removal directive. Do not block them in robots.txt before it can be read.
export const noindexReadPrefixes = ["login", "register", "search", "specialists/:tool"] as const;
export const privateRobotsHeader = { key: "X-Robots-Tag", value: "noindex, nofollow, nosnippet, noimageindex" };
export const robotsDisallow = [...privateCrawlPrefixes.filter((p) => p !== "support"), "support/desk"].flatMap((p) => [`/${p}$`, `/${p}/`]);
