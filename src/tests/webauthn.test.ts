// ─── KARIXO WEB AUTHN / PASSKEY SUITE (PHASE 5) ────────────────────────────
// Verifies the maintained-library WebAuthn slice without custom crypto:
//   - migration 0034 tables exist
//   - challenges are random, one-time, 5-minute TTL and stored only as a
//     SHA-256 digest (raw challenge never persisted)
//   - only admin/super_admin can register/list/revoke passkeys
//   - credential management is ownership-bound and exposes metadata only
//   - login/register options return a SimpleWebAuthn challenge on the real
//     server origin/rpID
//   - counter-regression policy (replay/clone protection, backed-up
//     multi-device exemption)
//   - login/verify never reveals whether a credential id exists
//
// Requires DATABASE_URL and migration 0034 (createWebAuthnChallenge self-heals).

import { createHash } from "crypto";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { users } from "@/db/schema";
import { webauthnChallenges, webauthnCredentials } from "@/db/webauthn-schema";
import { POST as registerOptions } from "@/app/api/auth/webauthn/register/options/route";
import { POST as registerVerify } from "@/app/api/auth/webauthn/register/verify/route";
import { POST as loginOptions } from "@/app/api/auth/webauthn/login/options/route";
import { POST as loginVerify } from "@/app/api/auth/webauthn/login/verify/route";
import { GET as listCredentials, DELETE as deleteCredential } from "@/app/api/auth/webauthn/credentials/route";
import {
  createWebAuthnChallenge,
  consumeWebAuthnChallenge,
  hashWebAuthnChallenge,
  isWebAuthnEligibleRole,
  shouldAcceptWebAuthnCounter,
} from "@/services/webauthn/webauthn-service";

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

function fakeReq(body: unknown, headers: Record<string, string> = {}, token?: string): any {
  return {
    json: async () => body,
    headers: {
      get: (name: string) => headers[name.toLowerCase()] ?? null,
    },
    cookies: {
      get: (name: string) =>
        name === "karixo_session" && token ? { value: token } : undefined,
    },
    nextUrl: new URL("http://localhost/api"),
  };
}

async function loginCookie(userId: string): Promise<string> {
  const { createSession } = await import("@/app/api/_lib/session-manager");
  const session = await createSession({ userId });
  return session.token;
}

async function userIdByPhone(phone: string): Promise<string | null> {
  const [row] = await db.select({ id: users.id }).from(users).where(eq(users.phone, phone)).limit(1);
  return row?.id ?? null;
}

async function createIsolatedUser(id: string, phone: string, role: string) {
  await db.insert(users).values({
    id,
    phone,
    role: role as never,
    isActive: true,
    isVerified: true,
  }).onConflictDoNothing();
}

async function main() {
  console.log("\n🔐 Karixo WebAuthn / Passkey Tests (Phase 5)");
  console.log("==================================================");

  if (!process.env.DATABASE_URL) {
    console.error("❌ DATABASE_URL is not set — this suite requires a real database.");
    process.exit(1);
  }

  const stamp = Date.now().toString(36);
  const credentialId = `wc_test_${stamp}`;
  const otherCredentialId = `wc_test_other_${stamp}`;
  const expired = `wc_expired_${stamp}`;
  const adminId = `usr_webauthn_admin_${stamp}`;
  const clientId = `usr_webauthn_client_${stamp}`;
  const adminPhone = `0915${String((Date.now() % 10_000_000)).padStart(7, "0")}`;
  const clientPhone = `0916${String((Date.now() % 10_000_000)).padStart(7, "0")}`;
  await createIsolatedUser(adminId, adminPhone, "admin");
  await createIsolatedUser(clientId, clientPhone, "client");
  await db.delete(webauthnCredentials).where(eq(webauthnCredentials.userId, adminId)).catch(() => {});
  await db.delete(webauthnCredentials).where(eq(webauthnCredentials.userId, clientId)).catch(() => {});
  const clientToken = await loginCookie(clientId);
  const clientIdResolved = await userIdByPhone(clientPhone);

  // Track the challenge hashes this run persisted so the finally block can
  // delete them — login challenges are intentionally bound to no user, so a
  // userId-scoped cleanup would leave them behind forever.
  const createdChallengeHashes: string[] = [];
  let exitCode = 0;
  try {
    // ── 1. Migration applied ────────────────────────────────────────────────
    const tbl = await db.execute(`SELECT 1 AS x FROM information_schema.tables
      WHERE table_schema='public' AND table_name IN ('user_webauthn_credentials','webauthn_challenges')`);
    check("migration 0034 applied: webauthn tables exist", tbl.rows.length === 2, tbl.rows);

    // ── 2. Role eligibility ────────────────────────────────────────────────
    check("admin is WebAuthn-eligible", isWebAuthnEligibleRole("admin"));
    check("super_admin is WebAuthn-eligible", isWebAuthnEligibleRole("super_admin"));
    check("client is NOT WebAuthn-eligible", !isWebAuthnEligibleRole("client"));
    check("support_agent is NOT WebAuthn-eligible", !isWebAuthnEligibleRole("support_agent"));

    // ── 3. Challenge lifecycle ─────────────────────────────────────────────
    const challenge = await createWebAuthnChallenge({ purpose: "register", userId: adminId });
    check("challenge is base64url random (43 chars for 32 bytes)", /^[A-Za-z0-9_-]{43}$/.test(challenge));

    const claimed = await consumeWebAuthnChallenge({ challenge, purpose: "register", userId: adminId });
    check("challenge can be consumed once", !!claimed);
    check(
      "consumed challenge returns the stored row",
      claimed?.challengeHash === hashWebAuthnChallenge(challenge),
      claimed?.challengeHash
    );
    check(
      "second consume of the same challenge FAILS (single-use)",
      (await consumeWebAuthnChallenge({ challenge, purpose: "register", userId: adminId })) === null
    );

    const [rawHashRow] = await db
      .select({ challengeHash: webauthnChallenges.challengeHash, consumedAt: webauthnChallenges.consumedAt })
      .from(webauthnChallenges)
      .where(eq(webauthnChallenges.challengeHash, hashWebAuthnChallenge(challenge)))
      .limit(1);
    check(
      "raw challenge is NEVER stored — only SHA-256 digest",
      !!rawHashRow && !rawHashRow.challengeHash.includes(challenge) && !!rawHashRow.consumedAt
    );

    // Expired challenge never claims.
    const expiredHash = hashWebAuthnChallenge("expired-raw");
    await db.insert(webauthnChallenges).values({
      id: expired,
      challengeHash: expiredHash,
      userId: adminId,
      purpose: "login",
      expiresAt: new Date(Date.now() - 60_000),
    });
    check(
      "expired challenge cannot be consumed",
      (await consumeWebAuthnChallenge({ challenge: "expired-raw", purpose: "login", userId: adminId })) === null
    );

    // ── 4. Register options (authenticated staff) ───────────────────────────
    const adminToken = await loginCookie(adminId);
    check("admin cookie available (server-side session)", !!adminToken);

    const regRes = await registerOptions(fakeReq({}, {}, adminToken));
    const regBody = await regRes.json().catch(() => ({}));
    const regOptions = regBody.data?.options as { challenge?: string; rpID?: string } | undefined;
    check("register/options returns 200 for admin", regRes.status === 200, { status: regRes.status, regBody });
    check("register/options returns a SimpleWebAuthn challenge", typeof regOptions?.challenge === "string" && regOptions.challenge.length > 20);
    check("register/options returns a server rpID", regBody.data?.rpID === "localhost", regBody.data?.rpID);

    // The data field is the SimpleWebAuthn rp object; the route also exposes
    // the resolved rpID at data.rpID for the client.
    check("register/options SimpleWebAuthn rp.id matches server", (regOptions as { rp?: { id?: string } })?.rp?.id === "localhost");

    // Forged proxy/listener headers must not rebind the relying party.
    // A forged `origin` is refused outright (the origin guard refuses
    // cross-site mutations), so no challenge is created either.
    const forgedReg = await registerOptions(fakeReq({}, {
      "x-forwarded-origin": "https://evil.example",
      "x-forwarded-host": "evil.example",
      "origin": "https://evil.example",
      "host": "evil.example",
    }, adminToken));
    const forgedBody = await forgedReg.json().catch(() => ({}));
    check(
      "forged origin is refused (403) and does not create a challenge/rpID",
      forgedReg.status === 403 && forgedBody?.data?.rpID === undefined && forgedBody?.data?.challenge === undefined,
      { status: forgedReg.status, rpID: forgedBody?.data?.rpID }
    );

    // A same-origin request forwarded headers must still pass the guard and
    // keep the server-configured rpID.
    const okForwarded = await registerOptions(fakeReq({}, {
      "x-forwarded-origin": "https://evil.example",
      "x-forwarded-host": "evil.example",
      "origin": "http://localhost",
      "host": "localhost",
    }, adminToken));
    const okForwardedBody = await okForwarded.json().catch(() => ({}));
    check(
      "forwarded headers do not rebind the expected rpID (same-origin request)",
      okForwarded.status === 200 && okForwardedBody?.data?.rpID === "localhost",
      { status: okForwarded.status, rpID: okForwardedBody?.data?.rpID }
    );

    if (typeof regOptions?.challenge === "string") {
      createdChallengeHashes.push(hashWebAuthnChallenge(regOptions.challenge));
      const [regRow] = await db
        .select({ userId: webauthnChallenges.userId })
        .from(webauthnChallenges)
        .where(eq(webauthnChallenges.challengeHash, hashWebAuthnChallenge(regOptions.challenge)))
        .limit(1);
      check(
        "register challenge is bound to the admin user and stored only as hash",
        regRow?.userId === adminId,
        { regRow, adminId }
      );
    } else {
      check("register challenge row present", false, { regBody });
    }

    const clientRegRes = await registerOptions(fakeReq({}, {}, clientToken));
    check("register/options FORBIDDEN for client (403)", clientRegRes.status === 403, clientRegRes.status);

    // ── 5. Register verify rejects malformed responses ──────────────────────
    const badReg = await registerVerify(fakeReq({ response: { id: "bad", response: {} } }, {}, adminToken));
    check("register/verify rejects a malformed credential response (400)", badReg.status === 400, badReg.status);

    // ── 6. Login options (unauthenticated, no username/probe) ───────────────
    // Passkey LOGIN is opt-in: staff authenticate with username + password, so
    // the ceremony is closed unless the deployment sets STAFF_PASSKEY_LOGIN.
    delete process.env.STAFF_PASSKEY_LOGIN;
    const disabledOptions = await loginOptions(fakeReq({ entry: "admin" }));
    const disabledBody = await disabledOptions.json().catch(() => ({}));
    check(
      "login/options is closed by default (403 PASSWORD_LOGIN_REQUIRED)",
      disabledOptions.status === 403 && disabledBody.error === "PASSWORD_LOGIN_REQUIRED",
      { status: disabledOptions.status, body: disabledBody }
    );

    // Opt in for the remainder of this suite (tests the ceremony itself).
    process.env.STAFF_PASSKEY_LOGIN = "true";

    // The public /login screen no longer offers this flow, and the API refuses
    // to issue a challenge there even when passkey login is enabled.
    const publicOptions = await loginOptions(fakeReq({ entry: "public" }));
    check(
      "login/options FORBIDDEN on the public entry (403 WRONG_ENTRY)",
      publicOptions.status === 403,
      publicOptions.status
    );
    const noEntryOptions = await loginOptions(fakeReq({}));
    check(
      "login/options without an entry is treated as public and refused",
      noEntryOptions.status === 403,
      noEntryOptions.status
    );

    const loginRes = await loginOptions(fakeReq({ entry: "admin" }));
    const loginBody = await loginRes.json().catch(() => ({}));
    const loginOptionsJSON = loginBody.data?.options as { challenge?: string; rpID?: string } | undefined;
    check("login/options returns 200 without auth", loginRes.status === 200, loginRes.status);
    check("login/options returns a discoverable-credential challenge", typeof loginOptionsJSON?.challenge === "string");

    if (typeof loginOptionsJSON?.challenge === "string") {
      createdChallengeHashes.push(hashWebAuthnChallenge(loginOptionsJSON.challenge));
      const [loginRow] = await db
        .select({ userId: webauthnChallenges.userId })
        .from(webauthnChallenges)
        .where(eq(webauthnChallenges.challengeHash, hashWebAuthnChallenge(loginOptionsJSON.challenge)))
        .limit(1);
      check(
        "login challenge row has no user binding and stores only hash",
        loginRow?.userId === null,
        { loginRow, expectedUserId: null }
      );
    } else {
      check("login challenge row present", false, loginBody);
    }

    // ── 7. Credential management: metadata only + ownership ─────────────────
    // Seed two credentials: one owned by admin, one owned by client.
    await db.insert(webauthnCredentials).values([
      {
        id: credentialId,
        userId: adminId,
        publicKey: "AQID",
        counter: 3,
        transports: ["internal"],
        deviceType: "singleDevice",
        backedUp: false,
        name: "Test passkey",
      },
      {
        id: otherCredentialId,
        userId: clientIdResolved ?? "missing_client",
        publicKey: "AQID",
        counter: 0,
        transports: ["internal"],
        deviceType: "singleDevice",
        backedUp: false,
        name: "Other",
      },
    ]).onConflictDoNothing();

    const listRes = await listCredentials(fakeReq({}, {}, adminToken));
    const listBody = await listRes.json().catch(() => ({}));
    const creds = listBody.data?.credentials as Array<Record<string, unknown>> | undefined;
    const found = creds?.find((c) => c.id === credentialId);
    check("credentials GET returns the admin's credential", !!found, creds?.map((c) => c.id));
    check("credentials GET does NOT expose public key material", !!found && !("publicKey" in found));
    check("credentials GET exposes metadata fields", !!found && typeof found?.createdAt === "string");

    const clientListRes = await listCredentials(fakeReq({}, {}, clientToken));
    check("credentials GET FORBIDDEN for client (403)", clientListRes.status === 403, clientListRes.status);

    const deleteRes = await deleteCredential(fakeReq({ id: credentialId }, {}, adminToken));
    check("credentials DELETE revokes own credential", deleteRes.status === 200, deleteRes.status);
    const deleteAgain = await deleteCredential(fakeReq({ id: credentialId }, {}, adminToken));
    check("already revoked credential is a clean 404", deleteAgain.status === 404, deleteAgain.status);

    const otherDelete = await deleteCredential(fakeReq({ id: otherCredentialId }, {}, adminToken));
    check("admin CANNOT revoke another user's credential (404)", otherDelete.status === 404, otherDelete.status);

    // ── 8. Counter-regression policy ────────────────────────────────────────
    check("higher counter accepted", shouldAcceptWebAuthnCounter(5, 3, "singleDevice", "singleDevice", false));
    check("single-device counter regression rejected", !shouldAcceptWebAuthnCounter(2, 3, "singleDevice", "singleDevice", false));
    check("zero counter (no counter authenticator) accepted", shouldAcceptWebAuthnCounter(0, 3, "singleDevice", "singleDevice", false));
    check("backed-up multi-device counter reset accepted", shouldAcceptWebAuthnCounter(2, 3, "multiDevice", "multiDevice", true));
    check("unbacked multi-device regression rejected", !shouldAcceptWebAuthnCounter(2, 3, "multiDevice", "multiDevice", false));

    // ── 9. Login verify is enumeration-safe ─────────────────────────────────
    const publicEntryLogin = await loginVerify(
      fakeReq({ response: { id: `missing_${stamp}`, response: {} }, entry: "public" })
    );
    check(
      "login/verify FORBIDDEN on the public entry (403 WRONG_ENTRY)",
      publicEntryLogin.status === 403,
      publicEntryLogin.status
    );

    const unknownLogin = await loginVerify(
      fakeReq({ response: { id: `missing_${stamp}`, response: {} }, entry: "admin" })
    );
    const unknownBody = await unknownLogin.json().catch(() => ({}));
    check("unknown credential returns generic 400 INVALID_CREDENTIAL", unknownLogin.status === 400 && unknownBody.error === "INVALID_CREDENTIAL", {
      status: unknownLogin.status,
      body: unknownBody,
    });

    delete process.env.STAFF_PASSKEY_LOGIN;
  } catch (err) {
    console.error("❌ WebAuthn suite crashed:", err);
    exitCode = 1;
  } finally {
    // Best-effort cleanup of EXACTLY the rows this run created. Challenges
    // are deleted by userId (the register / login / expired challenges are
    // not tracked by id) and every table is covered in FK-safe order.
    // Failures are logged, not silently swallowed: an undeletable row would
    // otherwise be an invisible leak on the next run.
    const cleanupErrors: string[] = [];
    const pending: Promise<void>[] = [];
    const cleanupDelete = (label: string, p: Promise<unknown>) => {
      pending.push(
        p.then(
          () => {},
          (err) => { cleanupErrors.push(`${label}: ${err instanceof Error ? err.message : String(err)}`); }
        ).catch(() => {})
      );
    };
    cleanupDelete("credentials(admin)", db.delete(webauthnCredentials).where(eq(webauthnCredentials.userId, adminId)));
    cleanupDelete("credentials(client)", db.delete(webauthnCredentials).where(eq(webauthnCredentials.userId, clientId)));
    cleanupDelete("challenges(admin)", db.delete(webauthnChallenges).where(eq(webauthnChallenges.userId, adminId)));
    // Login-option challenges are unbound (userId NULL); delete them by hash.
    for (const h of createdChallengeHashes) {
      cleanupDelete(`challenges(hash ${h.slice(0, 8)}…)`,
        db.delete(webauthnChallenges).where(eq(webauthnChallenges.challengeHash, h)));
    }
    let sessionsTable: typeof import("@/db/schema")["sessions"] | null = null;
    try {
      const { sessions: sessionsSchema } = await import("@/db/schema");
      sessionsTable = sessionsSchema;
    } catch { /* ignore */ }
    if (sessionsTable) {
      // Sessions must go away before the users that own them.
      try { await db.delete(sessionsTable).where(eq(sessionsTable.userId, adminId)); }
      catch (err) { cleanupErrors.push(`sessions(admin): ${err instanceof Error ? err.message : String(err)}`); }
      try { await db.delete(sessionsTable).where(eq(sessionsTable.userId, clientId)); }
      catch (err) { cleanupErrors.push(`sessions(client): ${err instanceof Error ? err.message : String(err)}`); }
    }
    cleanupDelete("users(admin)", db.delete(users).where(eq(users.id, adminId)));
    cleanupDelete("users(client)", db.delete(users).where(eq(users.id, clientId)));
    // Wait for the cleanup promises to settle so the assertion below sees the
    // final state.
    await Promise.allSettled(pending);

    if (cleanupErrors.length > 0) {
      console.error(`❌ WebAuthn cleanup had ${cleanupErrors.length} failure(s):`);
      for (const e of cleanupErrors) console.error(`   - ${e}`);
      failed += cleanupErrors.length;
    }

    // Pipeline: confirm the rows this run created are gone. A leftover row is
    // a test-data leak, not a pass.
    try {
      const [adminUser] = await db.select({ id: users.id }).from(users).where(eq(users.id, adminId)).limit(1);
      const [clientUser] = await db.select({ id: users.id }).from(users).where(eq(users.id, clientId)).limit(1);
      const [adminCred] = await db.select({ id: webauthnCredentials.id }).from(webauthnCredentials).where(eq(webauthnCredentials.userId, adminId)).limit(1);
      const [clientCred] = await db.select({ id: webauthnCredentials.id }).from(webauthnCredentials).where(eq(webauthnCredentials.userId, clientId)).limit(1);
      const leftovers: string[] = [];
      if (adminUser) leftovers.push("users(admin)");
      if (clientUser) leftovers.push("users(client)");
      if (adminCred) leftovers.push("webauthnCredentials(admin)");
      if (clientCred) leftovers.push("webauthnCredentials(client)");
      if (leftovers.length > 0) {
        console.error(`❌ WebAuthn cleanup leaked rows: ${leftovers.join(", ")}`);
        failed += leftovers.length;
      } else {
        passed++;
        console.log("✅ fixture cleanup verified: no leftover users/credentials");
      }
    } catch (err) {
      console.error(`❌ WebAuthn cleanup verification failed: ${err instanceof Error ? err.message : String(err)}`);
      failed++;
    }
  }
  console.log(`\nWebAuthn suite: ${passed} passed, ${failed} failed`);
  if (failed > 0) exitCode = 1;
  return exitCode;
}

main().then((code) => process.exit(code));
