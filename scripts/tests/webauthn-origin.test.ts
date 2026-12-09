import assert from "node:assert/strict";
import test from "node:test";

test("production WebAuthn never trusts a request-derived host", async () => {
  const env = process.env as Record<string, string | undefined>;
  const keys = ["DATABASE_URL", "NODE_ENV", "CONTEXT", "WEB_AUTHN_ORIGIN", "WEB_AUTHN_RP_ID", "WEB_AUTHN_RP_NAME", "NEXT_PUBLIC_SITE_URL"];
  const previous = Object.fromEntries(keys.map((key) => [key, env[key]]));
  try {
    // Importing the service creates a lazy pool but makes no connection.
    env.NODE_ENV = "test";
    env.DATABASE_URL = "postgresql://fixture@database.example.invalid/fixture";
    const { rpConfigForRequest } = await import("../../src/app/api/_lib/webauthn-rp");
    const hostileRequest = { nextUrl: new URL("https://attacker.example/path") } as never;

    env.NODE_ENV = "production";
    env.CONTEXT = "production";
    delete env.WEB_AUTHN_RP_NAME;
    env.NEXT_PUBLIC_SITE_URL = "https://app.example.invalid/";
    env.WEB_AUTHN_ORIGIN = "https://app.example.invalid";
    env.WEB_AUTHN_RP_ID = "example.invalid";
    assert.deepEqual(rpConfigForRequest(hostileRequest), {
      origin: "https://app.example.invalid", rpID: "example.invalid", rpName: "KARIXO",
    });

    delete env.WEB_AUTHN_ORIGIN;
    delete env.WEB_AUTHN_RP_ID;
    assert.equal(rpConfigForRequest(hostileRequest).origin, "https://app.example.invalid");
    assert.equal(rpConfigForRequest(hostileRequest).rpID, "app.example.invalid");

    delete env.NEXT_PUBLIC_SITE_URL;
    assert.throws(() => rpConfigForRequest(hostileRequest), /WEBAUTHN_ORIGIN/);
    env.NEXT_PUBLIC_SITE_URL = "https://app.example.invalid";
    for (const bad of ["http://app.example.invalid", "https://app.example.invalid/", "https://app.example.invalid/path", "https://attacker.example"]) {
      env.WEB_AUTHN_ORIGIN = bad;
      assert.throws(() => rpConfigForRequest(hostileRequest), /WEBAUTHN_ORIGIN/);
    }
    env.WEB_AUTHN_ORIGIN = "https://app.example.invalid";
    env.WEB_AUTHN_RP_ID = "attacker.example";
    assert.throws(() => rpConfigForRequest(hostileRequest), /WEBAUTHN_RP_ID/);

    // Public previews also require a configured origin, not a request host.
    env.CONTEXT = "deploy-preview";
    delete env.WEB_AUTHN_ORIGIN;
    delete env.WEB_AUTHN_RP_ID;
    delete env.NEXT_PUBLIC_SITE_URL;
    assert.throws(() => rpConfigForRequest(hostileRequest), /WEBAUTHN_ORIGIN/);
    env.NEXT_PUBLIC_SITE_URL = "https://preview.example.invalid";
    assert.equal(rpConfigForRequest(hostileRequest).origin, "https://preview.example.invalid");
    env.WEB_AUTHN_ORIGIN = "http://localhost:3100";
    assert.equal(rpConfigForRequest(hostileRequest).origin, "http://localhost:3100");

    // Only an undeployed checkout may derive the RP from the listener URL.
    env.NODE_ENV = "test";
    delete env.CONTEXT;
    delete env.WEB_AUTHN_ORIGIN;
    delete env.NEXT_PUBLIC_SITE_URL;
    assert.equal(rpConfigForRequest({ nextUrl: new URL("http://localhost:3100/path") } as never).origin, "http://localhost:3100");
  } finally {
    for (const key of keys) {
      if (previous[key] === undefined) delete env[key];
      else env[key] = previous[key];
    }
  }
});
