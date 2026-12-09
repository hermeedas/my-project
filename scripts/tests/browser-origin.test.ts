import assert from "node:assert/strict";
import test from "node:test";
import { NextRequest } from "next/server";
import { allowsBrowserMutation } from "../../src/app/api/_lib/request-origin";
import { isSameOriginKivMutation } from "../../src/core/kiv/request-security";

test("deployed browser mutations use configured origins, never attacker-controlled request hosts", () => {
  const env = process.env as Record<string, string | undefined>;
  const keys = ["NODE_ENV", "CONTEXT", "NEXT_PUBLIC_SITE_URL", "WEB_AUTHN_ORIGIN"];
  const previous = Object.fromEntries(keys.map((key) => [key, env[key]]));
  const request = (url: string, origin?: string, fetchSite?: string) => new NextRequest(url, {
    method: "POST", headers: {
      ...(origin ? { origin } : {}), ...(fetchSite ? { "sec-fetch-site": fetchSite } : {}),
      "x-forwarded-host": "attacker.example",
    },
  });
  try {
    env.NODE_ENV = "production";
    env.CONTEXT = "production";
    env.NEXT_PUBLIC_SITE_URL = "https://app.example.invalid/";
    delete env.WEB_AUTHN_ORIGIN;
    const valid = request("http://internal:8080/api", "https://app.example.invalid", "same-origin");
    const hostile = request("https://attacker.example/api", "https://attacker.example", "same-origin");
    assert.equal(allowsBrowserMutation(valid), true);
    assert.equal(isSameOriginKivMutation(valid), true);
    assert.equal(allowsBrowserMutation(hostile), false);
    assert.equal(isSameOriginKivMutation(hostile), false);
    assert.equal(allowsBrowserMutation(request("https://app.example.invalid/api", "https://app.example.invalid", "same-site")), false);
    assert.equal(isSameOriginKivMutation(request("https://app.example.invalid/api", "https://app.example.invalid", "same-site")), false);
    assert.equal(allowsBrowserMutation(request("https://app.example.invalid/api")), true); // non-browser client
    assert.equal(isSameOriginKivMutation(request("https://app.example.invalid/api")), false);
    env.WEB_AUTHN_ORIGIN = "https://other.example.invalid";
    assert.equal(allowsBrowserMutation(valid), false);
    assert.equal(isSameOriginKivMutation(valid), false);
    delete env.WEB_AUTHN_ORIGIN;
    delete env.NEXT_PUBLIC_SITE_URL;
    assert.equal(allowsBrowserMutation(hostile), false);
    assert.equal(isSameOriginKivMutation(hostile), false);

    env.CONTEXT = "deploy-preview";
    assert.equal(allowsBrowserMutation(hostile), false);
    assert.equal(isSameOriginKivMutation(hostile), false);
    env.WEB_AUTHN_ORIGIN = "http://localhost:3100";
    const local = request("http://localhost:3100/api", "http://localhost:3100", "same-origin");
    assert.equal(allowsBrowserMutation(local), true);
    assert.equal(isSameOriginKivMutation(local), true);
    assert.equal(allowsBrowserMutation(hostile), false);

    env.NODE_ENV = "test";
    delete env.CONTEXT;
    delete env.WEB_AUTHN_ORIGIN;
    assert.equal(allowsBrowserMutation(local), true);
    assert.equal(isSameOriginKivMutation(local), true);
  } finally {
    for (const key of keys) {
      if (previous[key] === undefined) delete env[key];
      else env[key] = previous[key];
    }
  }
});
