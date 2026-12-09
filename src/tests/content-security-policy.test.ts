import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createContentSecurityPolicy } from "@/core/security/content-security-policy";

test("production CSP uses the request nonce instead of unsafe-inline for scripts", () => {
  const policy = createContentSecurityPolicy("bm9uY2U=", { production: true, env: {} });
  const script = policy.split(";").find((directive) => directive.trim().startsWith("script-src")) ?? "";
  assert.match(script, /'nonce-bm9uY2U='/);
  assert.match(script, /'strict-dynamic'/);
  assert.doesNotMatch(script, /'unsafe-inline'/);
  assert.doesNotMatch(script, /'unsafe-eval'/);
  assert.match(policy, /style-src 'self' 'unsafe-inline'/);
  assert.match(policy, /upgrade-insecure-requests/);
});

test("CSP only allows strictly validated optional browser origins", () => {
  const policy = createContentSecurityPolicy("dGVzdC1ub25jZQ==", {
    production: true,
    env: {
      NEXT_PUBLIC_SENTRY_DSN: "https://public@example.ingest.sentry.io/123",
      NEXT_PUBLIC_KARIXO_S3_DIRECT_ORIGIN: "https://objects.example.ir",
      NEXT_PUBLIC_REALTIME_ENABLED: "true",
      NEXT_PUBLIC_SUPABASE_URL: "https://realtime.example.ir",
    },
  });
  assert.match(policy, /https:\/\/example\.ingest\.sentry\.io/);
  assert.match(policy, /https:\/\/objects\.example\.ir/);
  assert.match(policy, /wss:\/\/realtime\.example\.ir/);

  const hostile = createContentSecurityPolicy("dGVzdC1ub25jZQ==", {
    production: true,
    env: {
      NEXT_PUBLIC_SENTRY_DSN: "https://user:pass@attacker.example/123?x=1",
      NEXT_PUBLIC_KARIXO_S3_DIRECT_ORIGIN: "https://attacker.example/path",
      NEXT_PUBLIC_REALTIME_ENABLED: "true",
      NEXT_PUBLIC_SUPABASE_URL: "http://attacker.example",
    },
  });
  assert.doesNotMatch(hostile, /attacker\.example/);
});

test("development-only eval stays out of production; nonce plumbing covers root and page JSON-LD", () => {
  const development = createContentSecurityPolicy("bm9uY2U=", { production: false, env: {} });
  assert.match(development, /'unsafe-eval'/);
  const layout = readFileSync("src/app/layout.tsx", "utf8");
  const seo = readFileSync("src/components/seo/PageSeo.tsx", "utf8");
  const proxy = readFileSync("src/proxy.ts", "utf8");
  assert.match(layout, /headers\(\).*x-nonce/s);
  assert.match(layout, /nonce=\{nonce\}/);
  assert.match(seo, /headers\(\).*x-nonce/s);
  assert.match(seo, /nonce=\{nonce\}/);
  assert.match(proxy, /headers\.set\("Content-Security-Policy", policy\)/);
  assert.match(proxy, /matcher: \["\/\(\(\?!_next\/static\|_next\/image\|favicon\.ico\)\.\*\)"\]/);
});

test("invalid CSP nonce is rejected", () => {
  assert.throws(() => createContentSecurityPolicy("bad nonce", { production: true, env: {} }), /Invalid CSP nonce/);
});
