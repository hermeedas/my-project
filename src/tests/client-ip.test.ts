// ─── KARIXO TRUSTED CLIENT-IP SUITE ───────────────────────────────────────
// Regression coverage for `extractClientIp` (src/core/utils/clientIp.ts) and
// the shared `extractIp` boundary. Verifies:
//   - valid IPv4 / IPv6 parsing (compression, v4-mapped tails, boundaries)
//   - trusted-proxy-hops semantics (default 1, configurable, clamped)
//   - left-most (client-supplied) entries are never selected
//   - hostile headers fail closed to null (bad octets, zone ids, leading
//     zeros, oversized headers, too many entries, truncated chains)
//   - direct-origin mode (hops=0) ignores XFF entirely
//   - x-real-ip honored only without XFF and only with ≥1 trusted hop
//   - source contract: no route under src/app parses x-forwarded-for itself
//
// Pure unit suite — no database required.

import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { extractClientIp, trustedProxyHops } from "@/core/utils/clientIp";
import { extractIp } from "@/core/utils/userAgent";

let passed = 0;
let failed = 0;

function check(name: string, ok: boolean, extra?: unknown) {
  if (ok) {
    passed++;
    console.log(`✅ ${name}`);
  } else {
    failed++;
    console.log(`❌ ${name}`, extra ?? "");
  }
}

function headersOf(entries: Record<string, string>): Headers {
  return new Headers(entries);
}

function main() {
  console.log("\n🌐 Karixo Trusted Client-IP (XFF trust model)");
  console.log("==================================================");

  // ── IPv4 validation boundaries ────────────────────────────────────────
  check("strict IPv4 accepted", extractClientIp(headersOf({ "x-forwarded-for": "203.0.113.7" }), { trustedProxyHops: 1 }) === "203.0.113.7");
  check("octet 255 accepted / 256 rejected",
    extractClientIp(headersOf({ "x-forwarded-for": "255.255.255.255" }), { trustedProxyHops: 1 }) === "255.255.255.255" &&
    extractClientIp(headersOf({ "x-forwarded-for": "256.1.1.1" }), { trustedProxyHops: 1 }) === null);
  check("leading-zero octets rejected (ambiguous parse)",
    extractClientIp(headersOf({ "x-forwarded-for": "010.0.0.1" }), { trustedProxyHops: 1 }) === null);
  check("octet 00 rejected, 0 accepted",
    extractClientIp(headersOf({ "x-forwarded-for": "0.0.0.0" }), { trustedProxyHops: 1 }) === "0.0.0.0" &&
    extractClientIp(headersOf({ "x-forwarded-for": "00.1.1.1" }), { trustedProxyHops: 1 }) === null);
  check("negative / signed octets rejected",
    extractClientIp(headersOf({ "x-forwarded-for": "1.2.3.-4" }), { trustedProxyHops: 1 }) === null &&
    extractClientIp(headersOf({ "x-forwarded-for": "1.2.3.+4" }), { trustedProxyHops: 1 }) === null);

  // ── IPv6 validation ───────────────────────────────────────────────────
  check("full-form IPv6 accepted",
    extractClientIp(headersOf({ "x-forwarded-for": "2001:4860:4860:0:0:0:0:8888" }), { trustedProxyHops: 1 }) === "2001:4860:4860:0:0:0:0:8888");
  check("compressed IPv6 accepted",
    extractClientIp(headersOf({ "x-forwarded-for": "2001:4860::8888" }), { trustedProxyHops: 1 }) === "2001:4860::8888");
  check("loopback ::1 accepted",
    extractClientIp(headersOf({ "x-forwarded-for": "::1" }), { trustedProxyHops: 1 }) === "::1");
  check("double-compression rejected",
    extractClientIp(headersOf({ "x-forwarded-for": "1::2::3" }), { trustedProxyHops: 1 }) === null);
  check("too many IPv6 groups rejected",
    extractClientIp(headersOf({ "x-forwarded-for": "1:2:3:4:5:6:7:8:9" }), { trustedProxyHops: 1 }) === null);
  check("invalid hex group rejected",
    extractClientIp(headersOf({ "x-forwarded-for": "2001:4860::zzzz" }), { trustedProxyHops: 1 }) === null);
  check("zone id rejected (not a valid XFF citizen)",
    extractClientIp(headersOf({ "x-forwarded-for": "fe80::1%eth0" }), { trustedProxyHops: 1 }) === null);
  check("v4-mapped IPv6 unmapped to dotted-quad",
    extractClientIp(headersOf({ "x-forwarded-for": "::ffff:192.0.2.44" }), { trustedProxyHops: 1 }) === "192.0.2.44");
  check("hex v4-mapped IPv6 unmapped to dotted-quad",
    extractClientIp(headersOf({ "x-forwarded-for": "::ffff:c000:022c" }), { trustedProxyHops: 1 }) === "192.0.2.44");
  check("oversized IPv6 token rejected",
    extractClientIp(headersOf({ "x-forwarded-for": `${"1".repeat(40)}::` }), { trustedProxyHops: 1 }) === null);

  // ── Trusted-hop semantics (the core of the A4 fix) ────────────────────
  check("single proxy (default 1 hop): proxy-appended entry wins over client-supplied one",
    extractClientIp(headersOf({ "x-forwarded-for": "6.6.6.6, 203.0.113.9" })) === "203.0.113.9");
  check("two proxies (2 hops): right-most trusted entry wins",
    extractClientIp(headersOf({ "x-forwarded-for": "6.6.6.6, 198.51.100.2, 203.0.113.9" }), { trustedProxyHops: 2 }) === "198.51.100.2");
  check("spoofed chain prefix is ignored behind one edge",
    extractClientIp(headersOf({ "x-forwarded-for": "1.1.1.1, 2.2.2.2, 3.3.3.3, 198.51.100.23" })) === "198.51.100.23");
  check("fewer entries than trusted hops → header inconsistent → null",
    extractClientIp(headersOf({ "x-forwarded-for": "203.0.113.9" }), { trustedProxyHops: 2 }) === null);
  check("zero hops (direct origin): XFF ignored entirely",
    extractClientIp(headersOf({ "x-forwarded-for": "203.0.113.9" }), { trustedProxyHops: 0 }) === null);
  check("zero hops: even a clean single entry is refused",
    extractClientIp(headersOf({ "x-forwarded-for": "8.8.8.8, 1.1.1.1" }), { trustedProxyHops: 0 }) === null);
  check("invalid entry anywhere rejects the whole header (never skipped over)",
    extractClientIp(headersOf({ "x-forwarded-for": "garbage, 203.0.113.9" })) === null);
  check("empty entries rejected",
    extractClientIp(headersOf({ "x-forwarded-for": "203.0.113.9, , 198.51.100.1" })) === null);
  check("header above 512 bytes rejected",
    extractClientIp(headersOf({ "x-forwarded-for": Array.from({ length: 9 }, () => "203.0.113.200").join(", ") + `, ${"9".repeat(400)}` })) === null);
  check("more than 16 entries rejected",
    extractClientIp(headersOf({ "x-forwarded-for": Array.from({ length: 17 }, (_, i) => `192.0.2.${i + 1}`).join(", ") })) === null);

  // ── x-real-ip fallback ────────────────────────────────────────────────
  check("x-real-ip honored when XFF absent and ≥1 hop trusted",
    extractClientIp(headersOf({ "x-real-ip": "198.51.100.77" })) === "198.51.100.77");
  check("x-real-ip ignored with 0 trusted hops",
    extractClientIp(headersOf({ "x-real-ip": "198.51.100.77" }), { trustedProxyHops: 0 }) === null);
  check("x-real-ip ignored when XFF present (XFF is authoritative)",
    extractClientIp(headersOf({ "x-forwarded-for": "203.0.113.9", "x-real-ip": "198.51.100.77" })) === "203.0.113.9");
  check("x-real-ip validated like any other address",
    extractClientIp(headersOf({ "x-real-ip": "999.999.999.999" })) === null);
  check("no headers at all → null",
    extractClientIp(headersOf({})) === null);

  // ── Env parsing / clamping ────────────────────────────────────────────
  const saved = process.env.KARIXO_TRUSTED_PROXY_HOPS;
  try {
    delete process.env.KARIXO_TRUSTED_PROXY_HOPS;
    check("default hop count is 1", trustedProxyHops() === 1);
    process.env.KARIXO_TRUSTED_PROXY_HOPS = "2";
    check("env override honored", trustedProxyHops() === 2);
    process.env.KARIXO_TRUSTED_PROXY_HOPS = "0";
    check("env 0 honored (direct origin mode)", trustedProxyHops() === 0);
    process.env.KARIXO_TRUSTED_PROXY_HOPS = "99";
    check("hop count clamped to 8", trustedProxyHops() === 8);
    process.env.KARIXO_TRUSTED_PROXY_HOPS = "not-a-number";
    check("garbage env falls back to default 1", trustedProxyHops() === 1);
    process.env.KARIXO_TRUSTED_PROXY_HOPS = "-3";
    check("negative env falls back to default 1", trustedProxyHops() === 1);
  } finally {
    if (saved === undefined) delete process.env.KARIXO_TRUSTED_PROXY_HOPS;
    else process.env.KARIXO_TRUSTED_PROXY_HOPS = saved;
  }

  // ── Shared extractIp boundary ─────────────────────────────────────────
  check("extractIp returns null (never the Persian unknown sentinel) when undeterminable",
    extractIp(headersOf({})) === null);
  check("extractIp returns the trusted entry with default hops",
    extractIp(headersOf({ "x-forwarded-for": "203.0.113.9" })) === "203.0.113.9");

  // ── Source contract: routes never parse XFF themselves ────────────────
  const offenders: string[] = [];
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir)) {
      const full = join(dir, entry);
      if (statSync(full).isDirectory()) walk(full);
      else if (/\.(ts|tsx)$/.test(entry)) {
        const text = readFileSync(full, "utf8");
        if (text.includes('"x-forwarded-for"') || text.includes("'x-forwarded-for'")) {
          if (!full.includes(join("core", "utils", "clientIp.ts")) &&
              !full.includes(join("core", "utils", "userAgent.ts")) &&
              !text.includes("extractIp") && !text.includes("extractClientIp") && !text.includes("clientIp(")) {
            offenders.push(full);
          }
        }
      }
    }
  };
  walk(join(process.cwd(), "src", "app"));
  check("no API route reads x-forwarded-for without the shared extractor", offenders.length === 0, offenders);

  console.log(`\nTrusted Client-IP suite: ${passed} passed, ${failed} failed`);
  process.exit(failed > 0 ? 1 : 0);
}

main();
