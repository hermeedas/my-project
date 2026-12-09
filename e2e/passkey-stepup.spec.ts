import { test, expect } from "@playwright/test";
import { E2E_BASE_URL, fixtureIdentity, loginViaFixtureFresh } from "./helpers/isolated-auth";

// Run browser crypto (not a mocked response body) against the local RP and a
// software authenticator. Staff password login remains the primary entry.
test("local Chromium passkey registration and step-up sign a real assertion", async ({ browserName, page, playwright }) => {
  test.skip(browserName !== "chromium" || process.env.KARIXO_E2E_ISOLATED !== "1" || new URL(E2E_BASE_URL).hostname !== "localhost", "requires Chromium CDP and the local RP");
  const admin = await loginViaFixtureFresh(playwright, "admin");
  const client = await loginViaFixtureFresh(playwright, "client");
  expect((await client.post("/api/auth/webauthn/register/options")).status()).toBe(403);
  await page.context().addCookies((await admin.storageState()).cookies);
  await page.addInitScript(({ id, role }) => localStorage.setItem("karixo_user", JSON.stringify({ id, role })), fixtureIdentity("admin"));
  const pageErrors: string[] = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));
  page.on("console", (message) => { if (message.type() === "error") pageErrors.push(message.text()); });
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("WebAuthn.enable");
  const { authenticatorId } = await cdp.send("WebAuthn.addVirtualAuthenticator", {
    options: { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true,
      isUserVerified: true, automaticPresenceSimulation: true },
  });
  try {
    await page.goto("/profile/security");
    await expect(page.getByRole("heading", { name: "امنیت حساب" })).toBeVisible({ timeout: 5000 }).catch((error) => {
      expect(pageErrors).toEqual([]);
      throw error;
    });
    const [, options, registered] = await Promise.all([
      page.getByRole("button", { name: "افزودن کلید عبور" }).click(),
      page.waitForResponse((r) => new URL(r.url()).pathname === "/api/auth/webauthn/register/options", { timeout: 8000 }),
      page.waitForResponse((r) => new URL(r.url()).pathname === "/api/auth/webauthn/register/verify", { timeout: 8000 }),
    ]).catch((error) => { expect(pageErrors).toEqual([]); throw error; });
    const rp = await options.json();
    expect(rp.data.rpID).toBe("localhost");
    expect(registered.status()).toBe(200);
    expect((await registered.json()).success).toBe(true);
    const credentials = await admin.get("/api/auth/webauthn/credentials");
    expect(credentials.status()).toBe(200);
    const issued = await cdp.send("WebAuthn.getCredentials", { authenticatorId });
    // Do not dump or report CDP's private key material.
    expect(issued.credentials.map((entry) => entry.rpId)).toEqual(["localhost"]);

    const assertion = page.waitForResponse((r) => new URL(r.url()).pathname === "/api/auth/stepup/webauthn/verify");
    await page.getByRole("button", { name: "احراز مجدد با کلید عبور" }).click();
    const verified = await assertion;
    expect(verified.status()).toBe(200);
    expect((await verified.json()).success).toBe(true);
    const fact = await admin.get("/api/auth/stepup/status");
    expect((await fact.json()).data.fresh).toBe(true);
  } finally {
    await cdp.send("WebAuthn.removeVirtualAuthenticator", { authenticatorId }).catch(() => undefined);
    await cdp.detach().catch(() => undefined);
  }
});
