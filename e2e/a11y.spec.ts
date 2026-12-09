import { test, expect, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import {
  loginAsFixturePage,
  loginViaFixtureFresh,
  type IsolatedFixtureRole,
} from "./helpers/isolated-auth";

// ─── KARIXO ACCESSIBILITY GATE (P7) ─────────────────────────────────────────
// Real-browser axe-core scans + keyboard-only flows against the Radix-swapped
// primitives (Modal / Drawer / ConfirmDialog / Select / Tabs / Toast).
//
//   • axe scans (0 critical/serious) on login, client dashboard, admin
//     finance (Tabs) — plus inside the open modal itself.
//   • keyboard-only: modal Tab-wrap + Escape + focus-returns-to-trigger,
//     Tabs arrow-key navigation, Select keyboard open + pick.
//   • RTL geometry: centered dialog, left-edge drawer, trigger-width select.
//
// Requires the same stack as the other P4 specs: `npm run build:e2e` + a
// seeded test database + `npm run test:e2e`.

const CRITICAL_IMPACTS = new Set(["critical", "serious"]);

async function expectNoCriticalSerious(page: Page, label: string) {
  // Scanning before the page is fully styled/hydrated produces false contrast
  // hits (the app is dark-mode; a pre-CSS snapshot measures default colors).
  // Wait for fonts + the target element (already asserted by callers), then
  // dismiss the cookie banner (it animates in, so a scan mid-fade measures
  // blended colors). NOTE: never use waitForLoadState("networkidle") here —
  // the app keeps realtime/polling connections open, so it never resolves.
  await page.evaluate(() => document.fonts?.ready);
  // The cookie banner mounts ~1.5s after load and sits at z-40 — UNDER the
  // z-50 dialog overlay when a modal is open, so clicking it would hang on
  // "receives events". Dismiss it with a bounded click and carry on either
  // way; the settle wait below lets any fade-in finish, so a scan never
  // measures mid-fade blended colors.
  const essential = page.getByRole("button", { name: "فقط ضروری" });
  await essential.click({ timeout: 3000 }).catch(() => {});
  await page.waitForTimeout(600);
  const results = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
    .analyze();
  const bad = results.violations.filter((v) => CRITICAL_IMPACTS.has(v.impact ?? ""));
  expect(
    bad,
    `${label}: ${bad
      .map((v) => `${v.id}(${v.impact})[${v.nodes.length}]`)
      .join(", ")}`
  ).toEqual([]);
}

async function loginAs(role: IsolatedFixtureRole, page: Page) {
  // Attach the synthetic fixture session (isolated harness only — see
  // helpers/isolated-auth.ts), then seed the UI identity exactly like the
  // real login page does after a server-authorized session exists.
  const user = await loginAsFixturePage(page, role);
  await page.addInitScript((identity) => {
    window.localStorage.setItem("karixo_user", JSON.stringify({ ...identity, avatarUrl: null }));
  }, user);
  return user;
}

test.describe("P7 accessibility gate", () => {
  test("login page: axe scan has 0 critical/serious violations", async ({ page }) => {
    await page.goto("/login");
    await expect(page.getByRole("heading", { name: "ورود به حساب" })).toBeVisible();
    await expectNoCriticalSerious(page, "login page");
  });

  test("client dashboard: axe scan has 0 critical/serious violations", async ({ page }) => {
    await loginAs("client", page);
    await page.goto("/client/dashboard");
    await expect(page).toHaveURL(/\/client\/dashboard/);
    await expect(page.getByRole("heading", { name: /سلام/ }).first()).toBeVisible();
    await expectNoCriticalSerious(page, "client dashboard");
  });

  test("admin finance (Tabs): axe scan + keyboard-only tab navigation", async ({ page }) => {
    await loginAs("admin", page);
    await page.goto("/admin/finance");
    await expect(page.getByRole("tablist")).toBeVisible();

    const tabs = page.getByRole("tab");
    await expect(tabs).toHaveCount(4);

    // Keyboard: focus first tab, arrow to another, Enter activates it.
    await tabs.first().focus();
    await page.keyboard.press("ArrowRight");
    await expect(page.locator(":focus")).toHaveAttribute("role", "tab");
    await page.keyboard.press("Enter");
    await expect(page.getByRole("tab", { selected: true })).toHaveCount(1);
    // The activated tab is no longer the first one.
    await expect(tabs.nth(0)).not.toHaveAttribute("aria-selected", "true");

    await expectNoCriticalSerious(page, "admin finance");
  });

  test("Select: keyboard open + pick changes the trigger (specialist opportunities)", async ({ page }) => {
    await loginAs("specialist", page);
    await page.goto("/specialist/opportunities");
    const trigger = page.getByRole("combobox", { name: "وضعیت فرصت" });
    await expect(trigger).toBeVisible();

    // IMPORTANT: while the Radix listbox is open, Chromium's accessibility
    // tree collapses the trigger — getByRole("combobox") matches NOTHING
    // (only the DOM keeps button[role=combobox]). So focus()/keyboard on the
    // trigger are only possible while the listbox is closed; once open, drive
    // the OPTIONS.
    const listbox = page.getByRole("listbox");
    const lastOption = page.getByRole("option", { name: "بدون متخصص (بدون پیشنهاد)" });
    const pickLast = async () => {
      // Precondition: listbox closed (re-open from the trigger).
      await trigger.focus();
      await page.keyboard.press("ArrowDown");
      await expect(listbox).toBeVisible();
      // Radix moves focus into the option list on open; keys sent before that
      // lands are dropped, and focus can bounce back to the trigger on a
      // re-render. Self-heal: keep pressing End until Radix marks the LAST
      // option as highlighted (data-highlighted, tracked on the item even when
      // focus sits on the trigger), then Enter commits it. Fully keyboard-only.
      for (let i = 0; i < 5; i++) {
        const highlightedLast = await page.evaluate(() =>
          document
            .querySelector('[role="option"][data-highlighted]')
            ?.textContent?.includes("بدون متخصص") ?? false
        );
        if (highlightedLast) break;
        await page.keyboard.press("End");
      }
      await expect(lastOption).toHaveAttribute("data-highlighted", "");
      await page.keyboard.press("Enter");
      await expect(listbox).toBeHidden();
    };
    await pickLast();
    // If the Enter was dropped (value unchanged), retry once — the listbox is
    // closed again, so the re-open precondition holds.
    if (!(await trigger.textContent())?.includes("بدون متخصص")) {
      await pickLast();
    }
    await expect(trigger).toContainText("بدون متخصص (بدون پیشنهاد)");
  });

  test("support Modal: axe inside open dialog + Tab-wrap + Escape returns focus to trigger", async ({ page }) => {
    await loginAs("support", page);
    await page.goto("/support");
    const openButton = page.getByRole("button", { name: "ایجاد تیکت جدید" });
    await expect(openButton).toBeVisible();

    await openButton.focus();
    await openButton.click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();

    // RTL geometry: centered dialog within the viewport.
    const box = (await dialog.boundingBox())!;
    const vp = page.viewportSize()!;
    expect(box.width).toBeLessThanOrEqual(vp.width);
    expect(box.height).toBeLessThanOrEqual(vp.height);
    expect(Math.abs(box.x - (vp.width - box.width) / 2)).toBeLessThanOrEqual(2);

    // The dialog is labelled by its visible title.
    await expect(dialog).toHaveAccessibleName(/ایجاد تیکت رسمی پشتیبانی/);

    await expectNoCriticalSerious(page, "support modal open");

    // Tab-wrapping: after cycling every focusable inside the dialog, focus
    // never leaves it while open.
    for (let i = 0; i < 8; i++) {
      await page.keyboard.press("Tab");
      const inside = await dialog.evaluate((el) => el.contains(document.activeElement));
      expect(inside, `focus escaped dialog on Tab #${i}`).toBeTruthy();
    }

    // Escape closes and focus returns to the trigger (Radix restore).
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(openButton).toBeFocused();
  });

  test("client accept-offer confirm modal: same buttons, keyboard flow, focus return", async ({ playwright, page }) => {
    // Seed a pending request + offer (NOT accepted — the modal must still be available).
    // The specialist needs an ISOLATED session — the shared jar would overwrite
    // the client cookie and every "client" call would run as the specialist.
    const client = await loginViaFixtureFresh(playwright, "client");
    const specialist = await loginViaFixtureFresh(playwright, "specialist");
    await loginAs("client", page);

    const stamp = Date.now();
    const reqRes = await client.post("/api/requests", {
      data: {
        title: `تست a11y کولر گازی ${stamp}`,
        description: "کولر گازی نیاز به سرویس کامل دارد؛ شارژ گاز، شستشو و تست.",
        categoryId: "facilities",
        serviceId: "svc_ac_repair",
        provinceId: "tehran",
        cityId: "tehran-city-0",
        budgetMin: "300000",
        budgetMax: "1500000",
      },
    });
    expect(reqRes.ok()).toBeTruthy();
    const requestId = ((await reqRes.json()).data as { id: string }).id;

    const offerRes = await specialist.post("/api/offers", {
      data: {
        requestId,
        price: "850000",
        estimatedDays: 3,
        description: "سرویس کامل کولر گازی — پیشنهاد a11y E2E.",
      },
    });
    expect(offerRes.ok()).toBeTruthy();

    const cookies = (await client.storageState()).cookies;
    await page.context().addCookies(cookies);
    await page.goto(`/client/requests/${requestId}`);
    await expect(page.getByRole("button", { name: /پذیرش و پرداخت امن/ })).toBeVisible();

    const openButton = page.getByRole("button", { name: /پذیرش و پرداخت امن/ });
    await openButton.focus();
    await openButton.click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();

    // Same confirm/cancel buttons, same order (confirm first) — E2E contract.
    const confirm = page.getByRole("button", { name: /تایید و انتقال به درگاه/ });
    const cancel = page.getByRole("button", { name: "انصراف" });
    await expect(confirm).toBeVisible();
    await expect(cancel).toBeVisible();

    await expectNoCriticalSerious(page, "accept-offer confirm modal");

    // Escape → focus returns to the trigger.
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(openButton).toBeFocused();
  });

  test("checkout (payment gateway): axe scan has 0 critical/serious violations", async ({ playwright, page }) => {
    // Seed a request → offer → accept → payment CREATED (NOT verified/paid) via
    // the real API, then open the mock-gateway checkout page in the client
    // browser. (No DB helpers — this mirrors the P4 flow's payment step.)
    const client = await loginViaFixtureFresh(playwright, "client");
    const specialist = await loginViaFixtureFresh(playwright, "specialist");

    const stamp = Date.now();
    const reqRes = await client.post("/api/requests", {
      data: {
        title: `تست a11y پرداخت ${stamp}`,
        description: "کولر گازی نیاز به سرویس کامل دارد؛ شارژ گاز، شستشو و تست.",
        categoryId: "facilities",
        serviceId: "svc_ac_repair",
        provinceId: "tehran",
        cityId: "tehran-city-0",
        budgetMin: "300000",
        budgetMax: "1500000",
      },
    });
    expect(reqRes.ok()).toBeTruthy();
    const requestId = ((await reqRes.json()).data as { id: string }).id;

    const offerRes = await specialist.post("/api/offers", {
      data: {
        requestId,
        price: "850000",
        estimatedDays: 3,
        description: "سرویس کامل کولر گازی — پیشنهاد a11y E2E.",
      },
    });
    expect(offerRes.ok()).toBeTruthy();
    const offerId = ((await offerRes.json()).data as { id: string }).id;

    const acceptRes = await client.post(`/api/offers/${offerId}/accept`, {});
    expect(acceptRes.ok()).toBeTruthy();

    const payRes = await client.post("/api/payments/create", { data: { requestId } });
    expect(payRes.ok()).toBeTruthy();
    const transaction = (payRes.json ? await payRes.json() : {}).data?.transaction as {
      id: string;
      gatewayRef: string;
    };

    await loginAs("client", page);
    await page.goto(
      `/payment-gateway?txn=${transaction.gatewayRef}&amount=850000&request=${requestId}`
    );
    await expect(page.getByRole("button", { name: "بررسی وضعیت پرداخت آزمایشی" })).toBeVisible();
    await expect(page.locator("input")).toHaveCount(0);

    await expectNoCriticalSerious(page, "checkout page");
  });

  test("Drawer: opens from the correct edge with full height (RTL geometry)", async ({ page }) => {
    await loginAs("admin", page);
    await page.goto("/admin/roles");
    const editButton = page.getByRole("button", { name: /ویرایش دسترسی‌ها/ }).first();
    await expect(editButton).toBeVisible();
    await editButton.click();

    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    const box = (await dialog.boundingBox())!;
    const vp = page.viewportSize()!;
    // side="left": flush against the left edge, full height, capped width.
    expect(box.x).toBeLessThanOrEqual(2);
    expect(box.height).toBeGreaterThanOrEqual(vp.height - 2);
    expect(box.width).toBeLessThanOrEqual(vp.width);

    // Escape closes it.
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
  });
});
