import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import {
  applyCookiesToBrowser,
  fixtureIdentity,
  loginViaFixtureFresh,
} from "./helpers/isolated-auth";
import { closePool, dbQuery, seedMarketplaceFlow } from "./helpers/seed";

// Cookie is authoritative on the API; mirror only the UI identity that the
// real login stores before navigating to an authenticated client surface.
async function attachClient(api: Parameters<typeof applyCookiesToBrowser>[0], page: Parameters<typeof applyCookiesToBrowser>[1]) {
  await applyCookiesToBrowser(api, page);
  await page.addInitScript(({ id, role }) => window.localStorage.setItem("karixo_user", JSON.stringify({ id, role })), fixtureIdentity("client"));
}

test.afterAll(closePool);

test("mobile contact hands off to support and guests are sent to login", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  // The official, third-party seal is not a dependency of the support flow.
  // Keep this isolated test offline even if the mobile browser loads the seal.
  await page.route("https://trustseal.enamad.ir/logo.aspx?**", (route) => route.abort());
  const contact = await page.goto("/contact", { waitUntil: "domcontentloaded", timeout: 20_000 });
  expect(contact?.status()).toBe(200);
  await expect(page.getByRole("link", { name: "support@karixo.ir" })).toHaveAttribute("href", "mailto:support@karixo.ir");
  await page.getByRole("link", { name: "رفتن به مرکز پشتیبانی" }).click();
  await page.getByRole("button", { name: "تیکت جدید", exact: true }).click();
  await expect(page).toHaveURL((url) => url.pathname === "/login" && url.searchParams.get("next") === "/support");
});

test("customer creates and replies to a ticket; only support sees an internal note", async ({ page, playwright }) => {
  const client = await loginViaFixtureFresh(playwright, "client");
  await attachClient(client, page);
  const subject = `پیگیری پشتیبانی ${randomUUID()}`;
  await page.route("**/api/tickets", (route) => route.fulfill({ status: 503, json: { success: false } }), { times: 1 });
  await page.goto("/support");
  await expect(page.getByText("دریافت تیکت‌ها ممکن نبود.")).toBeVisible();
  await page.getByRole("button", { name: "تلاش دوباره" }).click();
  await expect(page.getByText("دریافت تیکت‌ها ممکن نبود.")).toHaveCount(0);

  await page.route("**/api/agent/support", (route) => route.fulfill({ status: 503, json: { success: false } }));
  await page.getByRole("textbox", { name: /سوال یا مشکل خود/ }).fill("راهنمای آزمایشی پیگیری تیکت");
  await page.getByRole("button", { name: "ارسال", exact: true }).click();
  await expect(page.getByText("متاسفانه مشکلی در ارتباط با پشتیبان هوشمند رخ داد.")).toBeVisible();

  await page.getByRole("button", { name: "تیکت جدید", exact: true }).click();
  const composer = page.getByRole("dialog");
  await composer.getByRole("button", { name: "ثبت و ارسال تیکت" }).click();
  await expect(composer.getByText("عنوان باید حداقل ۴ کاراکتر باشد")).toBeVisible();
  await composer.getByLabel("موضوع تیکت").fill(subject);
  // Click the visible card (its native radio is intentionally screen-reader-only).
  await composer.getByText("هر موضوعی که در دسته‌های بالا جای نمی‌گیرد", { exact: true }).click();
  await expect(composer.getByRole("radio", { name: /هر موضوعی که در دسته‌های بالا/ })).toBeChecked();
  await composer.getByLabel("شرح کامل مشکل یا درخواست").fill("شرح آزمایشی برای پیگیری درخواست پشتیبانی.");
  const created = page.waitForResponse((res) => res.url().endsWith("/api/tickets") && res.request().method() === "POST");
  await composer.getByRole("button", { name: "ثبت و ارسال تیکت" }).click();
  const result = await created;
  expect(result.status()).toBe(201);
  const id = (await result.json()).data.id;

  const specialist = await loginViaFixtureFresh(playwright, "specialist");
  const staff = await loginViaFixtureFresh(playwright, "support");
  try {
    expect((await specialist.get(`/api/tickets/${id}`)).status()).toBe(403);
    expect((await client.get(`/api/staff/tickets/${id}`)).status()).toBe(403);
    const note = "یادداشت داخلی قابل مشاهده برای کارشناس";
    const answer = "پاسخ عمومی کارشناس به درخواست شما";
    for (const [content, internal] of [[note, true], [answer, false]] as const) {
      const message = await staff.post(`/api/staff/tickets/${id}/messages`, { data: { content, internal } });
      expect(message.status(), await message.text()).toBe(200);
    }
    expect((await (await staff.get(`/api/staff/tickets/${id}`)).json()).data.messages.map((m: { content: string }) => m.content)).toContain(note);
    expect(await (await client.get(`/api/tickets/${id}`)).text()).not.toContain(note);

    await page.getByRole("link", { name: new RegExp(subject) }).click();
    await expect(page.getByText(answer)).toBeVisible();
    await expect(page.getByText(note)).toHaveCount(0);
    const reply = "توضیح تکمیلی مشتری برای کارشناس";
    await page.getByRole("textbox", { name: "پاسخ خود را بنویسید" }).fill(reply);
    await page.getByRole("button", { name: "ارسال پاسخ" }).click();
    await expect(page.getByText(reply)).toBeVisible();
  } finally {
    await Promise.all([specialist.dispose(), staff.dispose()]);
  }
});

test("parallel disputes preserve both tickets but open a single arbitration case", async ({ playwright }) => {
  const owner = await loginViaFixtureFresh(playwright, "client");
  const specialist = await loginViaFixtureFresh(playwright, "specialist");
  try {
    const flow = await seedMarketplaceFlow(owner, specialist);
    const draft = { subject: "اختلاف در سفارش آزمایشی", description: "توضیح درخواست داوری برای همین سفارش آزمایشی.", category: "dispute", relatedRequestId: flow.requestId };
    expect((await owner.post("/api/tickets", { data: { ...draft, subject: { bad: true } } })).status()).toBe(400);
    expect((await owner.post("/api/tickets", { data: { ...draft, relatedRequestId: "missing\0request" } })).status()).toBe(400);
    expect((await owner.post("/api/tickets", { data: { ...draft, padding: "ی".repeat(17_000) } })).status()).toBe(400);
    expect((await owner.post("/api/tickets", { data: draft, headers: { "X-Karixo-Expected-User": fixtureIdentity("specialist").id } })).status()).toBe(409);
    const responses = await Promise.all([owner.post("/api/tickets", { data: draft }), specialist.post("/api/tickets", { data: draft })]);
    for (const res of responses) expect(res.status(), await res.text()).toBe(201);
    const results = await Promise.all(responses.map((res) => res.json()));
    expect(results.filter((r) => r.data.disputeId)).toHaveLength(1);
    expect(await dbQuery("SELECT id FROM tickets WHERE related_request_id = $1", [flow.requestId])).toHaveLength(2);
    expect(await dbQuery("SELECT id FROM disputes WHERE request_id = $1 AND status <> 'closed'", [flow.requestId])).toHaveLength(1);
  } finally { await specialist.dispose(); }
});

test("notifications distinguish failed loads and preserve first read timestamp and ownership", async ({ page, playwright }) => {
  const client = await loginViaFixtureFresh(playwright, "client");
  await attachClient(client, page);
  const title = `اعلان آزمایشی ${randomUUID()}`;
  const specialist = await loginViaFixtureFresh(playwright, "specialist");
  try {
    const [row] = await dbQuery<{ id: string }>("INSERT INTO notifications(user_id, type, title) VALUES ($1, 'system', $2) RETURNING id", [fixtureIdentity("client").id, title]);
    const endpoint = `/api/notifications/${row.id}/read`;
    expect((await specialist.patch(endpoint)).status()).toBe(404);
    await page.route(/\/api\/notifications$/, (route) => route.fulfill({ status: 503, json: { error: "FIXTURE_UNAVAILABLE" } }));
    await page.goto("/notifications");
    await expect(page.getByText("دریافت اعلان‌ها ممکن نبود.")).toBeVisible();
    await page.unroute(/\/api\/notifications$/);
    await page.getByRole("button", { name: "تلاش دوباره" }).click();
    const unread = page.getByRole("button", { name: "خوانده نشده", exact: true });
    await unread.click();
    await expect(unread).toHaveAttribute("aria-pressed", "true");
    await page.getByRole("button", { name: `علامت‌گذاری به عنوان خوانده‌شده: ${title}` }).click();
    await expect(page.getByText(title)).toHaveCount(0);
    const first = await dbQuery("SELECT is_read, read_at::text FROM notifications WHERE id = $1", [row.id]);
    expect(first[0]).toMatchObject({ is_read: true, read_at: expect.any(String) });
    expect((await client.patch(endpoint)).ok()).toBe(true);
    expect((await client.patch("/api/notifications/read-all")).ok()).toBe(true);
    expect(await dbQuery("SELECT is_read, read_at::text FROM notifications WHERE id = $1", [row.id])).toEqual(first);
  } finally { await specialist.dispose(); }
});
