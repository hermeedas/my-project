// Internal companion to run-synthetic-recovery.sh. No input DSN or remote I/O.
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { createReadStream } from "node:fs";
import { copyFile, lstat, readFile, realpath, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { NextRequest } from "next/server";

const ORIGIN = "https://recovery-storage.invalid";
const OBJECT = "chat/0123456789abcdef0123456789abcdef.pdf";
const BYTES = Buffer.from("%PDF-1.4\nSynthetic Karixo recovery fixture\n%%EOF\n");
const TARGET = "karixo_before_synthetic_delete";
const USERS = ["fixture-customer", "fixture-specialist", "fixture-outsider"] as const;
const [customer, specialist, outsider] = USERS;
const ids = {
  thread: "synthetic-recovery-thread",
  profile: "synthetic-recovery-profile",
  attachment: "61ee27ea-a824-4e10-9831-6eb69f881750",
  message: "81ee27ea-a824-4e10-9831-6eb69f881751",
};

async function privateDirectory(path: string) {
  const info = await lstat(path);
  assert.equal(path, await realpath(path));
  assert.ok(info.isDirectory() && info.uid === process.getuid?.() && (info.mode & 0o077) === 0);
}

async function digest(path: string) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest("hex");
}

async function run() {
  assert.equal(process.argv.length, 4);
  const [, , phase, root] = process.argv;
  assert.match(root, /^\/tmp\/karixo-recovery\.[A-Za-z0-9]{8}$/);
  assert.ok(["seed", "damage", "manifest", "restore-object", "verify", "verify-late"].includes(phase));
  for (const name of Object.keys(process.env)) {
    assert.ok(["HOME", "PATH", "LC_ALL", "LD_LIBRARY_PATH"].includes(name), "Do not inherit DB or service configuration");
  }
  await privateDirectory(root);
  const savedObject = join(root, "bundle", "attachment.pdf");
  const sourceObject = join(root, "files", "attachment.pdf");
  const restoredObject = join(root, "restored-objects", "attachment.pdf");
  if (phase === "manifest") {
    const files = [];
    for (const path of ["base.tar", "wal.tar", "attachment.pdf"]) {
      const absolute = join(root, "bundle", path);
      files.push({ kind: path.endsWith(".tar") ? "database" : "object", path, bytes: (await stat(absolute)).size, sha256: await digest(absolute) });
    }
    const content = JSON.stringify({ version: 1, files });
    await writeFile(join(root, "manifest.json"), content, { flag: "wx" });
    console.log(createHash("sha256").update(content).digest("hex"));
    return;
  }
  if (phase === "restore-object") {
    await copyFile(savedObject, restoredObject);
    return;
  }
  const socket = join(root, phase === "verify" ? "dst-sock" : phase === "verify-late" ? "late-sock" : "src-sock");
  await privateDirectory(socket);
  assert.ok((await lstat(join(socket, ".s.PGSQL.5432"))).isSocket());
  process.env.DATABASE_URL = `postgresql://karixo_recovery@localhost/postgres?host=${encodeURIComponent(socket)}`;
  Object.assign(process.env, { NODE_ENV: "test", STORAGE_PROVIDER: "supabase", SUPABASE_URL: ORIGIN, SUPABASE_SERVICE_ROLE_KEY: "synthetic-only" });
  const { db, pool } = await import("../../src/db/index");
  try {
    const { rows: [identity] } = await pool.query(`SELECT current_user AS role, current_database() AS database,
      inet_server_addr() IS NULL AS unix, current_setting('listen_addresses') AS listen,
      current_setting('unix_socket_directories') AS socket`);
    assert.deepEqual(identity, { role: "karixo_recovery", database: "postgres", unix: true, listen: "", socket });
    const schema = await import("../../src/db/schema");
    const { eq } = await import("drizzle-orm");
    const { createSession } = await import("../../src/app/api/_lib/session-manager");
    async function archiveCurrentWal() {
      const { rows: [wal] } = await pool.query("SELECT pg_walfile_name(pg_current_wal_insert_lsn()) AS segment");
      assert.match(wal.segment, /^[0-9A-F]{24}$/);
      await pool.query("SELECT pg_switch_wal()");
      for (let i = 0; i < 100; i++) {
        const done = join(root, "source", "pg_wal", "archive_status", `${wal.segment}.done`);
        const marked = await lstat(done).then((s) => s.isFile(), () => false);
        if (marked && (await stat(join(root, "archive", wal.segment))).isFile()) return;
        await delay(100);
      }
      throw new Error("WAL segment was not archived");
    }
    if (phase === "seed") {
      assert.deepEqual(await db.select().from(schema.users), []);
      await db.transaction(async (tx) => {
        await tx.insert(schema.users).values(USERS.map((id, i) => ({ id, phone: `0000000000${i + 1}`, role: id === specialist ? "specialist" as const : "client" as const })));
        await tx.insert(schema.specialistProfiles).values({ id: ids.profile, userId: specialist });
        await tx.insert(schema.conversations).values({ id: ids.thread, customerId: customer, specialistId: ids.profile });
        await tx.insert(schema.storedFiles).values({ id: ids.attachment, ownerUserId: customer, bucket: "documents",
          objectKey: OBJECT, contentType: "application/pdf", folder: "chat", visibility: "private", byteSize: BYTES.length });
        await tx.insert(schema.messages).values({ id: ids.message, conversationId: ids.thread, senderId: customer,
          attachmentType: "application/pdf", attachmentUrl: `/api/files/${ids.attachment}` });
      });
      const cookies = Object.fromEntries(await Promise.all(USERS.map(async (id) => [id, (await createSession({ userId: id })).token])));
      const cookiePath = join(root, "synthetic-sessions.json");
      await writeFile(cookiePath, JSON.stringify(cookies), { flag: "wx" });
      await writeFile(sourceObject, BYTES, { flag: "wx" });
      await copyFile(sourceObject, savedObject);
      await pool.query("SELECT pg_create_restore_point($1)", [TARGET]);
      await archiveCurrentWal();
      return;
    }
    if (phase === "damage") {
      const removed = await db.delete(schema.messages).where(eq(schema.messages.id, ids.message)).returning({ id: schema.messages.id });
      assert.deepEqual(removed, [{ id: ids.message }]);
      const removedFile = await db.delete(schema.storedFiles).where(eq(schema.storedFiles.id, ids.attachment)).returning({ id: schema.storedFiles.id });
      assert.deepEqual(removedFile, [{ id: ids.attachment }]);
      await rm(sourceObject);
      assert.deepEqual(await db.select().from(schema.messages), []);
      await assert.rejects(lstat(sourceObject), { code: "ENOENT" });
      await pool.query("SELECT pg_create_restore_point('karixo_after_synthetic_delete')");
      await archiveCurrentWal();
      return;
    }
    for (let i = 0; i < 100; i++) {
      const { rows: [state] } = await pool.query("SELECT pg_is_in_recovery() AS recovering");
      if (!state.recovering) break;
      if (i === 99) throw new Error("Isolated restore did not promote");
      await delay(100);
    }
    const journal = JSON.parse(await readFile("drizzle/meta/_journal.json", "utf8")) as { entries: { tag: string }[] };
    const { rows: tags } = await pool.query("SELECT tag FROM public._karixo_migrations ORDER BY tag");
    assert.deepEqual(tags.map((row) => row.tag), journal.entries.map((entry) => entry.tag).sort());
    const fileRows = await db.select().from(schema.storedFiles).where(eq(schema.storedFiles.id, ids.attachment));
    const { GET } = await import("../../src/app/api/chat/attachments/[id]/route");
    const accessPath = `/api/chat/attachments/${ids.message}`;
    const cookies = JSON.parse(await readFile(join(root, "synthetic-sessions.json"), "utf8")) as Record<string, string>;
    function request(who?: string) {
      return GET(new NextRequest(`https://recovery-app.invalid${accessPath}`, { headers: who ? { cookie: `karixo_session=${cookies[who]}` } : {} }),
        { params: Promise.resolve({ id: ids.message }) });
    }
    // At both targets the artifact bytes exist on disk. At the later target,
    // stale bytes alone must not re-expose a deleted attachment.
    assert.deepEqual(await readFile(restoredObject), BYTES);
    if (phase === "verify-late") {
      assert.deepEqual(fileRows, []);
      assert.deepEqual(await db.select().from(schema.messages).where(eq(schema.messages.id, ids.message)), []);
      let attempts = 0;
      globalThis.fetch = async () => { attempts++; throw new Error("No network expected for a deleted attachment"); };
      assert.equal((await request(customer)).status, 404);
      assert.equal((await request(specialist)).status, 404);
      assert.equal(attempts, 0);
      return;
    }
    assert.equal(fileRows.length, 1);
    const [file] = fileRows;
    assert.deepEqual([file.ownerUserId, file.bucket, file.objectKey, file.visibility, file.byteSize], [customer, "documents", OBJECT, "private", BYTES.length]);
    let calls = 0;
    const signed = new Map<string, number>();
    let clock = 0;
    // Emulated object store (in-process); never fetches an actual URL.
    globalThis.fetch = async (input, opts) => {
      const url = new URL(String(input));
      assert.equal(url.origin, ORIGIN, "no external network allowed");
      calls++;
      if (url.pathname === "/storage/v1/bucket/documents") return Response.json({ id: "documents", public: false });
      if (url.pathname === `/storage/v1/object/public/documents/${OBJECT}`) return new Response(null, { status: 403 });
      if (url.pathname === `/storage/v1/object/sign/documents/${OBJECT}` && opts?.method === "POST") {
        const { expiresIn } = JSON.parse(String(opts.body));
        assert.equal(expiresIn, 60);
        if (!await lstat(restoredObject).then((s) => s.isFile(), () => false)) return new Response(null, { status: 404 });
        const token = randomUUID();
        signed.set(token, clock + expiresIn);
        return Response.json({ signedURL: `/object/sign/documents/${OBJECT}?token=${token}` });
      }
      const expiry = signed.get(url.searchParams.get("token") ?? "");
      if (url.pathname === `/storage/v1/object/sign/documents/${OBJECT}` && expiry !== undefined && clock < expiry) {
        return new Response(new Uint8Array(await readFile(restoredObject)));
      }
      return new Response(null, { status: 403 });
    };
    assert.equal((await request()).status, 401);
    assert.equal((await request(outsider)).status, 404);
    assert.equal(calls, 0, "authorization failures must not try to sign");
    for (const member of [customer, specialist]) {
      const response = await request(member);
      assert.equal(response.status, 302);
      assert.equal(response.headers.get("cache-control"), "private, no-store");
      const location = response.headers.get("location");
      assert.ok(location);
      const download = await fetch(location);
      assert.equal(download.status, 200);
      assert.deepEqual(Buffer.from(await download.arrayBuffer()), BYTES);
      clock += 60;
      assert.equal((await fetch(location)).status, 403);
    }
    assert.equal((await fetch(`${ORIGIN}/storage/v1/object/public/documents/${OBJECT}`)).status, 403);
    // Correct DB + incomplete object restore must not report a usable attachment.
    await rm(restoredObject);
    assert.equal((await request(customer)).status, 503);
    await copyFile(savedObject, restoredObject);
  } finally {
    await pool.end();
  }
}

run().catch((error) => { console.error(error); process.exitCode = 1; });
