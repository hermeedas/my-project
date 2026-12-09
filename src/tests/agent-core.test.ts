// ─── KARIXO AUTONOMOUS AGENT CORE TEST SUITE ────────────────────────────────
// Validates:
// 1. NLP Semantic Search & Entity Extraction (City, Category, Urgency)
// 2. 24/7 AI Support Chat Responses & Quick Action Recommendations
// 3. Pre-Escrow Chat Safety & Fraud Detection
// 4. Autonomous Operations & Audit Logging

import assert from "node:assert/strict";
import { karixoAgent } from "../core/agent/KarixoAgentCore";

console.log("\n🤖 Karixo Autonomous Agent Core Tests");
console.log("==================================================");

let passed = 0;
let failed = 0;

async function test(name: string, fn: () => void | Promise<void>) {
  try {
    await fn();
    console.log(`✅ ${name}`);
    passed++;
  } catch (err) {
    console.error(`❌ ${name}`);
    console.error(err);
    failed++;
  }
}

async function runTests() {
  // 1. NLP Semantic Search Parser
  await test("Agent NLP: Extracts category and city from Persian query 'لوله کش در شیراز'", async () => {
    const res = await karixoAgent.parseAndSearch("لوله کش در شیراز");
    assert.equal(res.intent?.categorySlug, "facilities");
    assert.equal(res.intent?.cityName, "شیراز");
    assert.equal(res.intent?.provinceSlug, "fars");
  });

  await test("Agent NLP: Extracts urgency and service from 'تعمیر فوری پکیج در تهران'", async () => {
    const res = await karixoAgent.parseAndSearch("تعمیر فوری پکیج در تهران");
    assert.equal(res.intent?.categorySlug, "facilities");
    assert.equal(res.intent?.provinceSlug, "tehran");
    assert.equal(res.intent?.isUrgent, true);
  });

  await test("Agent NLP: Extracts digital category from 'طراحی سایت فروشگاهی'", async () => {
    const res = await karixoAgent.parseAndSearch("طراحی سایت فروشگاهی");
    assert.equal(res.intent?.categorySlug, "digital");
  });

  // 2. 24/7 AI Support Chat
  await test("Agent Support: Accurately explains protected payment without custodial claims", async () => {
    const res = await karixoAgent.handleSupportChat({
      message: "صندوق امانت چطور کار میکنه؟ پولم امنه؟",
    });
    assert.equal(res.category, "escrow_safety");
    assert.equal(res.reply.includes("پرداخت محافظت‌شده"), true);
    assert.equal(res.reply.includes("صندوق امانت کاریکسو"), false);
    assert.equal(res.suggestedActions.length > 0, true);
  });

  await test("Agent Support: Provides specialist registration & verification guide", async () => {
    const res = await karixoAgent.handleSupportChat({
      message: "چطور به عنوان متخصص ثبت نام کنم و درآمد داشته باشم؟",
    });
    assert.equal(res.category, "specialist_consult");
    assert.equal(res.reply.includes("متخصص"), true);
  });

  await test("Agent Support: Provides technical troubleshoot and diagnostic response", async () => {
    const res = await karixoAgent.handleSupportChat({
      message: "کولر گازی باد گرم می‌زنه چیکار کنم؟",
    });
    assert.equal(res.category, "technical_troubleshoot");
    assert.equal(res.reply.includes("کولر"), true);
  });

  // 3. Pre-Escrow Anti-Fraud & Bypass Guardian
  await test("Agent Guardian: Flags phone number sharing before escrow payment", async () => {
    const res = await karixoAgent.analyzeChatSafety({
      conversationId: "conv_test",
      senderId: "usr_test",
      content: "سلام شماره من 09121234567 هست به این زنگ بزن خارج از سیستم",
      contactUnlocked: false,
    });
    assert.equal(res.isSafe, false);
    assert.equal(res.riskLevel, "HIGH");
    assert.equal(res.detectedPatterns.includes("شماره تلفن همراه"), true);
  });

  await test("Agent Guardian: Flags bank card number sharing before escrow payment", async () => {
    const res = await karixoAgent.analyzeChatSafety({
      conversationId: "conv_test",
      senderId: "usr_test",
      content: "کارت به کارت کن به 6037-9918-1234-5678 بیعانه رو",
      contactUnlocked: false,
    });
    assert.equal(res.isSafe, false);
    assert.equal(res.riskLevel, "HIGH");
  });

  await test("Agent Guardian: Allows normal conversation after contact is unlocked", async () => {
    const res = await karixoAgent.analyzeChatSafety({
      conversationId: "conv_test",
      senderId: "usr_test",
      content: "شماره تماسم 09121234567 است برای هماهنگی فردا ساعت ۱۰",
      contactUnlocked: true,
    });
    assert.equal(res.isSafe, true);
    assert.equal(res.riskLevel, "LOW");
  });

  // 4. Autonomous Operations
  await test("Agent Operations: reports read-only counts honestly and fails closed when DB is unavailable", async () => {
    const res = await karixoAgent.runAutomatedOperations();
    assert.equal(typeof res.success, "boolean");
    if (res.success) {
      assert.equal(typeof res.checkedEscrows, "number");
      assert.equal(typeof res.activeRequestsCount, "number");
    } else {
      assert.equal(res.checkedEscrows, null);
      assert.equal(res.activeRequestsCount, null);
    }
    assert.equal("staleEscrowsCount" in res, false);
  });

  console.log("==================================================");
  console.log(`📊 نتایج تست ایجنت هوشمند: ${passed} موفق، ${failed} ناموفق از ${passed + failed} تست`);

  process.exit(failed > 0 ? 1 : 0);
}

runTests();
