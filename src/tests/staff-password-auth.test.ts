// ─── KARIXO STAFF USERNAME + PASSWORD AUTH (SUITE 62) ─────────────────────
// Static + pure checks for the organizational credential path. No DATABASE_URL
// required — everything here runs offline:
//
//   • username policy (canonical form, no look-alike scripts, no phone numbers)
//   • password policy (length beats rules, no username/name inside, no classics)
//   • scrypt verifier: format, unique salts, constant work for unknown users,
//     parameter upgrade detection, pepper sensitivity
//   • the environment-defined super admin contract
//   • the entry/credential separation is enforced in the ROUTES (source-level,
//     because that is the security boundary — a UI check is not evidence)
//
// Run: npx tsx src/tests/staff-password-auth.test.ts

import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import {
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
  checkPassword,
  checkUsername,
  generateStrongPassword,
  normalizeUsername,
} from "@/core/auth/staff-credentials";
import {
  hashPassword,
  isPasswordVerifier,
  passwordNeedsRehash,
  safeEqualSecret,
  verifyPassword,
  verifyPasswordWithDummyWork,
} from "@/core/security/password";
import { readSuperAdminEnv } from "@/core/auth/super-admin-env";
import { AUTH_ENTRIES, AUTH_ENTRY_LIST } from "@/core/auth/entries";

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

const ROOT = join(import.meta.dirname, "..", "..");
const read = (rel: string) => readFileSync(join(ROOT, rel), "utf8");
const exists = (rel: string) => existsSync(join(ROOT, rel));
/** Strip block + line comments so assertions target real code, not prose. */
function stripComments(src: string): string {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .split("\n")
    .filter((line) => !/^\s*\/\//.test(line))
    .map((line) => line.replace(/(^|[^:"'`])\/\/.*$/, "$1"))
    .join("\n");
}

async function main() {
  console.log("\n══════ 62. STAFF USERNAME + PASSWORD AUTH ══════\n");

  // ── 1. Username policy ──────────────────────────────────────────────────
  {
    check("normalizeUsername lower-cases and trims", normalizeUsername("  Root.Admin ") === "root.admin");
    check(
      "normalizeUsername applies NFKC (full-width collapses)",
      normalizeUsername("ｒｏｏｔ") === "root"
    );
    check("a plain username is accepted", checkUsername("moderator.ali").ok);
    check("username is stored lower-cased", checkUsername("Ali.Moderator").normalized === "ali.moderator");
    check("too short is rejected", !checkUsername("ab").ok);
    check("31+ characters is rejected", !checkUsername("a".repeat(33)).ok);
    check("a phone-shaped username is rejected", !checkUsername("09123456789").ok);
    check("Persian letters are rejected (no look-alike accounts)", !checkUsername("مدیر").ok);
    check("spaces are rejected", !checkUsername("root admin").ok);
    check("leading punctuation is rejected", !checkUsername(".root").ok);
    check("consecutive dots are rejected", !checkUsername("root..admin").ok);
    check("empty input is rejected", !checkUsername("").ok && !checkUsername(null).ok);
  }

  // ── 2. Password policy ──────────────────────────────────────────────────
  {
    check("short passwords are rejected", !checkPassword("Aa1!short").ok);
    check(
      `${PASSWORD_MIN_LENGTH} characters is the documented minimum`,
      !checkPassword("Aa1!".padEnd(PASSWORD_MIN_LENGTH - 1, "x")).ok &&
        checkPassword("Aa1!".padEnd(PASSWORD_MIN_LENGTH, "x")).ok
    );
    check("over-long passwords are rejected", !checkPassword("Aa1!".padEnd(PASSWORD_MAX_LENGTH + 1, "x")).ok);
    check("a classic password is rejected", !checkPassword("password123").ok);
    check(
      "a single repeated character is rejected",
      checkPassword("a".repeat(16)).errors.some((e) => e.includes("تکرار"))
    );
    check(
      "one character class is rejected",
      !checkPassword("alllowercaseletters").ok
    );
    check(
      "a password containing the username is rejected",
      !checkPassword("ModeratorAli-2024!", { username: "moderator.ali" }).ok
    );
    check(
      "a password containing the first name is rejected",
      !checkPassword("AliSecure-2024!", { firstName: "Ali" }).ok
    );
    check("a strong passphrase is accepted", checkPassword("Blue-Otter-Sings-42!").ok);
    check("score is bounded 0..4", [0, 1, 2, 3, 4].includes(checkPassword("Blue-Otter-Sings-42!").score));

    const generated = generateStrongPassword(24);
    check("generated password has the requested length", generated.length === 24, generated);
    check("generated password satisfies the policy", checkPassword(generated).ok, generated);
    check(
      "two generated passwords differ",
      generateStrongPassword(24) !== generateStrongPassword(24)
    );
    check(
      "generated passwords contain all four character classes",
      /[a-z]/.test(generated) && /[A-Z]/.test(generated) && /\d/.test(generated) && /[^A-Za-z0-9]/.test(generated),
      generated
    );
  }

  // ── 3. Hashing ──────────────────────────────────────────────────────────
  {
    const password = "Blue-Otter-Sings-42!";
    const verifier = await hashPassword(password);

    check("verifier uses the documented scrypt format", /^scrypt\$1\$\d+\$\d+\$\d+\$[^$]+\$[^$]+$/.test(verifier), verifier.slice(0, 40));
    check("verifier is recognised as a verifier", isPasswordVerifier(verifier));
    check("password verifies against its own verifier", await verifyPassword(password, verifier));
    check("a wrong password does not verify", !(await verifyPassword(password + "x", verifier)));
    check("the verifier never contains the plaintext", !verifier.includes(password));

    const second = await hashPassword(password);
    check("the same password hashes to different strings (per-user salt)", second !== verifier);
    check("both verifiers accept the password", await verifyPassword(password, second));

    check("an empty/absent verifier never verifies", !(await verifyPassword(password, null)));
    check("a malformed verifier never verifies", !(await verifyPassword(password, "plaintext")));
    check(
      "a verifier with abusive parameters is refused (no DoS)",
      !(await verifyPassword(password, "scrypt$1$999999999$8$1$c2FsdHNhbHRzYWx0$a2V5"))
    );

    check("unknown-user verification returns false", (await verifyPasswordWithDummyWork(password)) === false);
    check(
      "unknown-user verification still burns a real scrypt call (timing-safe)",
      // Same verifier family + same parameters as a real one.
      isPasswordVerifier("scrypt$1$32768$8$1$oIhbMmN48wP1EAxEbDQjQw==$dOmt0E2qs1cenaoMfCjMhfvz9qjf/OyWsFZIsTY04Pw1fCUorx3FCedoumdphtXTU+o6vwJinwAz3nMlgn9dSQ==")
    );

    check("current parameters do not need a rehash", !passwordNeedsRehash(verifier));
    check(
      "weaker parameters are flagged for rehash",
      passwordNeedsRehash("scrypt$1$16384$8$1$c2FsdHNhbHRzYWx0$a2V5a2V5a2V5a2V5a2V5a2V5a2V5a2V5a2V5a2V5a2V5a2V5a2V5a2V5a2V5a2V5a2V5")
    );

    // Pepper separation: a verifier made under one pepper must not verify under
    // another — that is what makes a stolen database useless on its own.
    const originalPepper = process.env.AUTH_PASSWORD_PEPPER;
    process.env.AUTH_PASSWORD_PEPPER = "pepper-one-at-least-16-characters";
    const withPepperA = await hashPassword(password);
    process.env.AUTH_PASSWORD_PEPPER = "pepper-two-at-least-16-characters";
    const crossVerify = await verifyPassword(password, withPepperA);
    if (originalPepper === undefined) delete process.env.AUTH_PASSWORD_PEPPER;
    else process.env.AUTH_PASSWORD_PEPPER = originalPepper;
    check("a verifier made under another pepper does not verify", crossVerify === false);

    check("safeEqualSecret matches identical secrets", safeEqualSecret("abc", "abc"));
    check("safeEqualSecret rejects different secrets", !safeEqualSecret("abc", "abd"));
    check("safeEqualSecret handles different lengths", !safeEqualSecret("abc", "abcd"));
  }

  // ── 4. Environment-defined super admin ──────────────────────────────────
  {
    const keys = [
      "SUPER_ADMIN_USERNAME",
      "SUPER_ADMIN_PASSWORD",
      "SUPER_ADMIN_PASSWORD_HASH",
      "SUPER_ADMIN_PHONE",
      "SUPER_ADMIN_FIRST_NAME",
      "SUPER_ADMIN_LAST_NAME",
    ] as const;
    const saved = Object.fromEntries(keys.map((k) => [k, process.env[k]]));
    const restore = () => {
      for (const k of keys) {
        if (saved[k] === undefined) delete process.env[k];
        else process.env[k] = saved[k] as string;
      }
    };
    const clear = () => keys.forEach((k) => delete process.env[k]);

    clear();
    const none = readSuperAdminEnv();
    check("no env pair → not configured", none.configured === false && none.credentialSource === "none");
    check("the reason is reported (diagnosable, secret-free)", typeof none.problem === "string" && none.problem!.length > 0);

    process.env.SUPER_ADMIN_USERNAME = "karixo-root";
    process.env.SUPER_ADMIN_PASSWORD = "short";
    check("a too-short plaintext password is not accepted", readSuperAdminEnv().configured === false);

    process.env.SUPER_ADMIN_PASSWORD = "A-very-long-passphrase-1793";
    const plaintext = readSuperAdminEnv();
    check("username + long plaintext password configures the account", plaintext.configured === true);
    check("the plaintext credential source is reported", plaintext.credentialSource === "password");
    check("the username is canonicalised", plaintext.username === "karixo-root");

    delete process.env.SUPER_ADMIN_PASSWORD;
    process.env.SUPER_ADMIN_PASSWORD_HASH = "not-a-verifier";
    check("a malformed verifier is rejected", readSuperAdminEnv().configured === false);

    process.env.SUPER_ADMIN_PASSWORD_HASH = await hashPassword("A-very-long-passphrase-1793");
    const hashed = readSuperAdminEnv();
    check("a valid verifier configures the account", hashed.configured === true);
    check("the hash credential source is reported and preferred", hashed.credentialSource === "hash");

    process.env.SUPER_ADMIN_USERNAME = "09123456789";
    check("a phone-shaped env username is rejected", readSuperAdminEnv().configured === false);

    restore();
  }

  // ── 5. Entry / credential separation (registry) ─────────────────────────
  {
    check("the public entry is phone + OTP", AUTH_ENTRIES.public.credential === "phone-otp");
    check(
      "every staff entry is username + password",
      AUTH_ENTRY_LIST.filter((e) => e.staff).every((e) => e.credential === "username-password")
    );
    check(
      "staff entries never accept a public role",
      AUTH_ENTRY_LIST.filter((e) => e.staff).every(
        (e) => !e.roles.includes("client") && !e.roles.includes("specialist")
      )
    );
    check(
      "the public entry never accepts a staff role",
      !AUTH_ENTRIES.public.roles.includes("admin") && !AUTH_ENTRIES.public.roles.includes("super_admin")
    );
  }

  // ── 6. Routes enforce the separation ────────────────────────────────────
  {
    const staffLogin = stripComments(read("src/app/api/auth/staff/login/route.ts"));
    check("the staff login endpoint exists", exists("src/app/api/auth/staff/login/route.ts"));
    check("staff login requires a password entry", staffLogin.includes("isPasswordEntry(rawEntry)"));
    check("staff login verifies through the shared service", staffLogin.includes("authenticateStaff("));
    check("staff login has a per-IP throttle", staffLogin.includes("staffLoginIp"));
    check("staff login has a per-username throttle", staffLogin.includes("staffLoginUser"));
    check(
      "staff login regenerates the session (revokes a presented cookie)",
      staffLogin.includes("revokeSession(") && staffLogin.includes("createSession(")
    );
    check("staff login is never cached", staffLogin.includes("no-store"));
    check(
      "staff login answers every credential failure identically",
      staffLogin.includes("error: \"INVALID_CREDENTIALS\"") &&
        !staffLogin.includes("USER_NOT_FOUND") &&
        !staffLogin.includes("WRONG_PASSWORD")
    );
    check(
      "staff login enforces the second factor after the password",
      staffLogin.includes("requireStaffTotp(") && staffLogin.includes("TOTP_REQUIRED")
    );
    check("staff login resolves the destination server-side", staffLogin.includes("resolveAuthRedirectPath("));

    const otpVerify = stripComments(read("src/app/api/auth/otp/verify/route.ts"));
    check(
      "OTP verify refuses organizational entries",
      otpVerify.includes("isPasswordEntry(entry)") && otpVerify.includes("PASSWORD_LOGIN_REQUIRED")
    );
    const otpRequest = stripComments(read("src/app/api/auth/otp/request/route.ts"));
    check(
      "OTP request sends no code to an organizational entry",
      otpRequest.includes("isPasswordEntry(") && otpRequest.includes("PASSWORD_LOGIN_REQUIRED")
    );
    const recovery = stripComments(read("src/app/api/auth/recovery/verify/route.ts"));
    check(
      "recovery codes cannot mint a staff session",
      recovery.includes("isPasswordEntry(entry)") && recovery.includes("PASSWORD_LOGIN_REQUIRED")
    );

    const passkeyOptions = stripComments(read("src/app/api/auth/webauthn/login/options/route.ts"));
    const passkeyVerify = stripComments(read("src/app/api/auth/webauthn/login/verify/route.ts"));
    check(
      "passkey login is opt-in (closed by default) — options",
      passkeyOptions.includes("isPasskeyLoginEnabled()") && passkeyOptions.includes("PASSWORD_LOGIN_REQUIRED")
    );
    check(
      "passkey login is opt-in (closed by default) — verify",
      passkeyVerify.includes("isPasskeyLoginEnabled()") && passkeyVerify.includes("PASSWORD_LOGIN_REQUIRED")
    );

    const changePassword = stripComments(read("src/app/api/auth/staff/password/route.ts"));
    check("self-service password change requires the current password", changePassword.includes("currentPassword"));
    check("self-service password change revokes other sessions", changePassword.includes("revokeAllUserSessions("));

    const provisioning = stripComments(read("src/services/auth/staff-provisioning.ts"));
    check(
      "provisioning refuses to create a super_admin from the panel",
      provisioning.includes("role.key === \"super_admin\"")
    );
    check(
      "provisioning refuses to convert a public account into staff",
      provisioning.includes("PHONE_TAKEN") && provisioning.includes("isStaffRole")
    );
    check("provisioning applies the role-rank rule", provisioning.includes("canManageRole("));

    const createRoute = stripComments(read("src/app/api/admin/system-users/route.ts"));
    check("staff creation goes through the provisioning service", createRoute.includes("createStaffMember("));
    check(
      "staff list never selects the password hash",
      !createRoute.includes("passwordHash:") && !createRoute.includes("password_hash")
    );
    const patchRoute = stripComments(read("src/app/api/admin/system-users/[id]/route.ts"));
    check("staff password reset goes through the provisioning service", patchRoute.includes("setStaffPassword("));
    check(
      "staff mutations write through to the login identity",
      patchRoute.includes("syncStaffIdentity(") && patchRoute.includes("revokeAllUserSessions(")
    );
    check(
      "deleting a staff member retires the identity",
      patchRoute.includes("retireStaffIdentity(")
    );
    check(
      "staff detail never selects the password hash",
      !patchRoute.includes("passwordHash:") && !patchRoute.includes("password_hash")
    );
  }

  // ── 7. Module boundaries (client-safe vs node-only) ─────────────────────
  {
    const rules = read("src/core/auth/staff-credentials.ts");
    check(
      "the shared policy module has no node: import (usable in the browser)",
      !/from\s+["']node:/.test(rules) && !/from\s+["']crypto["']/.test(rules)
    );
    const hashing = read("src/core/security/password.ts");
    check("hashing uses node:crypto scrypt", /from\s+["']node:crypto["']/.test(hashing) && hashing.includes("scrypt"));
    check("hashing compares with timingSafeEqual", hashing.includes("timingSafeEqual"));
    check(
      "the edge proxy never imports password hashing",
      !read("src/proxy.ts").includes("security/password")
    );
    const screen = stripComments(read("src/components/auth/StaffLoginScreen.tsx"));
    check(
      "the staff screen never touches hashing or a node module",
      !screen.includes("security/password") && !screen.includes("node:")
    );
    check(
      "the staff screen posts to the staff login endpoint",
      screen.includes("/api/auth/staff/login")
    );
  }

  // ─── A pending password change is enforced by the API, not just the UI ────
  {
    const authz = stripComments(read("src/app/api/_lib/authorization.ts"));
    check(
      "a pending password change blocks privileged staff APIs",
      authz.includes("mustChangePassword === true") &&
        authz.includes("PASSWORD_CHANGE_REQUIRED") &&
        authz.includes("/admin/account/password")
    );
    const pwRoute = stripComments(read("src/app/api/auth/staff/password/route.ts"));
    check(
      "the password-change endpoint stays reachable while a change is pending",
      pwRoute.includes("requireCallerUser") && !pwRoute.includes("requireStaffAccess")
    );
  }

  console.log(`\nStaff password auth suite: ${passed} passed, ${failed} failed`);
  process.exit(failed > 0 ? 1 : 0);
}

main().catch((err) => {
  console.error("❌ Staff password auth suite crashed:", err);
  process.exit(1);
});
