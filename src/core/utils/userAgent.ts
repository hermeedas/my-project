// ─── KARIXO USER-AGENT PARSER ─────────────────────────────────────────────
// Lightweight, dependency-free UA parsing for audit forensics.

import { extractClientIp } from "./clientIp";

export interface ParsedUserAgent {
  browser: string;
  os: string;
  raw: string;
}

const BROWSER_RULES: Array<{ test: RegExp; name: string }> = [
  { test: /Edg\//i, name: "Microsoft Edge" },
  { test: /OPR\/|Opera/i, name: "Opera" },
  { test: /Firefox\//i, name: "Firefox" },
  { test: /Chrome\//i, name: "Chrome" },
  { test: /Safari\//i, name: "Safari" },
];

const OS_RULES: Array<{ test: RegExp; name: string }> = [
  { test: /Windows NT 10/i, name: "Windows 10/11" },
  { test: /Windows NT/i, name: "Windows" },
  { test: /iPhone|iPad|iPod/i, name: "iOS" },
  { test: /Android/i, name: "Android" },
  { test: /Mac OS X/i, name: "macOS" },
  { test: /Linux/i, name: "Linux" },
];

export function parseUserAgent(raw: string | null | undefined): ParsedUserAgent {
  const ua = raw || "";
  const browser = BROWSER_RULES.find((r) => r.test.test(ua))?.name || "نامشخص";
  const os = OS_RULES.find((r) => r.test.test(ua))?.name || "نامشخص";
  return { browser, os, raw: ua };
}

/**
 * Extracts the caller IP from trusted proxy headers, or `null` when no
 * trustworthy address exists (see `./clientIp` for the trust model).
 * Callers that need a bounded string use `?? "unknown"` — rate limiters
 * deliberately share one bucket per scope for such callers.
 */
export function extractIp(headers: Headers): string | null {
  return extractClientIp(headers);
}
