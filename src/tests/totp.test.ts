// ─── KARIXO STAFF TOTP SUITE (P10) ─────────────────────────────────────────
// Tests for the RFC 6238 second factor:
//   - RFC 6238 published test vectors (HMAC-SHA1 / base32) verify otplib is
//     configured correctly (authenticator: SHA1, 6 digits, 30 s step)
//   - secret encryption at rest: stored payload is ciphertext, decrypts back
//   - enrollment: pending until first verify, then active
//   - login gate: enrolled staff fail-closed WITHOUT the TOTP code, succeed
//     WITH it; non-staff never blocked; STAFF_TOTP_REQUIRED blocks
//     un-enrolled staff
//   - wrong code never activates a pending enrollment
//
// Requires DATABASE_URL and migration 0027 applied.

import { db } from "@/db";
import { eq, sql } from "drizzle-orm";
import { users } from "@/db/schema";
import { totpSecrets } from "@/db/otp-schema";
import {
  enrollTotp,
  verifyTotpCode,
  isTotpEnrolled,
  requireStaffTotp,
  verifyTotpWithSecret,
  decryptTotpSecretForTest,
  isStaffRole,
  isStaffTotpRequired,
} from "@/services/otp/totp";
import { generate, generateSecret } from "otplib";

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
  return `0936${String(h).padStart(7, "0")}`;
}

/** RFC 6238 Appendix B: SHA1 test secret "12345678901234567890" (base32 GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ). */
const RFC_SECRET = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ";

async function main() {
  console.log("\n🔐 Karixo Staff TOTP Tests (P10)");
  console.log("==================================================");

  if (!process.env.DATABASE_URL) {
    console.error("❌ DATABASE_URL is not set — this suite requires a real database.");
    process.exit(1);
  }

  const stamp = Date.now().toString(36);
  const adminId = `usr_p10_totp_admin_${stamp}`;
  const clientId = `usr_p10_totp_client_${stamp}`;

  try {
    // ── 0. Migration applied ──────────────────────────────────────────────
    const tbl = await db.execute(sql`SELECT 1 AS x FROM information_schema.tables
      WHERE table_schema='public' AND table_name='totp_secrets'`);
    check("migration 0027 applied: totp_secrets table exists", tbl.rows.length === 1);

    // ── 1. RFC 6238 vectors (SHA1, 6 digits, 30 s) ────────────────────────
    const vectors: Array<[number, string]> = [
      [59, "94287082"],
      [1111111109, "07081804"],
      [1111111111, "14050471"],
      [1234567890, "89005924"],
      [2000000000, "69279037"],
      [20000000000, "65353130"],
    ];
    for (const [t, expected] of vectors) {
      const generated = await generate({ secret: RFC_SECRET, epoch: t, digits: 8 });
      check(`RFC 6238 vector t=${t} → ${expected}`, generated === expected, generated);
    }
    const liveToken = await generate({ secret: RFC_SECRET });
    check("verifyTotpWithSecret accepts the RFC secret + a valid token", await verifyTotpWithSecret(RFC_SECRET, liveToken));

    // ── 2. Encryption at rest ─────────────────────────────────────────────
    await db.insert(users).values([
      { id: adminId, phone: phoneFromId(adminId), role: "admin", isActive: true, isVerified: true },
      { id: clientId, phone: phoneFromId(clientId), role: "client", isActive: true, isVerified: true },
    ]).onConflictDoNothing();

    const { secret } = await enrollTotp(adminId, "تست");
    const [row] = await db
      .select({ secretEncrypted: totpSecrets.secretEncrypted })
      .from(totpSecrets)
      .where(eq(totpSecrets.userId, adminId))
      .limit(1);
    check("stored payload is ciphertext, never the plaintext secret", !!row && !row.secretEncrypted.includes(secret), {
      stored: row?.secretEncrypted.slice(0, 20),
    });
    check("decrypt round-trips to the original secret", decryptTotpSecretForTest(row!.secretEncrypted) === secret);

    // ── 3. Pending → verify activates ─────────────────────────────────────
    check("enrollment is pending until first verify", (await isTotpEnrolled(adminId)) === false);

    const token = await generate({ secret });
    check("valid token verifies and activates enrollment", (await verifyTotpCode(adminId, token)) === true);
    check("isTotpEnrolled now true", (await isTotpEnrolled(adminId)) === true);

    // ── 4. Fail-closed login gate ─────────────────────────────────────────
    const gateNoTotp = await requireStaffTotp({ id: adminId, role: "admin" });
    check(
      "enrolled staff WITHOUT the TOTP code is denied (no OTP-only fallback)",
      gateNoTotp.allowed === false && gateNoTotp.reason === "totp_invalid",
      gateNoTotp
    );
    const gateWrong = await requireStaffTotp({ id: adminId, role: "admin" }, "000000");
    check("enrolled staff with a WRONG code is denied", gateWrong.allowed === false, gateWrong);

    const replayGate = await requireStaffTotp({ id: adminId, role: "admin" }, token);
    check("a previously consumed TOTP step cannot be replayed", replayGate.allowed === false, replayGate);
    const nextStep = Math.floor(Date.now() / 30_000) * 30 + 30;
    const goodToken = await generate({ secret, epoch: nextStep });
    const gateWith = await requireStaffTotp({ id: adminId, role: "admin" }, goodToken);
    check("enrolled staff WITH a fresh valid code is allowed", gateWith.allowed === true, gateWith);

    // ── 5. Non-staff never blocked; staff role detection ──────────────────
    check("client (non-staff) passes the gate unconditionally", (await requireStaffTotp({ id: clientId, role: "client" })).allowed === true);
    check("client cannot enroll (isStaffRole false)", isStaffRole("client") === false);
    check("all five staff roles are recognized", ["moderator","support_agent","financial_manager","admin","super_admin"].every(isStaffRole));

    // ── 6. Wrong code never activates a pending enrollment ────────────────
    const client2 = `usr_p10_totp_c2_${stamp}`;
    await db.insert(users).values({ id: client2, phone: phoneFromId(client2), role: "financial_manager", isActive: true, isVerified: true }).onConflictDoNothing();
    await enrollTotp(client2, "تست۲");
    check("pending enrollment stays pending after a wrong code", (await verifyTotpCode(client2, "123456")) === false);
    check("isTotpEnrolled still false", (await isTotpEnrolled(client2)) === false);

    // ── 7. STAFF_TOTP_REQUIRED blocks un-enrolled staff (flag test) ───────
    const unEnrolledStaff = `usr_p10_totp_unenrolled_${stamp}`;
    await db.insert(users).values({ id: unEnrolledStaff, phone: phoneFromId(unEnrolledStaff), role: "support_agent", isActive: true, isVerified: true }).onConflictDoNothing();

    const prev = process.env.STAFF_TOTP_REQUIRED;
    process.env.STAFF_TOTP_REQUIRED = "true";
    try {
      const gateFlagOn = await requireStaffTotp({ id: unEnrolledStaff, role: "support_agent" });
      check(
        "STAFF_TOTP_REQUIRED=true denies un-enrolled staff (reason totp_enrollment_required)",
        gateFlagOn.allowed === false && gateFlagOn.reason === "totp_enrollment_required",
        gateFlagOn
      );
    } finally {
      if (prev === undefined) delete process.env.STAFF_TOTP_REQUIRED;
      else process.env.STAFF_TOTP_REQUIRED = prev;
    }
    const gateFlagOff = await requireStaffTotp({ id: unEnrolledStaff, role: "support_agent" });
    check("STAFF_TOTP_REQUIRED=false (default) allows un-enrolled staff", gateFlagOff.allowed === true, gateFlagOff);
    check("isStaffTotpRequired() reflects the env", isStaffTotpRequired() === false);

    console.log(`\nTOTP suite: ${passed} passed, ${failed} failed`);
  } catch (err) {
    console.error("❌ TOTP suite crashed:", err);
    failed++;
  } finally {
    await db.delete(totpSecrets).where(eq(totpSecrets.userId, adminId)).catch(() => {});
    await db.delete(totpSecrets).where(eq(totpSecrets.userId, `usr_p10_totp_c2_${stamp}`)).catch(() => {});
    await db.delete(users).where(eq(users.id, adminId)).catch(() => {});
    await db.delete(users).where(eq(users.id, clientId)).catch(() => {});
    await db.delete(users).where(eq(users.id, `usr_p10_totp_c2_${stamp}`)).catch(() => {});
    await db.delete(users).where(eq(users.id, `usr_p10_totp_unenrolled_${stamp}`)).catch(() => {});
    console.log(`\nTOTP suite: ${passed} passed, ${failed} failed`);
    process.exit(failed > 0 ? 1 : 0);
  }
}

main();
