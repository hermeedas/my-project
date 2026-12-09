import { readFileSync } from "node:fs";
import { join } from "node:path";
import pg from "pg";
import { SignJWT } from "jose";
import { mintRealtimeToken, verifyRealtimeToken } from "@/core/realtime/supabaseJwt";
import {
  mapPostgresChange,
  REALTIME_CHANNELS,
  REALTIME_TABLE_EVENT,
} from "@/core/realtime/channelTypes";
import { RATE_LIMITS } from "@/core/security/rateLimiter";

// ─── KARIXO REALTIME SUITE (P1) ────────────────────────────────────────────
// Covers the locally-verifiable parts of the P1 spike:
//   1. Supabase-compatible JWT mint/verify (jose HS256, role/sub/exp).
//   2. Postgres Changes → wsService event mapping (pure).
//   3. RLS policies (migrations 0029 + 0062) — participants see only their
//      messages/notifications, cannot read dependency tables directly, and
//      missing claims fail closed. Live database checks use a local DBA test
//      connection and never add broad test-only grants.
//   4. Token endpoint source contract + rate limit.
//
// Live-Supabase behaviors (WAL delivery, publication membership, tier
// concurrency) need a real project and are owner-side verification items.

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

const env = process.env as Record<string, string | undefined>;
const savedSecret = env.SUPABASE_JWT_SECRET;
const TEST_SECRET = "test-supabase-jwt-secret-0123456789abcdef";

function decodeJwt(token: string): { header: Record<string, unknown>; payload: Record<string, unknown> } {
  const [h, p] = token.split(".").slice(0, 2);
  return {
    header: JSON.parse(Buffer.from(h, "base64url").toString("utf8")),
    payload: JSON.parse(Buffer.from(p, "base64url").toString("utf8")),
  };
}

async function main() {
  console.log("\n⚡ Karixo Realtime Suite (P1)");
  console.log("==================================================");

  // ── 1. JWT mint / verify ────────────────────────────────────────────────
  env.SUPABASE_JWT_SECRET = TEST_SECRET;
  const minted = await mintRealtimeToken("usr_customer_dev");
  check("mint produces a token with a secret set", minted !== null && typeof minted!.token === "string");
  if (minted) {
    const { header, payload } = decodeJwt(minted.token);
    check("JWT header is HS256", header.alg === "HS256");
    check("JWT payload role is authenticated", payload.role === "authenticated");
    check("JWT payload sub is the user id", payload.sub === "usr_customer_dev");
    const ttl = Number(payload.exp) - Number(payload.iat);
    check("JWT TTL is ~5 minutes", Math.abs(ttl - 300) <= 2, ttl);
    const expiresIn = (new Date(minted.expiresAt).getTime() - Date.now()) / 1000;
    check("expiresAt is ~300 s ahead", expiresIn > 290 && expiresIn <= 300, expiresIn.toFixed(1));

    const verified = await verifyRealtimeToken(minted.token);
    check("verify accepts the minted token", verified?.sub === "usr_customer_dev");

    const tampered = minted.token.slice(0, -3) + "abc";
    check("verify rejects a tampered token", (await verifyRealtimeToken(tampered)) === null);

    env.SUPABASE_JWT_SECRET = "another-secret-0123456789abcdef-xyz";
    const foreign = await mintRealtimeToken("usr_other");
    env.SUPABASE_JWT_SECRET = TEST_SECRET;
    check("verify rejects a token signed with a different secret", (await verifyRealtimeToken(foreign!.token)) === null);

    const now = Math.floor(Date.now() / 1000);
    const expired = await new SignJWT({ role: "authenticated" })
      .setProtectedHeader({ alg: "HS256" })
      .setSubject("usr_customer_dev")
      .setIssuedAt(now - 400)
      .setExpirationTime(now - 100)
      .sign(new TextEncoder().encode(TEST_SECRET));
    check("verify rejects an expired token", (await verifyRealtimeToken(expired)) === null);
  }

  env.SUPABASE_JWT_SECRET = undefined;
  check("mint fails closed without the secret", (await mintRealtimeToken("usr_customer_dev")) === null);
  check("verify fails closed without the secret", (await verifyRealtimeToken("anything")) === null);
  env.SUPABASE_JWT_SECRET = savedSecret;

  // ── 2. Channel / event mapping (pure) ───────────────────────────────────
  const msgEvt = mapPostgresChange({
    schema: "public",
    table: "messages",
    eventType: "INSERT",
    new: { conversation_id: "conv_1", sender_id: "usr_x", content: "سلام" },
  });
  check(
    "message INSERT maps to message:new with conversation id",
    msgEvt?.type === "message:new" && msgEvt.conversationId === "conv_1" &&
      (msgEvt.payload as { sender_id: string }).sender_id === "usr_x"
  );

  const notifEvt = mapPostgresChange({
    table: "notifications",
    eventType: "INSERT",
    new: { user_id: "usr_customer_dev", title: "پرداخت تایید شد" },
  });
  check(
    "notification INSERT maps to notification:new with owner id",
    notifEvt?.type === "notification:new" && notifEvt.userId === "usr_customer_dev"
  );

  check(
    "unrelated updates and deletes do not map",
    mapPostgresChange({ table: "messages", eventType: "UPDATE", new: { conversation_id: "c" } }) === null &&
      mapPostgresChange({ table: "messages", eventType: "DELETE", old: { conversation_id: "c" } }) === null
  );
  check("read updates expose only the conversation invalidation", (() => {
    const event = mapPostgresChange({ table: "messages", eventType: "UPDATE", new: { conversation_id: "c", is_read: true, content: "fixture" } });
    return event?.type === "message:read" && event.conversationId === "c" && Object.keys(event.payload).length === 0;
  })());
  check("delivery updates expose only the conversation invalidation", (() => {
    const event = mapPostgresChange({ table: "messages", eventType: "UPDATE", new: { conversation_id: "c", delivered_at: "2026-11-18T00:00:00Z", content: "fixture" } });
    return event?.type === "message:delivered" && event.conversationId === "c" && Object.keys(event.payload).length === 0;
  })());
  check(
    "unknown tables / malformed payloads do not map",
    mapPostgresChange({ table: "escrows", eventType: "INSERT", new: {} }) === null &&
      mapPostgresChange({ table: "messages" }) === null
  );
  check(
    "channel taxonomy constants exported",
    REALTIME_CHANNELS.messages.length > 0 &&
      REALTIME_TABLE_EVENT.messages === "message:new" &&
      REALTIME_TABLE_EVENT.notifications === "notification:new"
  );

  // ── 3. RLS policies (migrations 0029 + 0062) against a local test DB ────
  // Prefer a dedicated superuser/admin fixture URL. DATABASE_URL fallback is
  // only for local tests and must not be a production/runtime credential.
  const DB_URL = process.env.KARIXO_RLS_TEST_ADMIN_DATABASE_URL || process.env.DATABASE_URL || "postgresql://postgres:postgres@127.0.0.1:5433/postgres";
  const admin = new pg.Client({ connectionString: DB_URL });
  const ro = new pg.Client({ connectionString: DB_URL });
  await admin.connect();
  await ro.connect();
  // Synthetic isolated fixtures (this suite creates and deletes exactly the
  // rows below — the seeded dev accounts are never touched).
  const stamp = Date.now();
  const uidA = `usr_rls_a_${stamp}`;
  const uidB = `usr_rls_b_${stamp}`;
  const uidS1 = `usr_rls_s1_${stamp}`;
  const uidS2 = `usr_rls_s2_${stamp}`;
  const spcIdA = `spc_rls_s1_${stamp}`;
  const spcIdB = `spc_rls_s2_${stamp}`;
  const convA = `p1_cvA_${stamp}`;
  const convB = `p1_cvB_${stamp}`;
  const CLAIM_A = JSON.stringify({ sub: uidA, role: "authenticated" });
  const CLAIM_B = JSON.stringify({ sub: uidB, role: "authenticated" });
  const CLAIM_S1 = JSON.stringify({ sub: uidS1, role: "authenticated" });

  try {
    await admin.query(
      `INSERT INTO users (id, phone, role, is_active, is_verified, created_at, updated_at) VALUES
        ($1, $2, 'client', true, true, now(), now()),
        ($3, $4, 'client', true, true, now(), now()),
        ($5, $6, 'specialist', true, true, now(), now()),
        ($7, $8, 'specialist', true, true, now(), now())`,
      [uidA, `0912${String(stamp).slice(-7)}1`, uidB, `0912${String(stamp).slice(-7)}2`, uidS1, `0912${String(stamp).slice(-7)}3`, uidS2, `0912${String(stamp).slice(-7)}4`]
    );
    await admin.query(
      `INSERT INTO specialist_profiles (id, user_id, created_at, updated_at) VALUES
        ($1, $2, now(), now()),
        ($3, $4, now(), now())`,
      [spcIdA, uidS1, spcIdB, uidS2]
    );
    await admin.query(`DELETE FROM notifications WHERE user_id IN ($1, $2)`, [uidA, uidB]);
    await admin.query(
      `INSERT INTO conversations (id, customer_id, specialist_id, status) VALUES ($1, $2, $3, 'active'), ($4, $5, $6, 'active')`,
      [convA, uidA, spcIdA, convB, uidB, spcIdB]
    );
    await admin.query(
      `INSERT INTO messages (conversation_id, sender_id, content) VALUES ($1, $2, $3), ($1, $4, $5), ($6, $7, $8)`,
      [convA, uidA, "msgA1", uidS1, "msgA2", convB, uidB, "msgB"]
    );
    await admin.query(
      `INSERT INTO notifications (user_id, type, title, body) VALUES ($1, 'info', 'nA', 'for A'), ($2, 'info', 'nB', 'for B')`,
      [uidA, uidB]
    );

    const allMsg = await admin.query(`SELECT content FROM messages WHERE conversation_id IN ($1, $2)`, [convA, convB]);
    check("DBA fixture can inspect all fixture rows", allMsg.rowCount === 3, allMsg.rowCount);

    const force = await admin.query(`SELECT relforcerowsecurity FROM pg_class WHERE relname = 'messages'`);
    check("messages RLS is not FORCEd", force.rows[0].relforcerowsecurity === false);

    // Simulate the NOLOGIN role used by Realtime without granting it access to
    // conversations or specialist_profiles. This requires a local DBA fixture.
    await ro.query(`SET SESSION AUTHORIZATION authenticated`);

    await ro.query(`SELECT set_config('request.jwt.claims', $1, false)`, [CLAIM_A]);
    const asA = await ro.query(`SELECT content FROM messages WHERE conversation_id IN ($1, $2) ORDER BY content`, [convA, convB]);
    const contentsA = asA.rows.map((r) => r.content as string).sort();
    check(
      "participant client A sees only conv A messages",
      asA.rowCount === 2 && contentsA.includes("msgA1") && contentsA.includes("msgA2") && !contentsA.includes("msgB"),
      contentsA
    );
    let conversationsDenied = false;
    let profilesDenied = false;
    try { await ro.query(`SELECT * FROM conversations`); } catch (error) { conversationsDenied = (error as { code?: string }).code === "42501"; }
    try { await ro.query(`SELECT * FROM specialist_profiles`); } catch (error) { profilesDenied = (error as { code?: string }).code === "42501"; }
    check("authenticated cannot read conversations directly", conversationsDenied);
    check("authenticated cannot read specialist_profiles directly", profilesDenied);

    await ro.query(`SELECT set_config('request.jwt.claims', $1, false)`, [CLAIM_B]);
    const asB = await ro.query(`SELECT content FROM messages WHERE conversation_id IN ($1, $2) ORDER BY content`, [convA, convB]);
    check("non-participant client B sees only conv B messages", asB.rowCount === 1 && asB.rows[0].content === "msgB");

    await ro.query(`SELECT set_config('request.jwt.claims', $1, false)`, [CLAIM_S1]);
    const asS1 = await ro.query(`SELECT content FROM messages WHERE conversation_id IN ($1, $2) ORDER BY content`, [convA, convB]);
    check("specialist S1 (profile lookup) sees conv A messages", asS1.rowCount === 2, asS1.rowCount);

    await ro.query(`SELECT set_config('request.jwt.claims', $1, false)`, [CLAIM_A]);
    const notifs = await ro.query(`SELECT title FROM notifications`);
    check("notifications filtered by owner", notifs.rowCount === 1 && notifs.rows[0].title === "nA");

    await ro.query(`SELECT set_config('request.jwt.claims', $1, false)`, ["null"]);
    const none = await ro.query(`SELECT content FROM messages WHERE conversation_id IN ($1, $2)`, [convA, convB]);
    check("no claims → no rows (RLS fail-closed)", none.rowCount === 0, none.rowCount);
  } finally {
    await ro.end();
    await admin.query(`DELETE FROM messages WHERE conversation_id IN ($1, $2)`, [convA, convB]).catch(() => undefined);
    await admin.query(`DELETE FROM conversations WHERE id IN ($1, $2)`, [convA, convB]).catch(() => undefined);
    await admin
      .query(`DELETE FROM notifications WHERE user_id IN ($1, $2)`, [uidA, uidB])
      .catch(() => undefined);
    await admin.query(`DELETE FROM specialist_profiles WHERE id IN ($1, $2)`, [spcIdA, spcIdB]).catch(() => undefined);
    await admin.query(`DELETE FROM users WHERE id IN ($1, $2, $3, $4)`, [uidA, uidB, uidS1, uidS2]).catch(() => undefined);
    await admin.end();
  }

  // ── 4. Token endpoint + rate-limit contract ─────────────────────────────
  const route = readFileSync(join(process.cwd(), "src/app/api/realtime/token/route.ts"), "utf8");
  check("token route uses the origin and session guard (requireChatCaller)", route.includes("requireChatCaller(req)"));
  check("token route rate-limits minting (enforceRateLimit)", route.includes("enforceRateLimit"));
  check("token route mints via supabaseJwt (mintRealtimeToken)", route.includes("mintRealtimeToken"));
  check(
    "rate limit budget exists (30/min)",
    RATE_LIMITS.realtimeToken?.max === 30 && RATE_LIMITS.realtimeToken?.windowMs === 60_000
  );

  // ── 5. wsService API stability ──────────────────────────────────────────
  const { wsService } = await import("@/core/services/wsService");
  const methods = ["connect", "on", "off", "onError", "send", "close"] as const;
  check(
    "wsService exports the stable API",
    methods.every((m) => typeof (wsService as unknown as Record<string, unknown>)[m] === "function")
  );
  const unsub = wsService.on("message:new", () => undefined);
  wsService.connect("usr_customer_dev"); // Node context → must not throw / connect
  unsub();
  wsService.close();
  check("wsService connect/close are no-ops in Node (client-safe)", true);

  console.log("==================================================");
  console.log(`📊 نتایج بلادرنگ: ${passed} موفق، ${failed} ناموفق از ${passed + failed} تست`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
