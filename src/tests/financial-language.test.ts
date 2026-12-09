// ─── KARIXO FINANCIAL LANGUAGE ALIGNMENT ───────────────────────────────────
// Guards marketing / UX / Terms copy against the old custodial Escrow/Wallet
// claims. Internal identifiers (held_in_escrow, playEscrowTick, table names)
// are out of scope — this suite only reads user-facing copy files.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { getEscrowStatusLabel } from "@/core/workflows/escrowStateMachine";
import { getBookingStatusLabel } from "@/core/booking/bookingStateMachine";
import { karixoAgent } from "@/core/agent/KarixoAgentCore";
import { KARIXO_SPECIALIZED_SYSTEM_PROMPT } from "@/core/agent/realAiAgent";

const ROOT = process.cwd();
const read = (p: string) => readFileSync(join(ROOT, p), "utf8");

const MARKETING_FILES = [
  "src/app/page.tsx",
  "src/app/layout.tsx",
  "src/app/about/page.tsx",
  "src/app/faq/page.tsx",
  "src/app/faq/layout.tsx",
  "src/app/opengraph-image.tsx",
  "src/app/twitter-image.tsx",
  "src/core/og/brandShareImage.tsx",
  "src/components/landing/EscrowInteractivePipeline.tsx",
  "src/components/landing/ProcessTimeline.tsx",
  "src/components/landing/LandoMarquee.tsx",
  "src/components/landing/TrustStatsBento.tsx",
  "src/components/landing/InteractiveBentoShowcase.tsx",
  "src/components/landing/InstantPriceEstimator.tsx",
  "src/components/landing/LiveCommunityFeed.tsx",
  "src/components/landing/Hero.tsx",
  "src/components/layout/Footer.tsx",
  "src/components/agent/KarixoAssistantWidget.tsx",
  "src/app/client/dashboard/page.tsx",
  "src/app/client/create-request/page.tsx",
  "src/app/client/payment/page.tsx",
  "src/app/client/payments/page.tsx",
  "src/app/payment-gateway/page.tsx",
  "src/app/chat/page.tsx",
  "src/app/specialist/dashboard/page.tsx",
  "src/app/specialist/earnings/page.tsx",
  "src/app/services/page.tsx",
  "src/app/support/desk/(panel)/page.tsx",
  "src/app/client/payment-methods/page.tsx",
];

const TERMS_FILE = "src/app/terms/page.tsx";

let passed = 0;
let failed = 0;

function check(name: string, ok: boolean, extra?: unknown) {
  if (ok) {
    passed++;
    console.log(`✅ ${name}`);
  } else {
    failed++;
    console.log(`❌ ${name}`, extra ?? "");
  }
}

function hasCustodialClaim(src: string): string | null {
  if (src.includes("صندوق امانت") || src.includes("تراکنش امانتی")) return "صندوق امانت";
  if (/پرداخت امن Escrow|Escrow Protection|Escrow System|\(Escrow\)/.test(src)) {
    return "Escrow marketing";
  }
  // Wallet as a product claim — denials like «کیف پول بانکی نیست» are allowed.
  const walletHits = [...src.matchAll(/کیف پول/g)];
  for (const hit of walletHits) {
    const start = Math.max(0, (hit.index ?? 0) - 40);
    const end = Math.min(src.length, (hit.index ?? 0) + 80);
    const window = src.slice(start, end);
    const isDenial =
      window.includes("نیست") ||
      window.includes("ندارد") ||
      window.includes("ایجاد نمی‌کند");
    if (!isDenial) return "کیف پول (بدون نفی)";
  }
  return null;
}

async function main() {
  console.log("\n🗣️  Karixo Financial Language Alignment");
  console.log("==================================================");

  for (const file of MARKETING_FILES) {
    const src = read(file);
    const claim = hasCustodialClaim(src);
    check(`${file}: no custodial Escrow/Wallet marketing claim`, claim === null, claim);
  }

  const terms = read(TERMS_FILE);
  check("Terms never claim صندوق امانت", !terms.includes("صندوق امانت"));
  check("Terms never market Escrow as a product", !/\bEscrow\b/.test(terms));
  check(
    "Terms deny legal escrow / banking / custodial wallet",
    terms.includes("اسکرو قانونی") &&
      terms.includes("بانک") &&
      terms.includes("کیف پول بانکی") &&
      terms.includes("مالک وجوه کاربران محسوب نمی‌شود")
  );
  check(
    "Terms keep payment-mode flexibility (not prepaid-only)",
    terms.includes("کامل، مرحله‌ای یا پس از اتمام") ||
      terms.includes("پیش‌پرداخت اجباری برای همه خدمات نیست")
  );

  check(
    "Status label held_in_escrow is پرداخت محافظت‌شده (not صندوق امانت)",
    getEscrowStatusLabel("held_in_escrow") === "پرداخت محافظت‌شده"
  );
  check(
    "Status label release_requested is درخواست تسویه",
    getEscrowStatusLabel("release_requested") === "درخواست تسویه"
  );
  check(
    "Booking paid label is پرداخت ثبت‌شده",
    getBookingStatusLabel("paid") === "پرداخت ثبت‌شده"
  );

  check(
    "Living AI prompt denies legal escrow and describes protected payment",
    KARIXO_SPECIALIZED_SYSTEM_PROMPT.includes("پرداخت محافظت‌شده") &&
      KARIXO_SPECIALIZED_SYSTEM_PROMPT.includes("اسکرو قانونی نیست") &&
      !KARIXO_SPECIALIZED_SYSTEM_PROMPT.includes("صندوق امانت")
  );

  const support = await karixoAgent.handleSupportChat({
    message: "صندوق امانت چطور کار میکنه؟ پولم امنه؟",
  });
  check(
    "Agent still answers the old-term question with the new model",
    support.category === "escrow_safety" &&
      support.reply.includes("پرداخت محافظت‌شده") &&
      !support.reply.includes("صندوق امانت کاریکسو") &&
      !support.reply.includes("Escrow")
  );
  check(
    "Agent does not claim money is held by KARIXO",
    !support.reply.includes("محفوظ می‌ماند") &&
      !support.reply.includes("قفل") &&
      support.reply.includes("بانک")
  );

  const priceResponse = await karixoAgent.handleSupportChat({
    message: "هزینه تعمیر کولر چقدر می‌شود؟",
  });
  check(
    "Agent refuses unsupported numeric price ranges",
    priceResponse.category === "pricing_estimate" &&
      priceResponse.reply.includes("دادهٔ کافی") &&
      !/[0-9۰-۹]{3,}/.test(priceResponse.reply)
  );

  const footer = read("src/components/layout/Footer.tsx");
  check(
    "Footer links to قوانین، پرداخت و تسویه",
    footer.includes("قوانین، پرداخت و تسویه") && !footer.includes("صندوق امانت")
  );
  check(
    "Specialist dashboard does not promise income guarantee",
    !read("src/app/specialist/dashboard/page.tsx").includes("با تضمین کاریکسو")
  );
  check(
    "Support canned replies do not promise a refund/dispute SLA",
    !read("src/app/support/desk/(panel)/page.tsx").includes("حداکثر تا ۲۴ ساعت") &&
      !read("src/app/support/desk/(panel)/page.tsx").includes("حداکثر تا ۲ ساعت")
  );

  console.log("==================================================");
  console.log(
    failed === 0
      ? `🎉 FINANCIAL LANGUAGE: ${passed}/${passed + failed} PASSED`
      : `⚠️ ${failed} FAILED, ${passed} passed`
  );
  console.log("==================================================\n");
  process.exit(failed > 0 ? 1 : 0);
}

void main();
