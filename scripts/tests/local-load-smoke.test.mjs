import assert from "node:assert/strict";
import test from "node:test";
import { localLoadSmoke } from "../local-load-smoke.mjs";

const url = "http://127.0.0.1:3100";
const response = (path) => path.endsWith("/health") ? Response.json({ ok: true }) : Response.json({ success: true, data: [1] });

test("validates app responses, no redirects, and doesn't claim staging capacity", async () => {
  const seen = [];
  const report = await localLoadSmoke({ url, rps: 2, seconds: 1 }, async (path, opts) => {
    seen.push(path);
    assert.equal(opts.redirect, "manual");
    assert.ok(opts.signal instanceof AbortSignal);
    return response(path);
  });
  assert.equal(report.smokePassed, true);
  assert.equal(report.stagingCapacityVerified, false);
  assert.equal(seen.length, 4); // 2 preflights + 2 timed samples
  assert.deepEqual(report.routes.map((r) => r.success), [1, 1]);
});

test("wrong app, external target, and excess rates fail before sampling", async () => {
  for (const target of ["http://example.com:3100", "http://127.0.0.1.nip.io:3100", `${url}/api/health`, "http://localhost:3100", `https://127.0.0.1:3100`]) {
    await assert.rejects(localLoadSmoke({ url: target }, () => assert.fail("no request!")), /LOOPBACK_REQUIRED/);
  }
  await assert.rejects(localLoadSmoke({ url, rps: 61 }, () => assert.fail("no request!")), /BOUNDS_INVALID/);
  await assert.rejects(localLoadSmoke({ url }, async () => Response.redirect("https://example.com")), /PREFLIGHT_READINESS/);
  await assert.rejects(localLoadSmoke({ url }, async () => Response.json({ ok: false })), /PREFLIGHT_READINESS/);
});

test("errors in timed requests cannot pass the smoke", async () => {
  let count = 0;
  const report = await localLoadSmoke({ url, rps: 2, seconds: 1 }, async (path) => ++count <= 2 ? response(path) : Response.json({}, { status: 429 }));
  assert.equal(report.smokePassed, false);
  assert.deepEqual(report.routes.map((r) => r.failed), [{ throttled: 1 }, { throttled: 1 }]);
});
