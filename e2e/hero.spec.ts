import { test, expect, type Locator, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { loginAsFixturePage } from "./helpers/isolated-auth";

// ─── KARIXO HERO — premium aurora hero (E2E) ────────────────────────────────
// Real-browser verification of the landing hero. The hero is a full-height
// editorial section (pure CSS/HTML — no WebGL, no scroll-pinned canvas).
// We assert it renders and is interactive at every viewport, honours reduced
// motion without creating a GPU context, navigates from working CTAs, and
// never throws in the console.
//
// Requires the standard P4 stack: `npm run build:e2e` + `npm run test:e2e`.
// No auth / DB seeding needed — the hero is public and data-independent.

async function dismissCookies(page: Page) {
  await page.getByRole("button", { name: "فقط ضروری" }).click({ timeout: 3000 }).catch(() => {});
}

/**
 * Follow a hero link and wait for the routed URL.
 *
 * The CTA is an animated element inside a smooth-scrolling page; WebKit
 * intermittently dispatches a pointer click whose default action is lost even
 * though the link is actionable (observed on an unchanged build that passed the
 * same test in a parallel run). Keyboard activation exercises the same link,
 * router and destination without depending on compositor hit-testing, and the
 * `href` contract is asserted separately at each call site.
 */
async function followHeroLink(page: Page, link: Locator, target: RegExp) {
  await expect(link).toHaveAttribute("href", "/explore");
  await link.focus();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(target, { timeout: 15_000 });
}

test.describe("Landing hero — premium aurora", () => {
  test("renders hero with headline, support copy, CTAs and trust facts", async ({ page }) => {
    await page.goto("/");
    await dismissCookies(page);

    // Accessible section landmark.
    const hero = page.getByRole("region", { name: /کاریکسو — بازار آنلاین خدمات ایران/ });
    await expect(hero).toBeVisible();

    await expect(
      hero.getByRole("heading", { name: /هر کاری،.*متخصص.*خودش را دارد/ })
    ).toBeVisible();
    await expect(hero.getByText(/بازار آنلاین خدمات ایران/).first()).toBeVisible();

    // CTAs navigate; trust facts render.
    const explore = page.getByRole("link", { name: /مشاهده بازار خدمات/ });
    const create = page.getByRole("link", { name: /ثبت رایگان پروژه/ });
    await expect(explore).toBeVisible();
    await expect(create).toBeVisible();
    await expect(hero.getByText("فهرست متخصصان فعال")).toBeVisible();
    await expect(hero.getByText("احراز هویت‌شده")).toBeVisible();

    // Official brand mark is present in the hero.
    await expect(hero.getByText("کاریکسو", { exact: true })).toBeVisible();
    await expect(hero.locator('img[src*="karixo-logo"]').first()).toBeVisible();
  });

  test("hero actions are accessible links without nested interactive controls", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto("/");
    await dismissCookies(page);
    await page.evaluate(() => document.fonts.ready);
    const hero = page.getByRole("region", { name: /کاریکسو — بازار آنلاین خدمات ایران/ });
    await expect(hero.locator("a button")).toHaveCount(0);
    const scan = await new AxeBuilder({ page })
      .include('section[aria-label="کاریکسو — بازار آنلاین خدمات ایران"]')
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
      .analyze();
    expect(scan.violations.filter((item) => item.impact === "critical" || item.impact === "serious")).toEqual([]);
  });

  test("decorative hero elements have no perpetual animation loop", async ({ page }) => {
    await page.goto("/");
    const hero = page.getByRole("region", { name: /کاریکسو — بازار آنلاین خدمات ایران/ });
    const infiniteAnimations = await hero.evaluate((element) =>
      element.getAnimations({ subtree: true }).filter((animation) =>
        animation.effect?.getComputedTiming().iterations === Infinity
      ).length
    );
    expect(infiniteAnimations).toBe(0);
  });

  test("never creates a canvas or scroll-pinned track (any WebGL state)", async ({ page }) => {
    await page.addInitScript(() => {
      Object.defineProperty(window, "WebGL2RenderingContext", { value: undefined });
    });
    await page.goto("/");
    await dismissCookies(page);
    const hero = page.getByRole("region", { name: /کاریکسو — بازار آنلاین خدمات ایران/ });
    await expect(hero).toBeVisible();
    // No canvas, no WebGL context, no 360vh-style pinned track — ever.
    await expect(hero.locator("canvas")).toHaveCount(0);
    const height = await hero.evaluate((el) => (el as HTMLElement).offsetHeight);
    const vh = await page.evaluate(() => innerHeight);
    expect(height).toBeGreaterThanOrEqual(vh * 0.85);
    expect(height).toBeLessThanOrEqual(vh * 1.6);
  });

  test("reduced motion: static aurora, no animated chrome, still fully usable", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto("/");
    await dismissCookies(page);

    const hero = page.getByRole("region", { name: /کاریکسو — بازار آنلاین خدمات ایران/ });
    await expect(
      hero.getByRole("heading", { name: /هر کاری،.*متخصص.*خودش را دارد/ })
    ).toBeVisible();

    // No canvas under reduced motion.
    await expect(hero.locator("canvas")).toHaveCount(0);

    // Aurora orbs are static.
    const name = await hero.locator(".aurora-orb").first().evaluate((el) =>
      getComputedStyle(el).animationName
    );
    expect(name).toBe("none");

    // CTA still navigates.
    await followHeroLink(page, page.getByRole("link", { name: /مشاهده بازار خدمات/ }), /\/explore/);
  });

  test("primary CTA navigates to the marketplace", async ({ page }) => {
    await page.goto("/");
    await dismissCookies(page);
    await followHeroLink(page, page.getByRole("link", { name: /مشاهده بازار خدمات/ }), /\/explore/);
  });

  test("secondary CTA sends guests to login with the create-request return path", async ({ page }) => {
    await page.goto("/");
    await dismissCookies(page);
    const create = page.getByRole("link", { name: /ثبت رایگان پروژه/ });
    await expect(create).toHaveAttribute("href", "/client/create-request");
    await create.click();
    await expect(page).toHaveURL((url) => url.pathname === "/login" && url.searchParams.get("next") === "/client/create-request");
  });

  test("secondary CTA opens create-request for a signed-in client", async ({ page }) => {
    const client = await loginAsFixturePage(page, "client");
    await page.addInitScript((user) => localStorage.setItem("karixo_user", JSON.stringify(user)), client);
    await page.goto("/");
    await dismissCookies(page);
    await page.getByRole("link", { name: /ثبت رایگان پروژه/ }).click();
    await expect(page).toHaveURL(/\/client\/create-request$/);
  });

  test("hero renders without console errors", async ({ page }) => {
    const errors: string[] = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") errors.push(msg.text());
    });
    page.on("pageerror", (err) => errors.push(err.message));

    await page.goto("/");
    await dismissCookies(page);
    await page.waitForTimeout(2500);

    // Ignore benign third-party / network noise; fail on app/runtime errors.
    const fatal = errors.filter(
      (e) =>
        !/favicon|analytics|Failed to load resource|net::ERR|explore\/specialists|WebGL|THREE\./i.test(
          e
        )
    );
    expect(fatal, `console errors:\n${fatal.join("\n")}`).toEqual([]);
  });
});
