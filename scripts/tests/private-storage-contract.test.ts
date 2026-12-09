import assert from "node:assert/strict";
import test from "node:test";
import { bucketForFolder, SupabaseStorageProvider } from "../../src/services/storage/storage-provider";

const origin = "https://storage.invalid";
const provider = new SupabaseStorageProvider({ url: origin, serviceRoleKey: "synthetic-key" });
const path = "/object/sign/documents/chat/test.pdf?token=synthetic";

test("chat uses the private documents bucket but requests preserve their legacy mapping", () => {
  assert.equal(bucketForFolder(" CHAT "), "documents");
  assert.equal(bucketForFolder("requests"), "attachments");
  assert.equal(bucketForFolder("constructor"), "attachments");
  assert.equal(provider.getPublicUrl("chat/test.pdf"), null);
});

test("private upload never sends bytes to a public, unknown or inaccessible bucket", async (t) => {
  const calls: string[] = [];
  let bucketResponse = () => Response.json({ id: "documents", public: true });
  t.mock.method(globalThis, "fetch", async (url: string, init?: RequestInit) => {
    calls.push(`${init?.method ?? "GET"} ${url}`);
    return init?.method === "POST" ? Response.json({}) : bucketResponse();
  });
  const upload = () => provider.upload({ key: "chat/test.pdf", public: false, data: new Uint8Array([1]) });
  for (const response of [Response.json({ id: "documents", public: true }), Response.json({ id: "wrong", public: false }), Response.json({}, { status: 403 }), Response.json({ id: "documents" })]) {
    bucketResponse = () => response;
    assert.equal((await upload()).success, false);
  }
  assert.equal(calls.filter((call) => call.startsWith("POST")).length, 0);
  bucketResponse = () => Response.json({ id: "documents", public: false });
  const result = await upload();
  assert.equal(result.success, true);
  assert.equal(result.publicUrl, undefined);
  assert.equal(calls.at(-1), `POST ${origin}/storage/v1/object/documents/chat/test.pdf`);
});

test("signed download resolves Supabase's relative path without trusting an alternate origin or object", async (t) => {
  let signed = path;
  let publicBucket = false;
  t.mock.method(globalThis, "fetch", async (_url: string, init?: RequestInit) => init?.method === "POST"
    ? Response.json({ signedURL: signed }) : Response.json({ id: "documents", public: publicBucket }));
  const mint = () => provider.getSignedUrl("chat/test.pdf", 60, "documents");
  assert.equal(await mint(), `${origin}/storage/v1${path}`);
  signed = `${origin}/storage/v1${path}`;
  assert.equal(await mint(), signed);
  for (signed of [`https://different.invalid/storage/v1${path}`, `//storage.invalid/storage/v1${path}`,
    "/object/sign/documents/chat/other.pdf?token=synthetic", "/object/sign/documents/chat/test.pdf", `${path}#fragment`]) {
    assert.equal(await mint(), null);
  }
  signed = path;
  publicBucket = true;
  assert.equal(await mint(), null);
});

test("storage aborts one shared deadline across policy lookup and object I/O, without retry", async (t) => {
  const bounded = new SupabaseStorageProvider({ url: origin, serviceRoleKey: "synthetic-key", timeoutMs: 50 });
  const signals: AbortSignal[] = [];
  // AbortSignal.timeout() does not itself keep the Node test event loop alive.
  const keepAlive = setInterval(() => {}, 1000);
  t.after(() => clearInterval(keepAlive));
  t.mock.method(globalThis, "fetch", async (_url: string, init?: RequestInit) => {
    assert.equal(init?.redirect, "error");
    assert.equal(init?.cache, "no-store");
    assert.ok(init.signal);
    signals.push(init.signal);
    if (!init.method) return Response.json({ id: "documents", public: false });
    init.signal.throwIfAborted();
    return new Promise<Response>((_, reject) => init.signal!.addEventListener("abort", () => reject(init.signal!.reason), { once: true }));
  });
  const saved = await bounded.upload({ key: "chat/test.pdf", public: false, data: new Uint8Array([1]) });
  assert.equal(saved.errorCode, "provider_timeout");
  assert.equal(signals.length, 2);
  assert.equal(signals[0], signals[1]);
  assert.equal(await bounded.getSignedUrl("chat/test.pdf", 60), null);
  assert.equal(signals.length, 4);
  assert.equal(signals[2], signals[3]);
  assert.equal((await bounded.delete("chat/test.pdf")).errorCode, "provider_timeout");
  assert.equal(signals.length, 5);
});

test("invalid origin, key and expiry fail without fetch; public URL uses wire encoding exactly once", async (t) => {
  const calls: string[] = [];
  t.mock.method(globalThis, "fetch", async (url: string) => { calls.push(url); return Response.json({}); });
  for (const url of ["http://storage.invalid", "https://storage.invalid/sub", "https://storage.invalid/?query=bad", "https://x@storage.invalid"]) {
    const invalid = new SupabaseStorageProvider({ url, serviceRoleKey: "synthetic-key" });
    assert.equal((await invalid.upload({ key: "avatars/photo.jpg", data: new Uint8Array() })).errorCode, "provider_unavailable");
  }
  for (const key of ["chat/../test.pdf", "chat/./test.pdf", "/chat/test.pdf", "chat//test.pdf", "chat/foo\\bar", "chat/foo\u0000bar"]) {
    assert.equal((await provider.upload({ key, data: new Uint8Array() })).errorCode, "invalid_file");
    assert.equal((await provider.delete(key)).errorCode, "invalid_file");
    assert.equal(await provider.getSignedUrl(key), null);
  }
  for (const ttl of [0, 3601, 4.5]) assert.equal(await provider.getSignedUrl("chat/test.pdf", ttl), null);
  assert.deepEqual(calls, []);
  const key = "avatars/آزمون #1%.jpg";
  const encoded = `avatars/${encodeURIComponent("آزمون #1%.jpg")}`;
  const result = await provider.upload({ key, public: true, data: new Uint8Array() });
  assert.equal(result.key, key);
  assert.equal(calls[0], `${origin}/storage/v1/object/avatars/${encoded}`);
  assert.equal(result.publicUrl, `${origin}/storage/v1/object/public/avatars/${encoded}`);
});


test("documents never accept an opt-out of bucket privacy verification", async (t) => {
  let lookups = 0;
  t.mock.method(globalThis, "fetch", async (url: string, init?: RequestInit) => {
    assert.equal(url, `${origin}/storage/v1/bucket/documents`);
    assert.equal(init?.body, undefined);
    lookups++;
    return Response.json({ id: "documents", public: true });
  });
  for (const policy of [undefined, true]) {
    const result = await provider.upload({ key: "chat/sample.pdf", public: policy, data: new Uint8Array([1]) });
    assert.equal(result.errorCode, "permission_denied");
  }
  assert.equal(await provider.getSignedUrl("chat/sample.pdf", 60), null);
  assert.equal(lookups, 3);
});

test("a failed object write is not replayed or treated as a confirmed rejection", async (t) => {
  let writes = 0;
  let mode: "reset" | "server" | "denied" = "reset";
  t.mock.method(globalThis, "fetch", async (_url: string, init?: RequestInit) => {
    if (!init?.method) return Response.json({ id: "documents", public: false });
    writes++;
    assert.equal(init.method, "POST");
    assert.equal(new Headers(init.headers).has("x-upsert"), false, "uploads create a new object, never overwrite one");
    if (mode === "reset") throw new TypeError("fixture connection lost after submission");
    return Response.json({}, { status: mode === "server" ? 502 : 403 });
  });
  const save = () => provider.upload({ key: "chat/test.pdf", public: false, data: new Uint8Array([1]) });
  assert.equal((await save()).errorCode, "provider_timeout");
  mode = "server";
  assert.equal((await save()).errorCode, "provider_timeout");
  mode = "denied";
  assert.equal((await save()).errorCode, "permission_denied");
  assert.equal(writes, 3);
});
