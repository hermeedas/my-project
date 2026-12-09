// ─── KARIXO SESSION MANAGEMENT SUITE (P10) ─────────────────────────────────
// Integration tests for device/session management:
//   - GET /api/auth/sessions lists all of the user's devices with isCurrent
//     correctly tagged on the caller's own device
//   - revoking ANOTHER session invalidates it server-side immediately
//     (validateSession stops resolving it)
//   - the CURRENT session can never be revoked via the revoke endpoint
//     (logout is the only path — re-auth required)
//   - ownership: a user cannot revoke someone else's session
//
// Requires DATABASE_URL.

import { db } from "@/db";
import { eq } from "drizzle-orm";
import { users, sessions } from "@/db/schema";
import { createSession, validateSession, SESSION_COOKIE } from "@/app/api/_lib/session-manager";
import { GET as listSessions } from "@/app/api/auth/sessions/route";
import { POST as revokeSession } from "@/app/api/auth/sessions/[id]/revoke/route";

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
  return `0937${String(h).padStart(7, "0")}`;
}

function fakeReq(token: string | null, body: unknown = {}): any {
  return {
    json: async () => body,
    headers: { get: () => null },
    cookies: {
      get: (name: string) =>
        name === SESSION_COOKIE && token ? { value: token } : undefined,
    },
    nextUrl: { searchParams: new URLSearchParams() },
  } as any;
}

async function main() {
  console.log("\n💻 Karixo Session Management Tests (P10)");
  console.log("==================================================");

  if (!process.env.DATABASE_URL) {
    console.error("❌ DATABASE_URL is not set — this suite requires a real database.");
    process.exit(1);
  }

  const stamp = Date.now().toString(36);
  const ownerId = `usr_p10_sess_${stamp}`;
  const otherId = `usr_p10_sess_other_${stamp}`;

  try {
    await db.insert(users).values([
      { id: ownerId, phone: phoneFromId(ownerId), role: "client", isActive: true, isVerified: true },
      { id: otherId, phone: phoneFromId(otherId), role: "client", isActive: true, isVerified: true },
    ]).onConflictDoNothing();

    // ── 1. Two sessions for the owner ─────────────────────────────────────
    const s1 = await createSession({ userId: ownerId, ip: "1.2.3.4", userAgent: "iPhone" });
    const s2 = await createSession({ userId: ownerId, ip: "5.6.7.8", userAgent: "Windows" });
    const otherSession = await createSession({ userId: otherId, ip: "9.9.9.9", userAgent: "Android" });
    check("two sessions created for the owner", !!s1.token && !!s2.token, { s1: !!s1.token, s2: !!s2.token });

    // ── 2. List: both sessions, isCurrent on the caller's device ─────────
    const listRes = await listSessions(fakeReq(s1.token));
    const listBody = listRes.status === 200 ? await listRes.json() : null;
    const devices = listBody?.data ?? [];
    check("list returns both of the owner's sessions", devices.length === 2, devices.length);
    check(
      "isCurrent is tagged on the device using the token (s1)",
      devices.find((d: any) => d.ipAddress === "1.2.3.4")?.isCurrent === true &&
        devices.find((d: any) => d.ipAddress === "5.6.7.8")?.isCurrent === false,
      devices
    );
    check("list never exposes token hashes to the client", devices.every((d: any) => !("tokenHash" in d)));

    // ── 3. Ownership: cannot revoke another user's session ────────────────
    const [otherRow] = await db
      .select({ id: sessions.id })
      .from(sessions)
      .where(eq(sessions.userId, otherId))
      .limit(1);
    const crossRevokeRes = await revokeSession(fakeReq(s1.token), { params: { id: otherRow?.id } } as any);
    check(
      "a user cannot revoke another user's session (404, no info leak)",
      crossRevokeRes.status === 404,
      { status: crossRevokeRes.status, otherSessionId: otherRow?.id }
    );
    const otherStillValid = await validateSession(otherSession.token);
    check("the other user's session is untouched", otherStillValid !== null);

    // ── 4. Revoke another of the OWNER's sessions → invalid immediately ───
    const listBody2 = await (await listSessions(fakeReq(s1.token))).json();
    const s2Row = listBody2.data.find((d: any) => d.ipAddress === "5.6.7.8");
    check("s2 row exists in the list", !!s2Row && !!s2Row.id, s2Row);

    const revokeRes = await revokeSession(fakeReq(s1.token), { params: { id: s2Row.id } } as any);
    check("revoking another of the owner's sessions returns success", revokeRes.status === 200, revokeRes.status);

    const s2Valid = await validateSession(s2.token);
    check("revoked session no longer validates server-side (immediate)", s2Valid === null, s2Valid);
    const s1Valid = await validateSession(s1.token);
    check("the caller's own session still validates", s1Valid !== null);

    // ── 5. Current session cannot self-revoke ─────────────────────────────
    const listBody3 = await (await listSessions(fakeReq(s1.token))).json();
    const s1Row = listBody3.data.find((d: any) => d.ipAddress === "1.2.3.4");
    const selfRevokeRes = await revokeSession(fakeReq(s1.token), { params: { id: s1Row.id } } as any);
    check(
      "current session self-revoke is refused (CANNOT_REVOKE_CURRENT)",
      selfRevokeRes.status === 400,
      selfRevokeRes.status
    );
    check("current session still validates after refused self-revoke", (await validateSession(s1.token)) !== null);

    // ── 6. Unknown / non-owned id → 404 ───────────────────────────────────
    const missingRes = await revokeSession(fakeReq(s1.token), { params: { id: "sess_does_not_exist" } } as any);
    check("revoking a non-existent/non-owned session returns 404", missingRes.status === 404, missingRes.status);

    console.log(`\nSession management suite: ${passed} passed, ${failed} failed`);
  } catch (err) {
    console.error("❌ session management suite crashed:", err);
    failed++;
  } finally {
    await db.delete(users).where(eq(users.id, ownerId)).catch(() => {});
    await db.delete(users).where(eq(users.id, otherId)).catch(() => {});
    console.log(`\nSession management suite: ${passed} passed, ${failed} failed`);
    process.exit(failed > 0 ? 1 : 0);
  }
}

main();
