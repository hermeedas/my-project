import { test, expect } from "@playwright/test";
import {
  fixtureIdentity,
  loginAsFixturePage,
  loginViaFixtureFresh,
} from "./helpers/isolated-auth";

// ─── AUTH FLOW (P4) ────────────────────────────────────────────────────────
// The login journey is the single most incident-prone flow in this app
// (a production deploy once echoed OTPs in a way that bypassed verification).
// This spec drives the REAL login UI: guest redirect → login page → OTP
// request → wrong-code rejection → role-based landing.
//
// Honest coverage: the public OTP journey is covered end-to-end (request →
// verify → session → dashboard) by the in-process suite
// src/tests/registration-flow.test.ts. Browser-mode here reuses the REAL
// login UI and the REAL request route with the real SMS adapter pointed at a
// private loopback fixture. It cannot read the issued code back into the page,
// so the successful-code branch is not
// asserted here. The session-based journeys (guest guards, admin-block,
// logout) use the isolated fixture sessions created by the acceptance runner —
// no fixed phone, no fixed OTP, no dev-login.
//
// The release matrix runs each engine on its own disposable database. Keep
// non-isolated local runs on Chromium so those runs don't share OTP limits.

test.describe("auth flow", () => {
  // Keep the auth journeys serial: OTP challenges are single-active per
  // phone and retries must not invalidate another in-flight journey.
  test.describe.configure({ mode: "serial" });

  test.skip(({ browserName }) => browserName !== "chromium" && process.env.KARIXO_E2E_ISOLATED !== "1", "cross-engine OTP requires separate fixture databases");

  test("guest is redirected to login, then the OTP request works and a wrong code is rejected inline", async ({ page }) => {
    // 1. Guest → protected client page → /login?next=...
    await page.goto("/client/dashboard");
    await expect(page).toHaveURL(/\/login\?next=/);
    await expect(page.getByRole("heading", { name: /ورود به حساب|تأیید کد/ })).toBeVisible();

    // 2. Enter the isolated fixture phone and request a random code through
    //    the real route and SMS adapter; the private fixture acknowledges it.
    const fixture = fixtureIdentity("client");
    const persianPhone = fixture.phone.replace(/\d/g, (digit) => "۰۱۲۳۴۵۶۷۸۹"[Number(digit)]);
    await page.getByPlaceholder("۰۹۱۲۳۴۵۶۷۸۹").fill(persianPhone);
    const request = page.waitForRequest((req) => req.method() === "POST" && new URL(req.url()).pathname === "/api/auth/otp/request");
    await page.getByRole("button", { name: "دریافت کد تأیید" }).click();
    expect((await request).postDataJSON().phone).toBe(fixture.phone);

    // 3. Wrong code → visible inline error, still on the OTP step.
    //    (OtpInput auto-submits via onComplete once all six digits are set.)
    await expect(page.getByRole("group", { name: "کد تایید شش رقمی" })).toBeVisible();
    const fillCode = async (code: string) => {
      for (let i = 0; i < 6; i++) {
        await page.getByLabel(`رقم ${i + 1} کد تأیید`).fill("");
      }
      for (let i = 0; i < 6; i++) {
        await page.getByLabel(`رقم ${i + 1} کد تأیید`).fill(code[i]);
      }
    };
    await fillCode("000000");
    // Next.js injects a framework route-announcer <div role="alert"> on every
    // page, so scope the assertion to the real inline error element.
    await expect(page.locator('p[role="alert"]')).toContainText("کد وارد شده نامعتبر است");
  });

  test("registration accepts Arabic digits and sends a canonical mobile number", async ({ page }) => {
    const fixture = fixtureIdentity("specialist");
    const arabicPhone = fixture.phone.replace(/\d/g, (digit) => "٠١٢٣٤٥٦٧٨٩"[Number(digit)]);
    await page.goto("/register");
    await page.getByRole("button", { name: "فقط ضروری" }).click({ timeout: 3000 }).catch(() => {});
    await page.getByRole("textbox", { name: "نام", exact: true }).fill("کاربر");
    await page.getByRole("textbox", { name: "نام خانوادگی", exact: true }).fill("آزمایشی");
    await page.getByRole("textbox", { name: "شماره موبایل", exact: true }).fill(arabicPhone);
    await page.getByLabel("پذیرش قوانین و شرایط استفاده").check();
    const request = page.waitForRequest((req) => req.method() === "POST" && new URL(req.url()).pathname === "/api/auth/otp/request");
    await page.getByRole("button", { name: "دریافت کد تایید" }).click();
    expect((await request).postDataJSON()).toMatchObject({ phone: fixture.phone, register: true });
    await expect(page.getByRole("group", { name: "کد تایید شش رقمی" })).toBeVisible();
  });

  test("session-based guest guards and role landing work in the real browser", async ({ playwright, page }) => {
    // Same isolated synthetic fixture used by the API flows — the real session
    // cookie, attached exactly like a successful OTP verify would set it.
    const fixture = await loginAsFixturePage(page, "client");
    await page.addInitScript((u) => {
      window.localStorage.setItem("karixo_user", JSON.stringify({ ...u, avatarUrl: null }));
    }, fixture);
    await page.goto("/admin/dashboard");
    // A logged-in client is NOT allowed in the admin area. The SERVER page
    // guard (requireServerPageRole) redirects wrong-role users to their own
    // dashboard — no client-only guard, no in-place panel, no admin bundle.
    await expect(page).toHaveURL(/\/client\/dashboard/);
    await expect(page).toHaveTitle(/پنل مشتری|کاریکسو/);
    await expect(page.locator("body")).not.toContainText("مرکز فرماندهی مدیریت");
  });
});

// Browser networking is disabled only for the first attempt; the second goes through the
// real built route and a fresh session database row.
test("logout stays on the account after a failed revocation and succeeds on retry", async ({ playwright, page }) => {
  const client = await loginViaFixtureFresh(playwright, "client");
  await page.context().addCookies((await client.storageState()).cookies);
  const fixture = fixtureIdentity("client");
  await page.goto("/");
  await page.evaluate(({ id, role }) => {
    localStorage.setItem("karixo_user", JSON.stringify({ id, role }));
    window.dispatchEvent(new Event("karixo:auth-change"));
  }, fixture);
  await page.goto("/profile");
  await expect(page).toHaveURL(/\/profile$/);
  const profileLogout = page.getByRole("button", { name: "خروج از حساب", exact: true }).last();
  await page.context().setOffline(true);
  try {
    await profileLogout.click();
    await expect(page.getByText("خروج از حساب تأیید نشد؛ دوباره تلاش کنید", { exact: true })).toBeVisible();
    await expect(page).toHaveURL(/\/profile$/);
  } finally { await page.context().setOffline(false); }
  expect((await page.request.get("/api/auth/session")).status()).toBe(200);
  await profileLogout.click();
  await expect(page).toHaveURL(/\/$/);
  expect((await page.request.get("/api/auth/session")).status()).toBe(401);
  expect((await client.get("/api/auth/session")).status(), "the original token is also revoked in the database").toBe(401);
});
