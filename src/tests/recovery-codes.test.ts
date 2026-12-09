// ─── KARIXO RECOVERY CODES SUITE (P10) ─────────────────────────────────────
// Integration tests for the single-use backup-code login path:
//   - migration 0027 applied (recovery_codes table)
//   - generation: 8 random 10-char codes, only HMAC digests stored (hash ≠
//     plaintext, never a reversible value)
//   - single-use claim: replay (even concurrent) fails — atomic UPDATE claim
//   - generic failure for unknown codes
//   - rotating the set revokes the previous set
//   - route-level: recovery verify creates a session; invalid → generic 400
//
// Requires DATABASE_URL and migration 0027 applied.

import { db } from "@/db";
import { eq, sql } from "drizzle-orm";
import { users } from "@/db/schema";
import { recoveryCodes } from "@/db/otp-schema";
import { normalizeIranianMobile } from "@/services/otp/otp-phone";
import {
  generateRecoveryCodes,
  claimRecoveryCode,
  countActiveRecoveryCodes,
  revokeAllRecoveryCodes,
  hashRecoveryCodeForTest,
  RECOVERY_CODE_COUNT,
  RECOVERY_CODE_LENGTH,
} from "@/services/otp/recovery-codes";
import { POST as verifyRoute } from "@/app/api/auth/recovery/verify/route";
import { SESSION_COOKIE } from "@/app/api/_lib/session-manager";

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

function phoneFromId(id: string): string {
  let h = 0;
  for (const ch of id) h = (h * 31 + ch.charCodeAt(0)) % 1_000_000;
  return `0935${String(h).padStart(7, "0")}`;
}

function fakeReq(body: unknown, headers: Record<string, string> = {}): any {
  return {
    json: async () => body,
    headers: {
      get: (name: string) => headers[name.toLowerCase()] ?? null,
    },
    cookies: { get: () => undefined },
  } as any;
}

async function main() {
  console.log("\n🔑 Karixo Recovery Codes Tests (P10)");
  console.log("==================================================");

  if (!process.env.DATABASE_URL) {
    console.error("❌ DATABASE_URL is not set — this suite requires a real database.");
    process.exit(1);
  }

  const stamp = Date.now().toString(36);
  const userId = `usr_p10_rc_${stamp}`;
  const phone = phoneFromId(userId);

  try {
    // ── 0. Migration applied ──────────────────────────────────────────────
    const tbl = await db.execute(sql`SELECT 1 AS x FROM information_schema.tables
      WHERE table_schema='public' AND table_name='recovery_codes'`);
    check("migration 0027 applied: recovery_codes table exists", tbl.rows.length === 1);

    const storedPhone = normalizeIranianMobile(phone)!; // users.phone is stored in international format
    await db.insert(users).values({
      id: userId,
      phone: storedPhone,
      role: "client",
      isActive: true,
      isVerified: true,
      firstName: "بازیابی",
      lastName: "تست",
    }).onConflictDoNothing();

    // ── 1. Generation: count, length, alphabet, hashes ────────────────────
    const codes = await generateRecoveryCodes(userId);
    check(`generates ${RECOVERY_CODE_COUNT} codes`, codes.length === RECOVERY_CODE_COUNT, codes.length);
    check(
      "every code is 10 chars from the safe alphabet",
      codes.every((c) => c.length === RECOVERY_CODE_LENGTH && /^[A-HJ-NP-Z2-9]{10}$/.test(c)),
      codes
    );

    const rows = await db.select().from(recoveryCodes).where(eq(recoveryCodes.userId, userId));
    check("exactly 8 digest rows persisted", rows.length === RECOVERY_CODE_COUNT, rows.length);
    check(
      "stored values are HMAC digests, never plaintext",
      rows.every((r) => !codes.includes(r.codeHash) && /^[0-9a-f]{64}$/.test(r.codeHash)),
      rows.map((r) => r.codeHash)
    );
    const expectedHash = hashRecoveryCodeForTest(userId, codes[0]);
    check(
      "hash is deterministic and matches the stored digest",
      rows.some((r) => r.codeHash === expectedHash)
    );

    // ── 2. Single-use claim ────────────────────────────────────────────────
    const first = await claimRecoveryCode(userId, codes[0]);
    check("first claim succeeds", first === true, first);
    const replay = await claimRecoveryCode(userId, codes[0]);
    check("replay of the same code fails (atomic single-use)", replay === false, replay);
    const replayConcurrent = await Promise.all([
      claimRecoveryCode(userId, codes[1]),
      claimRecoveryCode(userId, codes[1]),
    ]);
    check(
      "concurrent claims resolve to exactly one winner",
      replayConcurrent.filter(Boolean).length === 1,
      replayConcurrent
    );

    // ── 3. Unknown / malformed codes fail generically ─────────────────────
    check("unknown code returns false", (await claimRecoveryCode(userId, "ABCDEFGHIJ")) === false);
    check("wrong-length code returns false", (await claimRecoveryCode(userId, "SHORT")) === false);
    check("empty code returns false", (await claimRecoveryCode(userId, "")) === false);

    // ── 4. Active-count accounting ────────────────────────────────────────
    const activeAfter2Used = await countActiveRecoveryCodes(userId);
    check("active count = 6 after two codes used", activeAfter2Used === 6, activeAfter2Used);

    // ── 5. Rotation revokes the previous set ──────────────────────────────
    const secondSet = await generateRecoveryCodes(userId);
    check("second set is a fresh set of 8", secondSet.length === 8, secondSet.length);
    const oldCode = codes[2]; // unused from the first set
    check("old unused code no longer claims after rotation", (await claimRecoveryCode(userId, oldCode)) === false);
    check(
      "active count after rotation = 8 (new set only)",
      (await countActiveRecoveryCodes(userId)) === 8
    );

    // ── 6. Revoke-all ─────────────────────────────────────────────────────
    const revokedCount = await revokeAllRecoveryCodes(userId);
    check("revoke-all invalidates the outstanding set", revokedCount === 8, revokedCount);
    check("new claim fails after revoke-all", (await claimRecoveryCode(userId, secondSet[0])) === false);

    // ── 7. Route-level: verify creates a session, invalid → generic 400 ───
    const fresh = await generateRecoveryCodes(userId);
    const invalidRes = await verifyRoute(fakeReq({ phone, code: "XXXXXXXXXX" }));
    check(
      "invalid code at the route returns generic 400 (no oracle)",
      invalidRes.status === 400 && invalidRes.json && (await invalidRes.json()).error === "INVALID_CODE"
    );

    const okRes = await verifyRoute(fakeReq({ phone, code: fresh[0] }));
    const okBody = okRes.status === 200 ? await okRes.json() : null;
    const setCookie =
      typeof okRes.headers?.getSetCookie === "function"
        ? (okRes.headers.getSetCookie() ?? []).join("; ")
        : "";
    check(
      "valid code creates a session (Set-Cookie + user payload)",
      okRes.status === 200 && !!okBody?.data?.user && okBody.data.user.id === userId && setCookie.includes(SESSION_COOKIE),
      { status: okRes.status, setCookie: setCookie.slice(0, 40) }
    );

    console.log(`\nRecovery codes suite: ${passed} passed, ${failed} failed`);
  } catch (err) {
    console.error("❌ recovery codes suite crashed:", err);
    failed++;
  } finally {
    await db.delete(recoveryCodes).where(eq(recoveryCodes.userId, userId)).catch(() => {});
    await db.delete(users).where(eq(users.id, userId)).catch(() => {});
    console.log(`\nRecovery codes suite: ${passed} passed, ${failed} failed`);
    process.exit(failed > 0 ? 1 : 0);
  }
}

main();
