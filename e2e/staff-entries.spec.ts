import { test, expect } from "@playwright/test";

// ─── ORGANIZATIONAL LOGIN ENTRIES (username + password) ────────────────────
// The staff audiences authenticate with a username + password on their own
// address. These assertions are the browser-level half of the separation
// contract enforced by `src/core/auth/entries.ts` + the API routes:
//
//   • a staff entry NEVER accepts a phone number or an SMS code;
//   • the public entry never offers a passkey;
//   • a failed login is indistinguishable from an unknown username.
//
// Every engine exercises the rendered form and real API; no mock response.

test.describe("staff login entries", () => {
  test("guest opening the admin area lands on the ADMIN entry", async ({ page }) => {
    await page.goto("/admin/dashboard");
    await expect(page).toHaveURL(/\/admin\/login\?next=/);
    await expect(page.getByRole("heading", { name: /ورود مدیران/ })).toBeVisible();
  });

  test("the admin entry asks for a username and a password — never a phone", async ({ page }) => {
    await page.goto("/admin/login");

    await expect(page.getByLabel("نام کاربری سازمانی")).toBeVisible();
    const password = page.locator('input[autocomplete="current-password"]');
    await expect(password).toBeVisible();
    await expect(password).toHaveAccessibleName("رمز عبور");

    // No phone input, no OTP boxes, no passkey button on a staff entry.
    await expect(page.getByPlaceholder("۰۹۱۲۳۴۵۶۷۸۹")).toHaveCount(0);
    await expect(page.getByRole("group", { name: "کد تایید شش رقمی" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: /کلید عبور/ })).toHaveCount(0);
  });

  test("a wrong credential returns the same generic answer (no account oracle)", async ({ page }) => {
    await page.goto("/admin/login");

    const username = page.getByLabel("نام کاربری سازمانی");
    const password = page.locator('input[autocomplete="current-password"]');
    const submit = page.getByRole("button", { name: /ورود امن/ });
    // Disabled until React is hydrated; a fast engine can otherwise submit
    // the raw SSR form before client-side credential handling is installed.
    await expect(username).toBeEnabled();
    await username.fill("definitely-not-a-real-user");
    await password.fill("Wrong-Password-123!");
    const [response] = await Promise.all([
      page.waitForResponse((res) => new URL(res.url()).pathname === "/api/auth/staff/login" && res.request().method() === "POST"),
      submit.click(),
    ]);
    expect(response.status()).toBe(401);
    expect(await response.json()).toMatchObject({ error: "INVALID_CREDENTIALS" });
    await expect(page.locator('form p[role="alert"]')).toContainText("نام کاربری یا رمز عبور نادرست است");
    // Still on the entry — no session, no redirect into the panel.
    await expect(page).toHaveURL(/\/admin\/login/);
  });

  test("the public entry keeps phone + OTP and offers no passkey", async ({ page }) => {
    await page.goto("/login");
    await expect(page.getByPlaceholder("۰۹۱۲۳۴۵۶۷۸۹")).toBeVisible();
    await expect(page.getByRole("button", { name: /کلید عبور/ })).toHaveCount(0);
    await expect(page.getByLabel("نام کاربری سازمانی")).toHaveCount(0);
  });
});
