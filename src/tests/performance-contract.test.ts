// ─── PERFORMANCE CONTRACT — idle work stays idle ───────────────────────────
// These deterministic checks guard the hottest paths without requiring a
// browser/GPU. Browser paint/FPS checks remain the e2e suite's responsibility.

import { readFileSync } from "node:fs";
import { join } from "node:path";

let passed = 0;
let failed = 0;
function check(name: string, condition: boolean, detail?: unknown) {
  if (condition) {
    passed++;
    console.log(`✅ ${name}`);
  } else {
    failed++;
    console.log(`❌ ${name}`, detail ?? "");
  }
}

const read = (path: string) => readFileSync(join(process.cwd(), path), "utf8");
const heroSource = read("src/components/landing/Hero.tsx");
// Strip comments so prose never counts as code behavior.
const hero = heroSource.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^[ \t]*\/\/[^\n]*/gm, "");
const smoothScroll = read("src/components/landing/SmoothScrollProvider.tsx");
const cursor = read("src/components/ui/PremiumCursor.tsx");
const landingCursor = read("src/components/landing/InteractiveCursor.tsx");
const marquee = read("src/components/landing/LandoMarquee.tsx");
const estimator = read("src/components/landing/InstantPriceEstimator.tsx");
const home = read("src/components/landing/HomeClient.tsx");
const trust = read("src/components/landing/TrustStatsBento.tsx");
const bento = read("src/components/landing/InteractiveBentoShowcase.tsx");
const feed = read("src/components/landing/LiveCommunityFeed.tsx");

console.log("\n⚡ Performance contracts");
console.log("=".repeat(58));

check(
  "the hero is pure markup with no WebGL/canvas, no scroll-pinned track and no three.js",
  !/<canvas|getContext|webgl|three|@react-three|useScroll|useMotionValueEvent/i.test(hero) &&
    !/\bsticky\b|\bh-\d{3,}vh\b|\bh-screen\b/.test(hero) &&
    !/requestIdleCallback|IntersectionObserver/.test(hero)
);
check(
  "the hero honours reduced motion and never animates unconditionally",
  /useReducedMotion/.test(hero) && /motion-reduce:/.test(hero)
);
check(
  "pointer parallax is pointer-fine-gated, rAF-throttled and cleaned up",
  /matchMedia\("\(pointer: fine\)"\)/.test(hero) &&
    /cancelAnimationFrame/.test(hero) &&
    /removeEventListener\("pointermove"/.test(hero) &&
    /if \(!raf\) raf = requestAnimationFrame\(apply\)/.test(hero)
);
check(
  "the hero renders every interactive element through semantic components with ARIA landmarks",
  /aria-label="کاریکسو/.test(heroSource) &&
    /<Link\s+href="\/explore"/.test(heroSource) &&
    /<Link\s+href="\/client\/create-request"/.test(heroSource) &&
    !/<Button\b/.test(heroSource) &&
    /href="#home-featured-specialists"/.test(heroSource) &&
    /aria-hidden="true"/.test(heroSource)
);
check(
  "homepage remounts only the hero client component and no legacy hero renderer",
  /<Hero \/>/.test(home) && !/HeroIgloo|heroIgloo|HeroConstellation|FrameSequenceCanvas/.test(home)
);
check(
  "the hero renders the official brand mark clean — no glass card, no fake sample card",
  /KarixoLogo/.test(heroSource) &&
    /hero-logo/.test(heroSource) &&
    !/logo-glass|logo-reflection|logo-sheen|mockup|AvatarChip|sample|نمونه/i.test(hero)
);
check(
  "Lenis runs RAF only while it is smoothing a scroll and has no permanent loop",
  /lenis\.on\("virtual-scroll",\s*scheduleFrame\)/.test(smoothScroll) &&
    /lenis\.isScrolling === "smooth"/.test(smoothScroll) &&
    /prefers-reduced-motion: reduce/.test(smoothScroll) &&
    !/function raf\([^)]*\)[\s\S]*requestAnimationFrame\(raf\)/.test(smoothScroll)
);
check(
  "the custom cursor RAF wakes on pointer movement and stops at rest",
  /if \(!raf\) raf = requestAnimationFrame\(animate\)/.test(cursor) &&
    /if \(Math\.abs\(mouseX - cursorX\) > 0\.35[\s\S]*?raf = requestAnimationFrame\(animate\)/.test(cursor) &&
    cursor.indexOf("if (!raf)") < cursor.indexOf('window.addEventListener("mousemove')
);
check(
  "homepage data loading no longer updates the whole page from the hero",
  !/fetch\("\/api\/explore\/specialists"\)/.test(home) && !/setSpecialists/.test(home)
);
check(
  "featured-specialist data waits until its section approaches the viewport",
  /IntersectionObserver/.test(bento) && /rootMargin:\s*"600px 0px"/.test(bento) &&
    /AbortController/.test(bento)
);
check(
  "the fake activity ticker is not rendered or animated without a live event source",
  /return null/.test(feed) && !/setInterval|requestAnimationFrame|framer-motion|TXN-/.test(feed) &&
    !/LiveCommunityFeed/.test(home)
);
check(
  "landing cursor uses delegated pointer events without MutationObserver rescans",
  /pointermove/.test(landingCursor) && /pointerover/.test(landingCursor) &&
    !/MutationObserver|querySelectorAll/.test(landingCursor)
);
check(
  "homepage marquee is static rather than a permanent animation loop",
  !/framer-motion|animate=|requestAnimationFrame|setInterval/.test(marquee)
);
check(
  "homepage price guidance carries no client-side synthetic benchmark table",
  !/CATEGORY_PRICE_RANGES|baseMin|avgOffers|useState/.test(estimator)
);
check(
  "the landing composition and trust block remain server-rendered",
  !/^"use client"/m.test(home) && !/^"use client"/m.test(trust) && !/CountUp/.test(home)
);

console.log("=".repeat(58));
console.log(failed === 0 ? `🎉 PERFORMANCE: ${passed}/${passed + failed} PASSED\n` : `⚠️ ${failed} FAILED, ${passed} passed\n`);
if (failed > 0) process.exit(1);
