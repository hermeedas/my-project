import { randomUUID } from "node:crypto";
import { test, expect } from "@playwright/test";
import { fixtureIdentity, loginViaFixtureFresh } from "./helpers/isolated-auth";
import { seedMarketplaceFlow, closePool } from "./helpers/seed";

test.describe("chat flow", () => {
  test.afterAll(async () => { await closePool(); });

  test("private chat uses real REST across browser reconnect and isolates an account switch", async ({ playwright, page }) => {
    const client = await loginViaFixtureFresh(playwright, "client");
    const specialist = await loginViaFixtureFresh(playwright, "specialist");
    const outsider = await loginViaFixtureFresh(playwright, "support");
    const flow = await seedMarketplaceFlow(client, specialist);
    const convsRes = await client.get("/api/chat/conversations");
    expect(convsRes.ok()).toBeTruthy();
    const convs = (await convsRes.json()) as { data: { id: string; relatedRequestId: string; relatedRequestTitle: string }[] };
    const conversation = convs.data.find((c) => c.relatedRequestId === flow.requestId);
    expect(conversation).toBeDefined();
    const { id: conversationId, relatedRequestTitle } = conversation!;
    const list = `/api/chat/messages?conversationId=${conversationId}`;
    const content = `پیام آزمایشی ${randomUUID()}`;
    expect((await client.post("/api/chat/messages", { data: { conversationId, content } })).ok()).toBeTruthy();
    expect((await specialist.get(list)).ok()).toBeTruthy();
    const forbidden = await outsider.get(list);
    expect([403, 404]).toContain(forbidden.status());

    await page.context().addCookies((await client.storageState()).cookies);
    await page.addInitScript(({ id, role }) => localStorage.setItem("karixo_user", JSON.stringify({ id, role })), fixtureIdentity("client"));
    await page.goto(`/chat?request=${encodeURIComponent(flow.requestId)}`);
    await expect(page.getByRole("button", { name: new RegExp(relatedRequestTitle) })).toBeVisible();
    await expect(page.getByRole("link", { name: "پشتیبانی", exact: true })).toHaveAttribute("href", "/support");
    await expect(page.getByText(content, { exact: true })).toHaveCount(2); // preview + actual bubble

    // REST catch-up: the specialist writes via a separate cookie jar while the
    // customer's browser is offline. No synthetic WS event can make it pass.
    await page.context().setOffline(true);
    const reply = `پاسخ پس از وصل ${randomUUID()}`;
    expect((await specialist.post("/api/chat/messages", { data: { conversationId, content: reply } })).ok()).toBeTruthy();
    await expect(page.getByText(reply, { exact: true })).toHaveCount(0);
    const catchUp = page.waitForResponse((r) => new URL(r.url()).pathname + new URL(r.url()).search === list && r.ok());
    await page.context().setOffline(false);
    await catchUp;
    await expect(page.getByText(reply, { exact: true }).first()).toBeVisible();

    await expect.poll(async () => {
      const result = await specialist.get(list);
      return (await result.json()).data.find((message: { content: string }) => message.content === reply)?.isRead;
    }).toBe(true);
    await page.getByRole("textbox", { name: "جستجو در پیام‌ها" }).fill("هیچ تطابقی نیست");
    await expect(page.getByText("پیامی مطابق جستجو پیدا نشد")).toBeVisible();
    await page.getByRole("textbox", { name: "جستجو در پیام‌ها" }).fill("");
    await expect(page.getByText(reply, { exact: true })).toHaveCount(2);
    const outgoing = `ارسال از مرورگر ${randomUUID()}`;
    await page.getByRole("textbox", { name: "نوشتن پیام" }).fill(outgoing);
    await page.getByRole("button", { name: "ارسال پیام" }).click();
    await expect.poll(async () => (await (await specialist.get(list)).json()).data.some((m: { content: string }) => m.content === outgoing)).toBe(true);

    await page.getByRole("button", { name: "گزینه‌ها" }).click();
    await page.getByRole("button", { name: "گزارش تخلف به پشتیبانی" }).click();
    await page.getByRole("textbox", { name: "شرح تخلف یا مشکل" }).fill("گزارش آزمایشی برای پیگیری ایمن گفتگو");
    await page.getByRole("button", { name: "ارسال گزارش به تیم پشتیبانی" }).click();
    const report = page.getByRole("link", { name: "پیگیری گزارش" });
    await expect(report).toBeVisible();
    const detailUrl = `/api/tickets/${(await report.getAttribute("href"))?.split("/").at(-1)}`;
    expect((await client.get(detailUrl)).status()).toBe(200);
    expect((await outsider.get(detailUrl)).status()).toBe(403);
    await page.getByRole("textbox", { name: "نوشتن پیام" }).fill("پیش‌نویس حساب قبلی");
    await page.context().clearCookies();
    await page.context().addCookies((await outsider.storageState()).cookies);
    await page.evaluate(({ id, role }) => {
      localStorage.setItem("karixo_user", JSON.stringify({ id, role }));
      window.dispatchEvent(new Event("karixo:auth-change"));
    }, fixtureIdentity("support"));
    await expect(page.getByText(reply, { exact: true })).toHaveCount(0);
    await expect(page.getByText(content, { exact: true })).toHaveCount(0);
    await expect(page.getByRole("textbox", { name: "نوشتن پیام" })).toHaveCount(0);
    await expect(page.getByText(/گفتگوی مقصد در دسترس نیست/)).toBeVisible();
  });
});

// Uses the same local-only candidate migration as the built-app acceptance runner.
test("chat deep links and private archive survive browser reload", async ({ playwright, page }) => {
  test.skip(process.env.CHAT_PARTICIPANT_STATE !== "true", "requires isolated chat candidate schema");
  await page.setViewportSize({ width: 390, height: 844 });
  const client = await loginViaFixtureFresh(playwright, "client");
  const specialist = await loginViaFixtureFresh(playwright, "specialist");
  const flow = await seedMarketplaceFlow(client, specialist);
  const response = await client.get(`/api/chat/conversations?request=${encodeURIComponent(flow.requestId)}`);
  expect(response.ok()).toBe(true);
  const { data: [{ id }] } = await response.json();
  const content = `تاریخچهٔ شخصی ${randomUUID()}`;
  expect((await specialist.post("/api/chat/messages", { data: { conversationId: id, content } })).ok()).toBe(true);
  await page.context().addCookies((await client.storageState()).cookies);
  await page.addInitScript(({ id, role }) => localStorage.setItem("karixo_user", JSON.stringify({ id, role })), fixtureIdentity("client"));
  await page.goto(`/chat?conversation=${encodeURIComponent(id)}`);
  await expect(page.getByText(content, { exact: true }).last()).toBeVisible();
  await page.getByRole("button", { name: "گزینه‌ها" }).click();
  await page.getByRole("button", { name: "آرشیو برای من" }).click();
  await expect(page.getByText(/آرشیوشده برای شما/)).toBeVisible();
  await page.reload();
  await expect(page.getByText(/آرشیوشده برای شما/)).toBeVisible();
  await page.getByRole("button", { name: "گزینه‌ها" }).click();
  await page.getByRole("button", { name: "بازیابی از آرشیو" }).click();
  await expect(page.getByText(/آرشیوشده برای شما/)).toHaveCount(0);
  await page.getByRole("button", { name: "بستن منو" }).click();
  await page.getByRole("button", { name: "پنهان برای من" }).click();
  await expect(page.getByText(content, { exact: true })).toHaveCount(0);
  const peer = await specialist.get(`/api/chat/messages?conversationId=${encodeURIComponent(id)}`);
  expect((await peer.json()).data.some((row: { content: string }) => row.content === content)).toBe(true);
  await closePool();
});
