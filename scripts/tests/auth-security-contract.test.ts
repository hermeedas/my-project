import assert from "node:assert/strict";
import { test } from "node:test";
import { apiService } from "../../src/core/services/apiService";
import { authService } from "../../src/core/services/authService";

const envelope = <T>(data: T) => ({ success: true, data: { success: true, data }, status: 200 });

// Exercise the client contract without generating actual recovery codes or
// sending a request. The built-app browser suite covers the live ceremony.
test("security client unwraps session arrays and security-state payloads", async (t) => {
  const session = {
    id: "synthetic-session", createdAt: "2026-11-18T00:00:00Z", lastUsedAt: "2026-11-18T00:00:00Z",
    expiresAt: "2026-11-19T00:00:00Z", revokedAt: null, ipAddress: null, userAgent: null, isCurrent: true,
  };
  t.mock.method(apiService, "get", async (endpoint: string) => {
    switch (endpoint) {
      case "/auth/sessions": return envelope([session]);
      case "/auth/recovery/generate": return envelope({ activeCount: 3 });
      case "/auth/stepup/status": return envelope({ fresh: true, method: "webauthn", expiresAt: session.expiresAt });
      default: throw new Error(`Unexpected fixture request: ${endpoint}`);
    }
  });
  assert.deepEqual((await authService.listSessions()).sessions, [session]);
  assert.equal((await authService.getRecoveryCodesStatus()).activeCount, 3);
  const status = await authService.getStepUpStatus();
  assert.equal(status.fresh, true);
  assert.equal(status.method, "webauthn");
  assert.equal(status.expiresAt, session.expiresAt);
});

test("security client reads one-time enrollment results and preserves HTTP errors", async (t) => {
  t.mock.method(apiService, "post", async (endpoint: string) => {
    switch (endpoint) {
      case "/auth/recovery/generate": return envelope({ codes: ["synthetic-code"] });
      case "/auth/totp/enroll": return envelope({ secret: "synthetic-secret", otpauthUrl: "synthetic-uri" });
      case "/auth/stepup/webauthn/options": return { success: false, status: 403, error: "FORBIDDEN", message: "Test denial" };
      default: throw new Error(`Unexpected fixture request: ${endpoint}`);
    }
  });
  assert.deepEqual((await authService.generateRecoveryCodes()).codes, ["synthetic-code"]);
  const totp = await authService.enrollTotp();
  assert.equal(totp.secret, "synthetic-secret");
  assert.equal(totp.otpauthUrl, "synthetic-uri");
  const denied = await authService.beginStepUpWebAuthn();
  assert.equal(denied.success, false);
  assert.equal(denied.options, undefined);
  assert.equal(denied.message, "Test denial");
});
