import { strict as assert } from "node:assert";
import { test } from "node:test";
import { MinioChatProvider, MINIO_CHAT_PREFIX } from "../../src/services/storage/minio-chat";

const endpoint = "https://isolated-objects.invalid";
const key = `${MINIO_CHAT_PREFIX}${"0".repeat(32)}.pdf`;
const env = { CHAT_MINIO_ENDPOINT: endpoint, CHAT_MINIO_BUCKET: "private-chat", CHAT_MINIO_ACCESS_KEY: "fixture-key", CHAT_MINIO_SECRET_KEY: "fixture-secret" };
const upload = { key, bucket: "documents", public: false, contentType: "application/pdf", data: Buffer.from("%PDF local fixture") };

test("MinIO adapter refuses policies, checks existence, and signs private registered paths only", async (t) => {
  const seen: string[] = [];
  let policy: "absent" | "present" | "missing-bucket" = "present";
  let object = 404;
  t.mock.method(globalThis, "fetch", async (req: Request) => {
    const url = new URL(req.url);
    assert.equal(url.origin, endpoint);
    assert.equal(req.redirect, "error");
    assert.match(req.headers.get("authorization") ?? "", /^AWS4-HMAC-SHA256 Credential=fixture-key\//);
    seen.push(`${req.method} ${url.pathname}${url.search}`);
    if (url.search === "?policy") {
      assert.equal(url.pathname, "/private-chat");
      if (policy === "present") return Response.json({ Statement: [] });
      return new Response(`<Error><Code>${policy === "absent" ? "NoSuchBucketPolicy" : "NoSuchBucket"}</Code></Error>`, { status: 404 });
    }
    assert.equal(url.pathname, `/private-chat/${key}`);
    if (req.method === "HEAD") return new Response(null, { status: object });
    assert.equal(req.method, "PUT");
    assert.equal(req.headers.get("if-none-match"), "*");
    assert.match(req.headers.get("content-disposition") ?? "", /^attachment/);
    assert.equal(await req.text(), "%PDF local fixture");
    object = 200;
    return new Response(null, { status: 200 });
  });
  const adapter = new MinioChatProvider(env);
  assert.equal((await adapter.upload({ ...upload, public: true })).errorCode, "invalid_file");
  assert.equal((await new MinioChatProvider({ ...env, CHAT_MINIO_ENDPOINT: "http://objects.invalid" }).upload(upload)).errorCode, "provider_unavailable");
  assert.equal(seen.length, 0);
  assert.equal((await adapter.upload(upload)).errorCode, "permission_denied");
  policy = "missing-bucket";
  assert.equal((await adapter.upload(upload)).errorCode, "permission_denied");
  assert.equal(seen.length, 2);
  policy = "absent";
  assert.equal(await adapter.getSignedUrl(key, 60, "documents"), null, "no presign for absent object");
  assert.equal((await adapter.upload(upload)).success, true);
  assert.equal(await adapter.getSignedUrl(key, 61, "documents"), null);
  assert.equal(await adapter.getSignedUrl("chat/untrusted.pdf", 60, "documents"), null);
  const signed = await adapter.getSignedUrl(key, 60, "documents");
  assert.ok(signed);
  const url = new URL(signed);
  assert.equal(url.origin, endpoint);
  assert.equal(url.pathname, `/private-chat/${key}`);
  assert.equal(url.searchParams.get("X-Amz-Expires"), "60");
  assert.match(url.searchParams.get("X-Amz-Signature") ?? "", /^[a-f0-9]{64}$/);
  assert.equal(adapter.getPublicUrl(), null);
  assert.equal((await adapter.delete()).success, false);
  assert.equal(seen.filter((call) => call.startsWith("PUT")).length, 1);
});
