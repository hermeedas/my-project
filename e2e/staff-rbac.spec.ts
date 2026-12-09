import { test, expect } from "@playwright/test";
import { fixtureIdentity, loginViaFixtureFresh, type IsolatedFixtureRole } from "./helpers/isolated-auth";

// ─── STAFF RBAC (P4) ───────────────────────────────────────────────────────
// Regression-proofs the authorization boundary: non-staff roles MUST get 403
// from staff-only APIs and MUST be blocked from the admin area in the browser
// (server-side page guard redirects wrong-role users to their own dashboard;
// the admin UI never renders); staff MUST get through. This is the guard that
// keeps the admin panel (and its financial actions) out of reach of clients
// and specialists.

const STAFF_ONLY_ENDPOINTS = [
  "/api/admin/finance",
  "/api/admin/users",
  "/api/admin/disputes",
  "/api/admin/dashboard",
];

test.describe("staff RBAC", () => {
  test("client and specialist are blocked from every staff-only API", async ({ playwright }) => {
    for (const role of ["client", "specialist"] as IsolatedFixtureRole[]) {
      const api = await loginViaFixtureFresh(playwright, role);
      for (const endpoint of STAFF_ONLY_ENDPOINTS) {
        const res = await api.get(endpoint);
        expect(res.status(), `${role} → ${endpoint}`).toBe(403);
      }
    }
  });

  test("admin (super_admin) is allowed into staff APIs", async ({ playwright }) => {
    const admin = await loginViaFixtureFresh(playwright, "admin");
    for (const endpoint of STAFF_ONLY_ENDPOINTS) {
      const res = await admin.get(endpoint);
      expect(res.ok(), `${endpoint}`).toBeTruthy();
    }
  });

  test("client is blocked from the admin area in the browser", async ({ playwright, page }) => {
    // Same isolated synthetic fixture used everywhere else — no seeded dev account.
    const client = await loginViaFixtureFresh(playwright, "client");
    const user = fixtureIdentity("client");
    const cookies = (await client.storageState()).cookies;
    await page.context().addCookies(cookies);
    // The session cookie is httpOnly; the client RouteGuard additionally reads
    // the UI identity from localStorage ("karixo_user") and bounces guests
    // without it — seed it before navigating (same as the login page does).
    await page.addInitScript((u) => {
      window.localStorage.setItem("karixo_user", JSON.stringify({ ...u, avatarUrl: null }));
    }, user);
    await page.goto("/admin/dashboard");
    // A logged-in client is NOT allowed in the admin area. The SERVER page
    // guard redirects wrong-role users to their own dashboard — a full URL
    // redirect, not a client-side in-place panel.
    await expect(page).toHaveURL(/\/client\/dashboard/);
  });

  test("guest opening the admin area is sent to the ADMIN entry, not the public login", async ({ page }) => {
    await page.goto("/admin/dashboard");
    // Every private area has its own login screen (see @/core/auth/entries).
    await expect(page).toHaveURL(/\/admin\/login\?next=/);
    await expect(page.getByRole("heading", { name: /ورود مدیران/ })).toBeVisible();
  });

  test("staff entries are separate addresses and the public login has no passkey button", async ({ page }) => {
    await page.goto("/login", { waitUntil: "commit" });
    await expect(page.getByRole("heading", { name: /ورود به حساب/ })).toBeVisible();
    // Product decision: the passkey ceremony was removed from the public entry.
    await expect(page.getByRole("button", { name: /ورود با کلید عبور/ })).toHaveCount(0);

    for (const [path, heading] of [
      ["/super-admin/login", /ورود مدیر ارشد/],
      ["/moderator/login", /ورود ناظران/],
      ["/finance/login", /ورود مدیران مالی/],
      ["/support/desk/login", /ورود تیم پشتیبانی/],
    ] as const) {
      await page.goto(path, { waitUntil: "commit" });
      await expect(page.getByRole("heading", { name: heading })).toBeVisible();
      // A guest is never bounced away from a login screen.
      await expect(page).toHaveURL(new RegExp(path.replace(/\//g, "\\/") + "$"));
    }
  });
});
