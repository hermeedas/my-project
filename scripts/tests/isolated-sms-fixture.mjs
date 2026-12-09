// Browser-test SMS endpoint. This process is never imported by the app and
// only listens on loopback after verifying the disposable acceptance harness.
// It acknowledges synthetic deliveries without storing or logging OTPs.
import assert from "node:assert/strict";
import { lstatSync, realpathSync } from "node:fs";
import { createServer } from "node:http";
import { dirname, join } from "node:path";

const PORT = 39876;
const file = process.env.KARIXO_E2E_PUBLIC_SESSIONS_FILE ?? "";
assert.equal(process.env.KARIXO_E2E_ISOLATED, "1");
assert.match(file, /^\/tmp\/karixo-qa\.[A-Za-z0-9]{8}\/public-sessions$/);
const root = dirname(file);
const socket = join(root, "sock");
assert.equal(process.env.DATABASE_URL, `postgresql://karixo_qa@localhost/postgres?host=${socket}`);
for (const key of ["CONTEXT", "KARIXO_MANAGED_RUNTIME"]) assert.equal(process.env[key], undefined);
for (const directory of [root, socket]) {
  const stat = lstatSync(directory);
  assert.ok(stat.isDirectory() && stat.uid === process.getuid?.() && (stat.mode & 0o077) === 0);
  assert.equal(realpathSync(directory), directory);
}
assert.ok(lstatSync(join(socket, ".s.PGSQL.5432")).isSocket());
const sessionFile = lstatSync(file);
assert.ok(sessionFile.isFile() && sessionFile.uid === process.getuid?.() && (sessionFile.mode & 0o077) === 0);
const secret = process.env.KARIXO_E2E_SMS_SECRET ?? "";
assert.match(secret, /^[a-f0-9]{64}$/);
assert.equal(process.env.MELIPAYAMAK_PASSWORD, secret);
assert.equal(process.env.MELIPAYAMAK_USERNAME, "isolated-browser-fixture");
assert.equal(process.env.MELIPAYAMAK_PATTERN_ID, "1");
assert.equal(process.env.MELIPAYAMAK_API_URL, `http://127.0.0.1:${PORT}/send`);

createServer(async (req, res) => {
  if (req.method === "GET" && req.url === "/health") {
    res.writeHead(204).end();
    return;
  }
  if (req.method !== "POST" || req.url !== "/send") {
    res.writeHead(404).end();
    return;
  }
  try {
    let body = "";
    for await (const chunk of req) {
      body += chunk.toString();
      if (body.length > 4096) {
        res.writeHead(413).end();
        return;
      }
    }
    const data = JSON.parse(body);
    if (data.username !== "isolated-browser-fixture" || data.password !== secret || data.bodyId !== 1 ||
        !/^09\d{9}$/.test(data.to) || !Array.isArray(data.text) || data.text.length !== 1 ||
        !/^[1-9]\d{5}$/.test(data.text[0])) {
      res.writeHead(400).end();
      return;
    }
    res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" });
    res.end(JSON.stringify({ RetStatus: 1, Value: "1234567890123456" }));
  } catch {
    res.writeHead(400).end();
  }
}).listen(PORT, "127.0.0.1");
