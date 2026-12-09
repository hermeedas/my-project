import assert from "node:assert/strict";
import test from "node:test";
import { MELIPAYAMAK_ENDPOINT, MelipayamakProvider } from "../../src/services/otp/melipayamak-provider";

test("SMS credentials and OTPs cannot use remote plaintext or follow redirects", async () => {
  const env = process.env as Record<string, string | undefined>;
  const keys = ["NODE_ENV", "CONTEXT"];
  const previous = Object.fromEntries(keys.map((key) => [key, env[key]]));
  const originalFetch = globalThis.fetch;
  const calls: { url: string; options?: RequestInit }[] = [];
  globalThis.fetch = async (url, options) => {
    calls.push({ url: String(url), options });
    return Response.json({ RetStatus: 1, Value: "1234567890123456" });
  };
  const send = (endpoint: string, strict = false) =>
    new MelipayamakProvider({ username: "fixture", password: "fixture", patternId: 1, endpoint })
      .sendOTP("09123456789", "654321", strict);
  try {
    env.NODE_ENV = "production";
    env.CONTEXT = "production";
    for (const endpoint of ["http://attacker.invalid/send", "http://127.0.0.1/send", "https://user:password@provider.invalid/send", "https://provider.invalid/send#fragment", "not-a-url"]) {
      assert.equal((await send(endpoint)).success, false);
    }
    assert.equal(calls.length, 0);
    assert.equal((await send("https://trusted-provider.invalid/send")).success, true);
    assert.equal(calls[0].options?.redirect, "error");
    assert.ok(calls[0].options?.signal instanceof AbortSignal);
    assert.equal((await send("http://attacker.invalid/send", true)).success, true);
    assert.equal(calls[1].url, MELIPAYAMAK_ENDPOINT);
    assert.equal(calls[1].options?.redirect, "error");

    env.CONTEXT = "deploy-preview";
    assert.equal((await send("http://attacker.invalid/send")).success, false);
    assert.equal((await send("http://127.0.0.1:39876/send")).success, true);
    assert.equal(calls[2].url, "http://127.0.0.1:39876/send");
  } finally {
    globalThis.fetch = originalFetch;
    for (const key of keys) {
      if (previous[key] === undefined) delete env[key];
      else env[key] = previous[key];
    }
  }
});
