/** Mobile/desktop lab smoke against the isolated fixture server. Not field CWV. */
import assert from "node:assert/strict";
import { chromium } from "@playwright/test";

const port = Number(process.env.SEO_SMOKE_PORT ?? 3221);
assert(Number.isInteger(port) && port >= 1024 && port <= 65535);
const root = `http://127.0.0.1:${port}`;

async function main() {
  const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_EXECUTABLE_PATH || undefined });
  try {
    const routes = ["/", "/about", "/services", "/guides/home-cleaning", "/service/home-cleaning/tehran/tehran"];
    for (const width of [390, 1280]) {
      const context = await browser.newContext({ viewport: { width, height: 844 }, javaScriptEnabled: false });
      try {
        const page = await context.newPage();
        for (const path of routes) {
          const response = await page.goto(root + path, { waitUntil: "domcontentloaded" });
          assert.equal(response?.status(), 200, path);
          assert.equal(await page.locator("html").getAttribute("dir"), "rtl");
          assert.equal(await page.locator("h1").count(), 1, path);
          assert(await page.locator("h1").isVisible(), path);
          assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${path} overflows at ${width}`);
        }
      } finally { await context.close(); }
    }

    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, deviceScaleFactor: 2, hasTouch: true });
    // Keep synthetic hero GPU variability out of this SEO lab. The existing
    // hero browser regression separately exercises real software WebGL.
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.addInitScript(() => {
      const lab = { lcp: 0, cls: 0 };
      Object.defineProperty(window, "__seoLab", { value: lab });
      new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) lab.lcp = entry.startTime;
      }).observe({ type: "largest-contentful-paint", buffered: true });
      new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) {
          const shift = entry as PerformanceEntry & { hadRecentInput: boolean; value: number };
          if (!shift.hadRecentInput) lab.cls += shift.value;
        }
      }).observe({ type: "layout-shift", buffered: true });
    });
    const lab: Record<string, unknown> = {};
    for (const path of ["/", "/guides/home-cleaning", "/service/home-cleaning"]) {
      await page.goto(root + path, { waitUntil: "load" });
      await page.evaluate(() => document.fonts.ready.then(() => undefined));
      await page.waitForFunction(() => (window as unknown as { __seoLab: { lcp: number } }).__seoLab.lcp > 0);
      lab[path] = await page.evaluate(() => (window as unknown as { __seoLab: object }).__seoLab);
    }
    if (process.env.SEO_SMOKE_SUPPLY === "1") {
      await page.goto(root + "/specialists/seo_public_profile");
      await page.getByRole("heading", { name: "نمونهٔ آزمایشی", level: 1 }).waitFor();
      assert.equal(await page.getByText("هنوز نظری ثبت نشده است").count(), 1);
    }
    console.log("Chromium SEO smoke: 5 routes × 2 viewports, no JavaScript; isolated mobile lab:", JSON.stringify(lab));
  } finally { await browser.close(); }
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
