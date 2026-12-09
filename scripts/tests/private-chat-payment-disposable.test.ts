import { activeMigrationCount } from "./active-migration-count.mjs";
import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import { readFileSync, realpathSync, statSync } from "node:fs";
import { createServer } from "node:net";
import test from "node:test";
import { eq } from "drizzle-orm";
import { NextRequest } from "next/server";

const socket = process.env.KARIXO_DISPOSABLE_TEST_SOCKET;
const origin = "https://storage.invalid";
const database = "karixo_chat_payment_suite";

test("private-file HTTP handlers and payment confirmation on fixture-free PostgreSQL", { skip: !socket }, async (t) => {
  assert.ok(socket && /^\/tmp\/karixo-pg\.[A-Za-z0-9]+\/sock$/.test(socket));
  assert.equal(realpathSync(socket), socket);
  assert.equal(statSync(socket).uid, process.getuid?.());
  assert.equal(statSync(socket).mode & 0o077, 0);
  assert.ok(statSync(`${socket}/.s.PGSQL.5432`).isSocket());
  assert.equal(process.env.DATABASE_URL, undefined, "Do not inherit a DSN");
  process.env.DATABASE_URL = `postgresql://karixo_test@localhost/${database}?host=${encodeURIComponent(socket)}`;
  process.env.DATABASE_SSL = "false";
  process.env.STORAGE_PROVIDER = "supabase";
  process.env.SUPABASE_URL = origin;
  process.env.SUPABASE_SERVICE_ROLE_KEY = "fixture";

  const { db, pool } = await import("../../src/db/index");
  const schema = await import("../../src/db/schema");
  const { createSession, hashToken, rotateSession, validateSession } = await import("../../src/app/api/_lib/session-manager");
  const { POST: upload } = await import("../../src/app/api/files/upload/route");
  const { POST: realtimeToken } = await import("../../src/app/api/realtime/token/route");
  const { GET: fileGet } = await import("../../src/app/api/files/[id]/route");
  const { GET: chatGet, POST: chatSend, PATCH: chatRead } = await import("../../src/app/api/chat/messages/route");
  const { POST: block } = await import("../../src/app/api/chat/block/route");
  const { POST: unblock } = await import("../../src/app/api/chat/unblock/route");
  const { POST: clear } = await import("../../src/app/api/chat/conversations/[id]/clear/route");
  const { GET: inbox, POST: openThread } = await import("../../src/app/api/chat/conversations/route");
  const { GET: chatDownload } = await import("../../src/app/api/chat/attachments/[id]/route");
  const { resolveOwnedPrivateDocumentUrl } = await import("../../src/app/api/_lib/files");
  const { confirmPaymentForRequest } = await import("../../src/app/api/_lib/payments");
  const { GET: paymentCallback } = await import("../../src/app/api/payments/callback/route");
  const { POST: paymentVerify } = await import("../../src/app/api/payments/verify/route");
  const { paymentGatewayService } = await import("../../src/services/payment/payment-service");
  const { MockPaymentProvider } = await import("../../src/services/payment/payment-provider");

  try {
    const { rows: [identity] } = await pool.query(`SELECT current_database() AS db, current_user AS role,
      inet_server_addr() IS NULL AS unix, (SELECT count(*)::int FROM users) AS users,
      (SELECT count(*)::int FROM public._karixo_migrations) AS tags`);
    assert.deepEqual(identity, { db: database, role: "karixo_test", unix: true, users: 0, tags: activeMigrationCount });
    const calls: string[] = [];
    let objectStatus = 200;
    const minioOrigin = "https://minio-fixture.invalid";
    let minioObject: string | null = null;
    t.mock.method(globalThis, "fetch", async (value: string | Request, init?: RequestInit) => {
      if (value instanceof Request) {
        const url = new URL(value.url);
        assert.equal(url.origin, minioOrigin);
        if (url.search === "?policy") return new Response("<Code>NoSuchBucketPolicy</Code>", { status: 404 });
        assert.match(url.pathname, /^\/sealed-chat\/chat\/minio\/v1\/[a-f0-9]{32}\.pdf$/);
        if (value.method === "PUT") {
          minioObject = url.pathname;
          assert.equal((await value.arrayBuffer()).byteLength, 100);
          return new Response(null, { status: 200 });
        }
        assert.equal(value.method, "HEAD");
        return new Response(null, { status: url.pathname === minioObject ? 200 : 404 });
      }
      const url = new URL(value);
      assert.equal(url.origin, origin, "no outbound calls outside the fake storage adapter");
      calls.push(url.pathname);
      if (url.pathname === "/storage/v1/bucket/documents") return Response.json({ id: "documents", public: false });
      assert.equal(init?.method, "POST");
      if (url.pathname.startsWith("/storage/v1/object/sign/")) {
        return Response.json({ signedURL: `${url.pathname.slice("/storage/v1".length)}?token=fixture` });
      }
      assert.match(url.pathname, /^\/storage\/v1\/object\/documents\//);
      return Response.json({}, { status: objectStatus });
    });

    const identities = await db.insert(schema.users).values([
      { id: "client", phone: "00000000001", role: "client" },
      { id: "specialist", phone: "00000000002", role: "specialist" },
      { id: "outsider", phone: "00000000003", role: "client" },
      { id: "support", phone: "00000000004", role: "support_agent" },
      { id: "reviewer", phone: "00000000005", role: "moderator" },
    ]).returning();
    const cookies: Record<string, string> = {};
    for (const user of identities) cookies[user.id] = `karixo_session=${(await createSession({ userId: user.id })).token}`;
    function req(path: string, user?: string, init?: ConstructorParameters<typeof NextRequest>[1]) {
      const headers = new Headers(init?.headers);
      if (user) headers.set("cookie", cookies[user]);
      return new NextRequest(`https://test.invalid${path}`, { ...init, headers });
    }
    const sessionRoute = (await import("../../src/app/api/auth/session/route")).GET;
    assert.equal((await sessionRoute(req("/api/auth/session"))).headers.get("cache-control"), "private, no-store");
    const validSession = await sessionRoute(req("/api/auth/session", "client"));
    assert.equal(validSession.status, 200);
    assert.equal(validSession.headers.get("cache-control"), "private, no-store");
    const { token } = await createSession({ userId: "outsider" });
    const hash = hashToken(token);
    await pool.query("UPDATE sessions SET last_used_at = clock_timestamp() - interval '5 minutes' WHERE token_hash = $1", [hash]);
    const observedActivity = async () => (await pool.query("SELECT last_used_at FROM sessions WHERE token_hash = $1", [hash])).rows[0].last_used_at.getTime();
    const priorActivity = await observedActivity();
    assert.equal((await validateSession(token))?.id, "outsider");
    const refreshed = await observedActivity();
    assert.ok(refreshed > priorActivity);
    assert.ok((await Promise.all(Array.from({length: 4}, () => validateSession(token)))).every(Boolean));
    assert.equal(await observedActivity(), refreshed, "fresh session reads do not write last_used_at repeatedly");
    const rotations = await Promise.all(Array.from({length: 4}, () => rotateSession(token)));
    const successors = rotations.filter((session) => session !== null);
    assert.equal(successors.length, 1, "a source token can create only one successor");
    assert.equal(await validateSession(token), null);
    assert.equal((await validateSession(successors[0].token))?.id, "outsider");
    const logout = (await import("../../src/app/api/auth/logout/route")).POST;
    cookies.rotation = `karixo_session=${successors[0].token}`;
    const refusedLogout = await logout(req("/api/auth/logout", "rotation", { method: "POST", headers: { origin: "https://other.invalid", "sec-fetch-site": "cross-site" } }));
    assert.equal(refusedLogout.status, 403);
    assert.ok(await validateSession(successors[0].token));
    const confirmedLogout = await logout(req("/api/auth/logout", "rotation", { method: "POST", headers: { origin: "https://test.invalid" } }));
    assert.equal(confirmedLogout.status, 200);
    assert.match(confirmedLogout.headers.get("set-cookie") ?? "", /Max-Age=0/);
    assert.equal(await validateSession(successors[0].token), null);
    const staleSession = await realtimeToken(req("/api/realtime/token", "client", { method: "POST", headers: { "X-Karixo-Expected-User": "outsider" } }));
    assert.equal(staleSession.status, 409);
    assert.equal(staleSession.headers.get("cache-control"), "private, no-store");
    assert.equal((await realtimeToken(req("/api/realtime/token", "client", { method: "POST", headers: { origin: "https://other.invalid" } }))).status, 403);
    await db.insert(schema.specialistProfiles).values({ id: "sp", userId: "specialist" });
    await db.insert(schema.conversations).values({ id: "thread", customerId: "client", specialistId: "sp" });
    function send(user: string, attachment?: Record<string, unknown>) {
      return chatSend(req("/api/chat/messages", user, { method: "POST", body: JSON.stringify({ conversationId: "thread", content: "fixture", ...attachment }) }));
    }
    process.env.CHAT_UPLOAD_QUOTA_ENABLED = "true";
    const beforeSchema = new FormData();
    beforeSchema.append("folder", "chat");
    beforeSchema.append("file", new Blob(["%PDF-fixture-only"], { type: "application/pdf" }), "sample.pdf");
    assert.equal((await upload(req("/api/files/upload", "client", { method: "POST", body: beforeSchema }))).status, 503);
    assert.equal(calls.length, 0, "missing quota schema must fail closed before PUT");
    const quotaMigration = readFileSync("drizzle/pending/0049_chat_upload_reservations.sql", "utf8");
    await pool.query(quotaMigration);
    await pool.query(quotaMigration);
    const { CHAT_UPLOAD_QUOTA_BYTES, reserveChatUpload, releaseRejectedChatUpload } = await import("../../src/app/api/_lib/chat-upload-quota");
    const legacyQuotaKey = "chat/legacy-fixture.pdf";
    await db.insert(schema.storedFiles).values({ ownerUserId: "outsider", objectKey: legacyQuotaKey, byteSize: CHAT_UPLOAD_QUOTA_BYTES - 100,
      contentType: "application/pdf", bucket: "documents", folder: "CHAT", visibility: "private" });
    const races = ["a", "b"].map(c => ({ userId: "outsider", key: `chat/${c.repeat(32)}.pdf`, byteSize: 100 }));
    const admitted = await Promise.all(races.map(reserveChatUpload));
    assert.equal(admitted.filter(Boolean).length, 1, "concurrent attempts across pool connections cannot oversubscribe the byte limit");
    await releaseRejectedChatUpload(races[admitted.indexOf(true)]);
    await db.delete(schema.storedFiles).where(eq(schema.storedFiles.objectKey, legacyQuotaKey));
    function uploadFile(user: string, folder: string, bytes = 100) {
      const form = new FormData();
      form.append("folder", folder);
      const data = new Uint8Array(bytes);
      data.set([0x25, 0x50, 0x44, 0x46]);
      form.append("file", new Blob([data], { type: "application/pdf" }), "sample.pdf");
      return upload(req("/api/files/upload", user, { method: "POST", body: form }));
    }
    const oversized = await uploadFile("outsider", "chat", 10 * 1024 * 1024 + 128 * 1024);
    assert.equal(oversized.status, 413, "enforce streamed size without a Content-Length header");
    assert.equal(calls.length, 0);
    objectStatus = 504;
    const outcomeUnknown = await uploadFile("client", "chat");
    assert.equal(outcomeUnknown.status, 504);
    assert.equal((await outcomeUnknown.json()).error, "UPLOAD_OUTCOME_UNCONFIRMED");
    assert.equal((await db.select().from(schema.storedFiles)).length, 0);
    assert.equal(calls.length, 2, "policy lookup and one upload, with no replay or delete");
    const reservationBytes = async () => (await pool.query("SELECT COALESCE(SUM(byte_size), 0)::int AS bytes FROM public.chat_upload_reservations WHERE owner_user_id = 'client'")).rows[0].bytes;
    assert.equal(await reservationBytes(), 100, "unconfirmed PUT remains charged but not readable");
    objectStatus = 403;
    assert.equal((await uploadFile("client", "chat")).status, 500);
    assert.equal(await reservationBytes(), 100, "definitive rejection releases only its own reservation");
    objectStatus = 200;
    const uploaded = await uploadFile("client", "CHAT");
    assert.equal(uploaded.status, 200);
    assert.equal(await reservationBytes(), 100, "successful registration converts its reservation rather than double charging");
    // Regression: the legacy (non-S3) provider branch must run the malware
    // scan too. With a scanner enrolled an infected verdict is rejected
    // before any storage call; a configured-but-unreachable scanner fails
    // closed (503) instead of silently storing unscanned bytes; and an
    // unenrolled scanner in this non-production runtime keeps the historical
    // warn-and-allow behaviour.
    const stubReply = async (reply: string) => {
      let phase = 0, declared = 0, framed = Buffer.alloc(0);
      const server = createServer((conn) => {
        conn.on("data", (chunk) => {
          framed = Buffer.concat([framed, chunk]);
          if (phase === 0 && framed.length >= 14) { declared = framed.readUInt32BE(10); phase = 1; }
          if (phase === 1 && framed.length < 14 + declared + 4) return;
          conn.write(Buffer.from(reply, "latin1"));
          conn.end();
        });
      });
      await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
      const address = server.address();
      if (!address || typeof address === "string") throw new Error("stub failed");
      return { server, host: "127.0.0.1", port: String(address.port) };
    };
    const infectedStub = await stubReply("stream: Eicar-Test FOUND\0");
    process.env.KARIXO_CLAMD_HOST = infectedStub.host;
    process.env.KARIXO_CLAMD_PORT = infectedStub.port;
    const beforeInfected = calls.length;
    assert.equal((await uploadFile("client", "chat")).status, 400, "infected upload must be rejected");
    assert.equal(calls.length, beforeInfected, "an infected upload must never reach storage");
    const uploadedInfected = await uploadFile("client", "chat");
    assert.equal(uploadedInfected.status, 400);
    assert.equal(calls.length, beforeInfected);
    await new Promise<void>((resolve) => infectedStub.server.close(() => resolve()));
    process.env.KARIXO_CLAMD_PORT = "1"; // configured but unreachable: fail closed
    const beforeUnavailable = calls.length;
    const unavailable = await uploadFile("client", "chat");
    assert.equal(unavailable.status, 503);
    assert.equal((await unavailable.json()).error, "UPLOAD_SCAN_UNAVAILABLE");
    assert.equal(calls.length, beforeUnavailable, "a scanner that cannot answer must never fall through to storage");
    delete process.env.KARIXO_CLAMD_HOST;
    delete process.env.KARIXO_CLAMD_PORT;
    const allowedWithoutScanner = await uploadFile("client", "chat");
    assert.equal(allowedWithoutScanner.status, 200, "unenrolled scanner keeps non-production development workable");
    await db.insert(schema.storedFiles).values({ ownerUserId: "client", objectKey: legacyQuotaKey, byteSize: CHAT_UPLOAD_QUOTA_BYTES - 200,
      contentType: "application/pdf", bucket: "documents", folder: "chat", visibility: "private" });
    const beforeQuota = calls.length;
    const full = await uploadFile("client", "chat");
    assert.equal(full.status, 413);
    assert.equal((await full.json()).error, "CHAT_UPLOAD_QUOTA_EXCEEDED");
    assert.equal(calls.length, beforeQuota, "full quota sends no remote request");
    await db.delete(schema.storedFiles).where(eq(schema.storedFiles.objectKey, legacyQuotaKey));
    const { data: chatFile } = await uploaded.json();
    assert.equal(chatFile.private, true);
    assert.equal(chatFile.bucket, "documents");
    assert.equal(chatFile.key, undefined);
    const rawFile = await fileGet(req(chatFile.url, "client"), { params: Promise.resolve({ id: chatFile.id }) });
    assert.equal(rawFile.status, 403, "the upload handle cannot issue its own download URL, even for its owner");
    assert.equal(await resolveOwnedPrivateDocumentUrl(chatFile.url, "client"), null, "chat cannot be submitted as a KYC document");
    assert.equal((await send("client", { expectedSenderId: "outsider" })).status, 409);
    assert.equal((await send("outsider", { attachmentFileId: chatFile.id })).status, 404);
    assert.equal((await send("specialist", { attachmentFileId: chatFile.id })).status, 400);
    assert.equal((await send("client", { attachmentUrl: "https://untrusted.invalid" })).status, 400);
    assert.equal((await send("client", { attachmentFileId: "bad-id" })).status, 400);
    const posted = await send("client", { attachmentFileId: chatFile.id, attachmentType: "image/png" });
    assert.equal(posted.status, 200);
    const { data: message } = await posted.json();
    assert.equal(message.attachmentType, "application/pdf");
    assert.equal(message.attachmentUrl, `/api/chat/attachments/${message.id}`);
    assert.equal((await send("client", { attachmentUrl: chatFile.url })).status, 200, "deployed old client form with the new upload URL remains supported");
    const otherThread = await chatGet(req("/api/chat/messages?conversationId=thread", "specialist"));
    assert.equal(otherThread.headers.get("cache-control"), "private, no-store");
    assert.equal((await otherThread.json()).data[0].attachmentUrl, message.attachmentUrl);
    const params = Promise.resolve({ id: message.id });
    const beforeDownload = calls.length;
    assert.equal((await chatDownload(req(message.attachmentUrl), { params })).status, 401);
    assert.equal((await chatDownload(req(message.attachmentUrl, "outsider"), { params })).status, 404);
    assert.equal((await chatDownload(req(message.attachmentUrl, "reviewer"), { params })).status, 404);
    assert.equal((await fileGet(req(chatFile.url, "specialist"), { params: Promise.resolve({ id: chatFile.id }) })).status, 403);
    assert.equal(calls.length, beforeDownload);
    for (const member of ["client", "specialist"]) {
      const redirect = await chatDownload(req(message.attachmentUrl, member), { params });
      assert.equal(redirect.status, 302);
      assert.equal(redirect.headers.get("cache-control"), "private, no-store");
      assert.match(redirect.headers.get("location") ?? "", /^https:\/\/storage\.invalid\/storage\/v1\/object\/sign\/documents\/chat\//);
    }
    const [legacy] = await db.insert(schema.messages).values({ conversationId: "thread", senderId: "client", attachmentUrl: "https://untrusted.invalid", content: "legacy" }).returning();
    const beforeLegacy = calls.length;
    assert.equal((await chatDownload(req(`/api/chat/attachments/${legacy.id}`, "specialist"), { params: Promise.resolve({ id: legacy.id }) })).status, 404);
    assert.equal(calls.length, beforeLegacy);
    const legacyKey = `chat/${"a".repeat(32)}.pdf`;
    const legacyUrl = `${origin}/storage/v1/object/public/attachments/${legacyKey}`;
    await db.insert(schema.storedFiles).values({ ownerUserId: "client", bucket: "attachments", objectKey: legacyKey, folder: "chat", contentType: "application/pdf", byteSize: 100, visibility: "public" });
    const [registeredLegacy] = await db.insert(schema.messages).values({ conversationId: "thread", senderId: "client", attachmentUrl: legacyUrl }).returning();
    assert.equal((await send("client", { attachmentUrl: legacyUrl })).status, 400, "legacy public uploads cannot be re-shared");
    const historical = await chatDownload(req(`/api/chat/attachments/${registeredLegacy.id}`, "specialist"), { params: Promise.resolve({ id: registeredLegacy.id }) });
    assert.equal(historical.status, 302, "registered legacy chat can still be opened without echoing old URLs");
    await db.insert(schema.userBlocks).values({ blockerId: "specialist", blockedId: "client", conversationId: "thread" });
    assert.equal((await send("client", { attachmentFileId: chatFile.id })).status, 403);
    assert.equal((await send("specialist")).status, 403);

    // Chat contract on the real active schema: pair scope, idempotency,
    // receipt ownership, notification consistency and same-timestamp pages.
    const requestBody = (path: string, user: string, body: object, method = "POST") =>
      req(path, user, { method, body: JSON.stringify(body) });
    const invalidPaymentVerification = await paymentVerify(requestBody("/api/payments/verify", "client", {
      paymentId: "unrelated-test-payment",
    }));
    assert.equal(invalidPaymentVerification.status, 400, "verification without a provider-issued reference is rejected before lookup");
    const history = (user: string, suffix = "") => chatGet(req(`/api/chat/messages?conversationId=thread${suffix}`, user));
    const read = (user: string, messageIds: string[]) => chatRead(requestBody("/api/chat/messages", user, { conversationId: "thread", messageIds }, "PATCH"));
    assert.equal((await history("support")).status, 404);
    assert.equal((await history("client", "&before=not-a-uuid")).status, 400);
    assert.equal((await history("client", `&before=${randomUUID()}`)).status, 400);
    assert.equal((await clear(req("/api/chat/conversations/thread/clear", "client", { method: "POST" }), { params: Promise.resolve({ id: "thread" }) })).status, 409);
    assert.equal((await unblock(requestBody("/api/chat/unblock", "client", { conversationId: "thread" }))).status, 200);
    assert.equal((await send("client")).status, 403, "cannot remove partner's block");
    const blockedInbox = await (await inbox(req("/api/chat/conversations", "client"))).json();
    assert.equal(blockedInbox.data[0].blockedByMe, false);
    assert.equal(blockedInbox.data[0].canSend, false);
    assert.equal((await unblock(requestBody("/api/chat/unblock", "specialist", { conversationId: "thread" }))).status, 200);
    const clientMessageId = randomUUID();
    const dedupe = await Promise.all([send("client", { clientMessageId, content: "private 100%_marker" }), send("client", { clientMessageId, content: "private 100%_marker" })]);
    for (const r of dedupe) {
      assert.equal(r.status, 200);
      assert.equal((await r.json()).data.id, clientMessageId);
    }
    assert.equal((await send("client", { clientMessageId, content: "different" })).status, 409);
    assert.equal((await send("specialist", { clientMessageId, content: "private 100%_marker" })).status, 409);
    assert.equal((await send("client", { ignored: "x".repeat(16_384) })).status, 400);
    assert.equal((await block(requestBody("/api/chat/block", "specialist", { conversationId: "thread" }))).status, 200);
    assert.equal((await send("client")).status, 403);
    assert.equal((await send("client", { clientMessageId, content: "private 100%_marker" })).status, 200, "an acknowledged replay creates no new message under a block");
    const notification = await pool.query(`SELECT body, link, is_read FROM notifications WHERE metadata->>'messageId' = $1`, [clientMessageId]);
    assert.deepEqual(notification.rows, [{ body: null, link: "/chat?conversation=thread", is_read: false }]);
    const found = await (await history("specialist", "&q=100%25_" )).json();
    assert.deepEqual(found.data.map((m: { id: string }) => m.id), [clientMessageId]);
    assert.equal(found.data[0].isRead, false, "search never generates a receipt");
    assert.equal((await read("support", [clientMessageId])).status, 404);
    assert.equal((await (await read("client", [clientMessageId])).json()).data.updated, 0);
    assert.equal((await (await read("specialist", [clientMessageId, randomUUID()])).json()).data.updated, 1);
    assert.equal((await (await read("specialist", [clientMessageId])).json()).data.updated, 0);
    assert.equal((await pool.query(`SELECT is_read FROM notifications WHERE metadata->>'messageId' = $1`, [clientMessageId])).rows[0].is_read, true);
    await pool.query(`INSERT INTO messages (conversation_id, sender_id, content, created_at)
      SELECT 'thread', 'client', 'same timestamp', '2000-01-01 00:00:00.000123+00'::timestamptz FROM generate_series(1,62)`);
    const first = await (await history("client")).json();
    const second = await (await history("client", `&before=${first.nextCursor}`)).json();
    assert.equal(first.data.length, 50);
    assert.equal(second.nextCursor, null);
    const seen = [...first.data, ...second.data].map((m: { id: string }) => m.id);
    assert.equal(new Set(seen).size, 67);
    assert.equal(seen.length, 67, "no duplicate or skipped row across the cursor boundary");

    const documentUpload = await uploadFile("specialist", "verification");
    assert.equal(documentUpload.status, 200);
    const { data: document } = await documentUpload.json();
    const readDoc = (user: string) => fileGet(req(document.url, user), { params: Promise.resolve({ id: document.id }) });
    assert.equal(await resolveOwnedPrivateDocumentUrl(document.url, "specialist"), document.url);
    assert.equal((await readDoc("reviewer")).status, 403, "staff cannot fetch an unsubmitted file");
    await db.insert(schema.verificationDocuments).values({ specialistId: "sp", documentType: "national_card", fileUrl: document.url });
    assert.equal((await readDoc("support")).status, 403);
    const [customRole] = await db.insert(schema.roles).values({key: "fixture_document_role", name: "fixture"}).returning();
    const [fixturePerm] = await db.insert(schema.permissions).values({key: "admin.specialists.verify", name: "fixture", module: "fixture"})
      .onConflictDoNothing().returning();
    const [documentPermission] = fixturePerm ? [fixturePerm] : await db.select().from(schema.permissions).where(eq(schema.permissions.key, "admin.specialists.verify"));
    await db.insert(schema.rolePermissions).values({ roleId: customRole.id, permissionId: documentPermission.id });
    await db.insert(schema.userRoles).values({ roleId: customRole.id, userId: "support" });
    assert.equal((await readDoc("support")).status, 302, "an active explicit role grant can authorize a submitted document");
    await db.update(schema.roles).set({ isActive: false }).where(eq(schema.roles.id, customRole.id));
    assert.equal((await readDoc("support")).status, 403, "a disabled role cannot authorize a private file even with its assignment retained");
    assert.equal((await readDoc("reviewer")).status, 302);
    await db.update(schema.users).set({ mustChangePassword: true }).where(eq(schema.users.id, "reviewer"));
    assert.equal((await readDoc("reviewer")).status, 403);

    await db.insert(schema.clientProfiles).values({ id: "cp", userId: "client" });
    await db.insert(schema.categories).values({ id: "category", name: "Fixture", slug: "fixture" });
    await db.insert(schema.requests).values({ id: "request", clientId: "cp", userId: "client", categoryId: "category", title: "Fixture", description: "Fixture", status: "waiting_payment" });
    const threadInput = (user: string) => requestBody("/api/chat/conversations", user, { requestId: "request" });
    assert.equal((await openThread(threadInput("outsider"))).status, 404);
    assert.equal((await openThread(threadInput("client"))).status, 409);
    await db.update(schema.requests).set({ status: "payment_confirmed", selectedSpecialistId: "sp" }).where(eq(schema.requests.id, "request"));
    const opened = await Promise.all([openThread(threadInput("client")), openThread(threadInput("specialist"))]);
    assert.deepEqual(opened.map((r) => r.status).sort(), [200, 201]);
    assert.equal((await opened[0].json()).data.id, "conv_request");
    const requestThread = async () => (await (await inbox(req("/api/chat/conversations", "client"))).json()).data
      .find((row: { id: string }) => row.id === "conv_request");
    assert.equal((await requestThread()).counterpartPhone, null, "paid status without matching contract must not expose phone");
    await db.insert(schema.serviceContracts).values({ id: "contract", requestId: "request", customerUserId: "client", specialistId: "sp",
      totalAmount: "10000", amountMinor: 10_000, customerFee: "500", specialistFee: "0", platformFee: "500", customerPayable: "10500", specialistNet: "10000" });
    assert.equal((await requestThread()).counterpartPhone, null, "a block applies to all chats for the pair, including contact visibility");
    assert.equal((await unblock(requestBody("/api/chat/unblock", "specialist", { conversationId: "thread" }))).status, 200);
    assert.equal((await requestThread()).counterpartPhone, "00000000002");
    await db.delete(schema.serviceContracts).where(eq(schema.serviceContracts.id, "contract"));
    await db.update(schema.requests).set({ status: "waiting_payment", selectedSpecialistId: "sp" }).where(eq(schema.requests.id, "request"));
    await db.insert(schema.payments).values({ id: "payment", requestId: "request", userId: "client", amount: "10000",
      amountMinor: 10000, commissionAmount: "1000", settlementAmount: "9000", customerFeeAmount: "500",
      specialistFeeAmount: "1000", platformFeeAmount: "1500", provider: "zibal", gatewayRef: "fixture-ref" });
    const user = identities.find((row) => row.id === "client")!;
    const confirm = (provider?: string) => confirmPaymentForRequest({ user, caller: { id: user.id, role: user.role } }, "payment", "fixture-ref", { provider });
    let count = 0;
    let observed: number | undefined;
    const stub = new MockPaymentProvider();
    stub.verifyPayment = async (input) => {
      count++;
      assert.equal(input.amount, 10_500);
      assert.equal(input.gatewayRef, "fixture-ref");
      assert.equal(input.attemptId, "payment");
      return { success: true, message: "synthetic", paidAmount: observed };
    };
    paymentGatewayService.setProviderForTesting(stub);
    const errorOf = (result: Awaited<ReturnType<typeof confirm>>) => result.ok ? null : result.error;
    assert.equal(errorOf(await confirm("zarinpal")), "PROVIDER_MISMATCH");
    assert.equal(count, 0);
    assert.equal(errorOf(await confirm("zibal")), "AMOUNT_UNVERIFIED");
    observed = 10_500.5;
    assert.equal(errorOf(await confirm("zibal")), "AMOUNT_UNVERIFIED");
    observed = 10_000;
    assert.equal(errorOf(await confirm("zibal")), "AMOUNT_MISMATCH");
    assert.equal((await db.select().from(schema.payments))[0].status, "created");
    assert.equal((await db.select().from(schema.transactions)).length, 0);
    assert.equal((await db.select().from(schema.ledgerEntries)).length, 0);
    observed = 10_500;
    const parallel = await Promise.all([confirm("zibal"), confirm("zibal")]);
    assert.ok(parallel.every((item) => item.ok), JSON.stringify(parallel));
    assert.equal(parallel.filter((item) => item.ok && item.idempotent).length, 1);
    assert.equal(count, 4);
    assert.equal((await db.select().from(schema.transactions)).length, 1);
    assert.equal((await db.select().from(schema.ledgerEntries)).length, 3, "capture posts customer, platform-fee and specialist-payable evidence exactly once");

    await db.insert(schema.requests).values({ id: "callback-request", clientId: "cp", userId: "client", categoryId: "category",
      title: "Callback fixture", description: "Callback fixture", status: "waiting_payment", selectedSpecialistId: "sp", selectedOfferId: "callback-offer" });
    await db.insert(schema.offers).values({ id: "callback-offer", requestId: "callback-request", specialistId: "sp", userId: "specialist",
      price: "10000", status: "accepted" });
    await db.insert(schema.payments).values({ id: "callback-payment", requestId: "callback-request", userId: "client",
      amount: "10000", commissionAmount: "1000", settlementAmount: "9000", customerFeeAmount: "500",
      specialistFeeAmount: "1000", platformFeeAmount: "1500", provider: "mock", gatewayRef: "callback-ref",
      amountMinor: 10000, currency: "TOMAN", status: "created" });
    let verifiedCallbackAmount: number | undefined;
    stub.parseCallback = async (payload) => ({ gatewayRef: String(payload.txn ?? ""), success: true });
    stub.verifyPayment = async () => ({ success: true, message: "fixture", paidAmount: verifiedCallbackAmount });
    const browserReturn = () => paymentCallback(new NextRequest(
      "https://fixture.invalid/api/payments/callback?provider=mock&txn=callback-ref&paymentId=callback-payment"));
    verifiedCallbackAmount = undefined;
    const unverifiedReturn = await browserReturn();
    assert.equal(unverifiedReturn.status, 307);
    assert.equal((await db.select().from(schema.payments).where(eq(schema.payments.id, "callback-payment")))[0].status, "created",
      "a success-looking browser callback does not change payment state without server verification");
    assert.equal((await db.select().from(schema.transactions).where(eq(schema.transactions.paymentId, "callback-payment"))).length, 0);
    verifiedCallbackAmount = 10500;
    const verifiedReturn = await browserReturn();
    assert.equal(verifiedReturn.status, 307);
    assert.equal(new URL(verifiedReturn.headers.get("location")!).searchParams.get("payment"), "success");
    assert.equal((await db.select().from(schema.payments).where(eq(schema.payments.id, "callback-payment")))[0].status, "paid");
    assert.equal((await db.select().from(schema.transactions).where(eq(schema.transactions.paymentId, "callback-payment"))).length, 1);
    const verifyCallsBeforeDuplicate = count;
    const duplicateReturn = await browserReturn();
    assert.equal(new URL(duplicateReturn.headers.get("location")!).searchParams.get("payment"), "success");
    assert.equal((await db.select().from(schema.transactions).where(eq(schema.transactions.paymentId, "callback-payment"))).length, 1,
      "duplicate provider callback cannot duplicate capture transaction");
    assert.equal(count, verifyCallsBeforeDuplicate, "idempotent callback does not query provider again after final capture");
    stub.parseCallback = async () => ({ gatewayRef: "", success: false, errorCode: "signature_invalid" });
    const badSignature = await paymentCallback(new NextRequest(
      "https://fixture.invalid/api/payments/callback?provider=mock&txn=callback-ref&paymentId=callback-payment"));
    assert.equal(badSignature.status, 400, "provider parser rejection stops callback before payment lookup or state changes");
    assert.equal((await db.select().from(schema.payments).where(eq(schema.payments.id, "callback-payment")))[0].status, "paid");

    for (const tag of ["0047_chat_history_indexes", "0048_chat_participant_state"]) {
      const statements = readFileSync(`drizzle/pending/${tag}.sql`, "utf8").split("--> statement-breakpoint");
      for (let pass = 0; pass < 2; pass++) for (const statement of statements) await pool.query(statement);
    }
    // Rollback retains personal state and existing records, not a destructive DROP.
    await pool.query(readFileSync("drizzle/pending/0048_chat_participant_state.down.sql", "utf8"));
    process.env.CHAT_PARTICIPANT_STATE = "true";
    const { POST: personal } = await import("../../src/app/api/chat/conversations/[id]/personal/route");
    const { POST: presence } = await import("../../src/app/api/chat/conversations/[id]/presence/route");
    const threadParams = { params: Promise.resolve({ id: "thread" }) };
    const act = (who: string, action: string, args: object = {}) => personal(requestBody("/api/chat/conversations/thread/personal", who, { action, ...args }), threadParams);
    const ping = (who: string, typing = false) => presence(requestBody("/api/chat/conversations/thread/presence", who, { visible: true, typing }), threadParams);
    const inboxData = async (who: string, suffix = "") => (await inbox(req(`/api/chat/conversations${suffix}`, who))).json();
    assert.equal((await act("outsider", "archive")).status, 404);
    assert.equal((await act("client", "remove-for-all")).status, 403);
    assert.equal((await act("client", "archive")).status, 200);
    const inThread = (x: { data: Array<{ id: string }> }) => x.data.some((c) => c.id === "thread");
    assert.equal(inThread(await inboxData("client")), false);
    assert.equal(inThread(await inboxData("specialist")), true);
    assert.equal(inThread(await inboxData("client", "?archived=1")), true);
    assert.equal((await inbox(req("/api/chat/conversations?conversation=thread", "support"))).status, 404);
    assert.equal(inThread(await inboxData("client", "?conversation=thread")), true);
    assert.equal((await act("client", "restore")).status, 200);
    assert.equal(inThread(await inboxData("client")), true);
    assert.equal((await act("client", "hide-message", { messageId: message.id })).status, 200);
    assert.equal((await chatDownload(req(message.attachmentUrl, "client"), { params })).status, 404);
    assert.equal((await chatDownload(req(message.attachmentUrl, "specialist"), { params })).status, 302);
    const rls = await pool.connect();
    try {
      await rls.query("BEGIN");
      await rls.query("SET LOCAL ROLE authenticated");
      await rls.query("SELECT set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: "client" })]);
      await rls.query("SAVEPOINT dependency_table_reads");
      await assert.rejects(rls.query("SELECT * FROM public.conversations"), (error: { code?: string }) => error.code === "42501");
      await rls.query("ROLLBACK TO SAVEPOINT dependency_table_reads");
      await assert.rejects(rls.query("SELECT * FROM public.specialist_profiles"), (error: { code?: string }) => error.code === "42501");
      await rls.query("ROLLBACK TO SAVEPOINT dependency_table_reads");
      for (const [sub, expected] of [["client", 0], ["specialist", 1], ["support", 0]]) {
        await rls.query("SELECT set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub })]);
        assert.equal((await rls.query("SELECT id FROM messages WHERE id = $1", [message.id])).rowCount, expected);
      }
      await rls.query("RESET ROLE");
      await rls.query("UPDATE users SET suspended_at = now() WHERE id = 'specialist'");
      await rls.query("SET LOCAL ROLE authenticated");
      await rls.query("SELECT set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: "specialist" })]);
      assert.equal((await rls.query("SELECT id FROM messages WHERE id = $1", [message.id])).rowCount, 0, "suspension applies to message RLS, not only REST");
      await rls.query("RESET ROLE");
      await rls.query("UPDATE users SET suspended_at = NULL WHERE id = 'specialist'");
      await rls.query("UPDATE users SET role = 'support_agent' WHERE id = 'specialist'");
      await rls.query("SET LOCAL ROLE authenticated");
      await rls.query("SELECT set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: "specialist" })]);
      assert.equal((await rls.query("SELECT id FROM messages WHERE id = $1", [message.id])).rowCount, 0,
        "a retained specialist profile cannot give a staff role access to a former specialist thread");
    } finally { await rls.query("ROLLBACK"); rls.release(); }
    assert.equal((await act("client", "hide-history")).status, 200);
    assert.equal((await (await history("client")).json()).data.length, 0);
    assert.equal((await (await history("specialist")).json()).data.length, 50);
    const newMessage = await send("specialist", { content: "after personal cutoff" });
    assert.equal(newMessage.status, 200);
    const { data: acknowledged } = await newMessage.json();
    const receipt = async () => (await (await history("specialist")).json()).data.find((row: { id: string }) => row.id === acknowledged.id);
    const ack = (who: string, action?: string) => chatRead(req("/api/chat/messages", who, { method: "PATCH",
      body: JSON.stringify({ conversationId: "thread", messageIds: [acknowledged.id], action }) }));
    assert.equal((await (await history("client")).json()).data[0].content, "after personal cutoff");
    assert.equal((await receipt()).deliveredAt, null, "GET does not acknowledge delivery");
    assert.equal((await ack("outsider", "delivered")).status, 404);
    assert.equal((await (await ack("specialist", "delivered")).json()).data.updated, 0);
    cookies.clientDevice = `karixo_session=${(await createSession({ userId: "client" })).token}`;
    const acknowledgments = await Promise.all([ack("client", "delivered"), ack("clientDevice", "delivered")]);
    const updates = await Promise.all(acknowledgments.map(async (response) => (await response.json()).data.updated));
    assert.deepEqual(updates.sort(), [0, 1]);
    const firstDelivery = (await receipt()).deliveredAt;
    assert.match(firstDelivery, /\.\d{6}Z$/);
    assert.equal((await receipt()).readAt, null);
    assert.equal((await (await ack("clientDevice")).json()).data.updated, 1);
    assert.ok((await receipt()).readAt);
    assert.equal((await receipt()).deliveredAt, firstDelivery);
    await pool.query("UPDATE conversations SET last_message_preview = 'synthetic-hidden-preview', last_message_at = clock_timestamp() + interval '1 hour' WHERE id = 'thread'");
    assert.equal((await act("client", "archive")).status, 200);
    process.env.CHAT_PRIVACY_FILTERS = "false";
    process.env.CHAT_PARTICIPANT_STATE = "false";
    const archivedAfterPause = await inboxData("client", "?archived=1");
    assert.equal(archivedAfterPause.personalState, false);
    assert.equal(archivedAfterPause.personalPrivacy, true);
    assert.equal(archivedAfterPause.data.find((row: { id: string }) => row.id === "thread").lastMessagePreview, "after personal cutoff");
    assert.equal(inThread(await inboxData("client")), false);
    assert.equal((await (await history("client")).json()).data.length, 1);
    assert.equal((await chatDownload(req(message.attachmentUrl, "client"), { params })).status, 404);
    assert.equal((await act("client", "archive")).status, 503);
    process.env.CHAT_PARTICIPANT_STATE = "true";
    assert.equal((await act("client", "restore")).status, 200);
    assert.equal((await ping("outsider")).status, 404);
    assert.deepEqual((await (await ping("client")).json()).data, { sharing: false, online: false, typing: false, lastSeenAt: null });
    assert.equal((await act("client", "share-presence", { enabled: true })).status, 200);
    assert.equal((await act("specialist", "share-presence", { enabled: true })).status, 200);
    assert.equal((await (await ping("client", true)).json()).data.online, false, "never show the caller's own lease");
    assert.equal((await (await ping("specialist", true)).json()).data.typing, true);
    assert.equal((await (await ping("client")).json()).data.online, true);
    await pool.query("UPDATE chat_presence_leases SET seen_at = clock_timestamp() - interval '1 minute', typing_at = null");
    const expired = (await (await ping("client")).json()).data;
    assert.equal(expired.online, false);
    assert.equal(expired.typing, false);
    assert.notEqual(expired.lastSeenAt, null);
    assert.equal((await act("specialist", "share-presence", { enabled: false })).status, 200);
    assert.equal((await (await ping("client")).json()).data.lastSeenAt, null);
    const crossOrigin = await chatSend(req("/api/chat/messages", "client", {
      method: "POST", headers: { origin: "https://untrusted.invalid", "sec-fetch-site": "cross-site" },
      body: JSON.stringify({ conversationId: "thread", content: "synthetic" }),
    }));
    assert.equal(crossOrigin.status, 403);

    await pool.query(`INSERT INTO conversations(id, customer_id, specialist_id, updated_at)
      SELECT 'load-thread-' || i, 'client', 'sp', '2020-01-01 00:00:00.123456+00'::timestamptz FROM generate_series(1,65) i`);
    await pool.query(`INSERT INTO messages (conversation_id,sender_id,content,created_at)
      SELECT 'thread', 'client', 'synthetic capacity', now() - interval '10 years' FROM generate_series(1,20000)`);
    const seenThreads = new Set<string>();
    let cursor: string | null = null;
    do {
      const page = await inboxData("client", cursor ? `?before=${encodeURIComponent(cursor)}` : "");
      assert.ok(page.data.length <= 30);
      for (const row of page.data) { assert.equal(seenThreads.has(row.id), false); seenThreads.add(row.id); }
      cursor = page.nextCursor;
    } while (cursor);
    assert.equal(seenThreads.size, 67);
    const samples = await Promise.all(Array.from({ length: 24 }, async () => {
      const start = performance.now();
      const result = await history("specialist");
      assert.equal(result.status, 200);
      assert.equal((await result.json()).data.length, 50);
      return performance.now() - start;
    }));
    samples.sort((a, b) => a - b);
    t.diagnostic(`local socket history: 24 concurrent / 20,000 added rows; p95=${samples[22].toFixed(1)}ms (route handlers, not HTTP/WSS)`);
    const bytes = (await pool.query("SELECT count(*)::int AS total FROM messages WHERE conversation_id = 'thread'")).rows[0].total;
    assert.equal(bytes, 20068, "archive/hide operations did not remove stored messages");
    const registeredFiles = (await pool.query("SELECT count(*)::int AS total FROM stored_files")).rows[0].total;
    const writesBeforeRegistrationFailure = calls.length;
    await pool.query("ALTER TABLE stored_files ADD CONSTRAINT fixture_registration_failure CHECK (byte_size <> 101)");
    try {
      const failedRegistration = await uploadFile("client", "chat", 101);
      assert.equal(failedRegistration.status, 503);
      assert.equal((await failedRegistration.json()).error, "UPLOAD_OUTCOME_UNCONFIRMED");
      assert.equal(calls.length, writesBeforeRegistrationFailure + 2, "policy and a single object write, no destructive compensation");
      assert.equal((await pool.query("SELECT count(*)::int AS total FROM stored_files")).rows[0].total, registeredFiles);
    } finally { await pool.query("ALTER TABLE stored_files DROP CONSTRAINT fixture_registration_failure"); }
    await pool.query(readFileSync("drizzle/pending/0049_chat_upload_reservations.down.sql", "utf8"));
    assert.equal(await reservationBytes(), 201, "rollback and failed metadata conversion preserve the uncertain bytes");
    process.env.CHAT_MINIO_ENDPOINT = minioOrigin;
    process.env.CHAT_MINIO_BUCKET = "sealed-chat";
    process.env.CHAT_MINIO_ACCESS_KEY = "fixture";
    process.env.CHAT_MINIO_SECRET_KEY = "fixture";
    process.env.CHAT_MINIO_UPLOADS = "true";
    const minioUpload = await uploadFile("client", "chat");
    assert.equal(minioUpload.status, 200);
    const { data: minioFile } = await minioUpload.json();
    assert.equal(minioFile.key, undefined);
    const { data: minioMessage } = await (await send("client", { attachmentFileId: minioFile.id })).json();
    assert.ok(minioMessage.attachmentUrl);
    process.env.CHAT_MINIO_UPLOADS = "false";
    const downloadParams = { params: Promise.resolve({ id: minioMessage.id }) };
    assert.equal((await chatDownload(req(minioMessage.attachmentUrl, "support"), downloadParams)).status, 404);
    const signedMinio = await chatDownload(req(minioMessage.attachmentUrl, "specialist"), downloadParams);
    assert.equal(signedMinio.status, 302);
    const signedLocation = new URL(signedMinio.headers.get("location")!);
    assert.equal(signedLocation.origin, minioOrigin);
    assert.equal(signedLocation.pathname, minioObject);
    assert.equal(signedLocation.searchParams.get("X-Amz-Expires"), "60");
    const oldDownload = await chatDownload(req(message.attachmentUrl, "specialist"), { params });
    assert.equal(new URL(oldDownload.headers.get("location")!).origin, origin);

  } finally {
    paymentGatewayService.setProviderForTesting(null);
    await pool.end();
  }
});
