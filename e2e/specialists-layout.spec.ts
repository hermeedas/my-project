import { expect, test } from "@playwright/test";

test("specialist search precedes indexable categories immediately before the footer", async ({ page }) => {
  // The layout is local; do not make it depend on the third-party footer seal
  // responding to the browser's load event (especially on CI WebKit).
  await page.route("https://trustseal.enamad.ir/**", (route) => route.abort());
  for (const viewport of [{ width: 390, height: 844 }, { width: 1440, height: 900 }]) {
    await page.setViewportSize(viewport);
    // Wait for the client island's first request before typing. WebKit may
    // otherwise accept input in server-rendered markup just before hydration,
    // then correctly reconcile it back to the controlled React state.
    const initialSpecialists = page.waitForResponse((candidate) => {
      try { return new URL(candidate.url()).pathname === "/api/specialists"; }
      catch { return false; }
    });
    const response = await page.goto("/specialists", { waitUntil: "domcontentloaded" });
    expect(response?.status()).toBe(200);
    await initialSpecialists;

    const search = page.getByPlaceholder("جستجو: مثلا لوله‌کش در شیراز، برقکار تهران...");
    const categories = page.locator("#specialist-categories");
    await expect(search).toBeVisible();
    await search.fill("تعمیر");
    await expect(search).toHaveValue("تعمیر");
    await expect(categories.getByRole("heading", { name: "دسته‌بندی خدمات" })).toBeVisible();
    await expect(categories.getByRole("link", { name: /مشاهده همه خدمات/ })).toHaveAttribute("href", "/services");
    const links = categories.getByRole("navigation", { name: "دسته‌بندی خدمات" }).getByRole("link");
    expect(await links.count()).toBeGreaterThan(0);
    expect(await links.first().getAttribute("href")).toMatch(/^\/services\//);

    const order = await search.evaluate((input) => {
      const categorySection = document.getElementById("specialist-categories");
      return !!categorySection &&
        !!(input.compareDocumentPosition(categorySection) & Node.DOCUMENT_POSITION_FOLLOWING) &&
        categorySection.nextElementSibling?.tagName === "FOOTER";
    });
    expect(order).toBe(true);
  }
});
