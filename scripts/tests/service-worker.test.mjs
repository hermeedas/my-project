import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { runInNewContext } from "node:vm";

test("install worker leaves API calls and mutations in the browser's network stack", () => {
  const listeners = new Map();
  const calls = [];
  const origin = "https://test.invalid";
  runInNewContext(readFileSync(new URL("../../public/sw.js", import.meta.url), "utf8"), {
    URL,
    self: { location: { origin }, addEventListener: (key, cb) => listeners.set(key, cb) },
    fetch: (req) => { calls.push(req); return Promise.resolve("ok"); },
  });
  assert.ok(listeners.has("install"));
  assert.ok(listeners.has("activate"));
  const replies = [];
  const observe = (request) => listeners.get("fetch")({ request, respondWith: (response) => replies.push(response) });
  observe({ method: "POST", mode: "cors", url: `${origin}/api/auth/logout` });
  observe({ method: "GET", mode: "cors", url: `${origin}/api/auth/session` });
  observe({ method: "GET", mode: "navigate", url: "https://foreign.invalid/profile" });
  assert.equal(replies.length, 0);
  const navigation = { method: "GET", mode: "navigate", url: `${origin}/profile` };
  observe(navigation);
  assert.deepEqual(calls, [navigation]);
  assert.equal(replies.length, 1);
});
