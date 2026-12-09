// ─── MOBILE LANDING GEOMETRY ────────────────────────────────────────────────
// Deterministic layout-contract tests (no browser). Guards the mobile
// centering math and the source patterns that caused the RTL/100vw shift.
//
// Browser paint of scrollWidth vs innerWidth is NOT run here — this sandbox
// has no Playwright/Chromium. Do not treat these as visual screenshots.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  MOBILE_BOTTOM_NAV_GUTTER_PX,
  MOBILE_BOTTOM_NAV_MAX_WIDTH_PX,
  MOBILE_VIEWPORTS,
  isHorizontallyCentered,
  mobileBottomNavBox,
} from "@/core/layout/mobileGeometry";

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

const ROOT = process.cwd();
const read = (p: string) => readFileSync(join(ROOT, p), "utf8");

console.log("\n📐 Mobile landing geometry");
console.log("=".repeat(50));

const navSrc = read("src/components/layout/BottomNav.tsx");
const homeSrc = read("src/components/landing/HomeClient.tsx");
const marqueeSrc = read("src/components/landing/LandoMarquee.tsx");
const layoutSrc = read("src/app/layout.tsx");
const cssSrc = read("src/app/globals.css");
const assistantSrc = read("src/components/agent/KarixoAssistantWidget.tsx");
const bentoSrc = read("src/components/landing/InteractiveBentoShowcase.tsx");

const navClass =
  navSrc.match(/className="lg:hidden pointer-events-none[^"]+"/)?.[0] ?? "";
const navInnerClass =
  navSrc.match(/className="pointer-events-auto w-full[^"]+"/)?.[0] ?? "";
const homeClass =
  homeSrc.match(/className="relative flex min-h-screen[^"]+"/)?.[0] ?? "";

check(
  "html is Persian-first RTL (dir=\"rtl\" lang=\"fa\")",
  layoutSrc.includes('lang="fa"') && layoutSrc.includes('dir="rtl"')
);

check(
  "BottomNav does not use 100vw (scrollbar/RTL overflow)",
  !navClass.includes("100vw") && !navInnerClass.includes("100vw") && !navSrc.includes("w-[calc(100vw")
);

check(
  "BottomNav pins both physical edges (inset-x-0) and flex-centers the pill",
  navClass.includes("fixed inset-x-0") &&
    navClass.includes("flex justify-center") &&
    navClass.includes("px-2") &&
    navInnerClass.includes("max-w-[26rem]")
);

check(
  "BottomNav does not use translateX / left-1/2 centering",
  !navClass.includes("left-1/2") &&
    !navClass.includes("-translate-x-1/2") &&
    !navInnerClass.includes("left-1/2")
);

check(
  "BottomNav safe-area only affects the bottom inset",
  navSrc.includes("env(safe-area-inset-bottom") &&
    !navSrc.includes("safe-area-inset-left") &&
    !navSrc.includes("safe-area-inset-right")
);

check(
  "Geometry constants match BottomNav classes (px-2 = 8px, 26rem = 416px)",
  MOBILE_BOTTOM_NAV_GUTTER_PX === 8 && MOBILE_BOTTOM_NAV_MAX_WIDTH_PX === 416
);

const allCentered = MOBILE_VIEWPORTS.every((vw) => {
  const box = mobileBottomNavBox(vw);
  return isHorizontallyCentered(box) && box.left >= MOBILE_BOTTOM_NAV_GUTTER_PX - 0.001;
});
check(
  `BottomNav left === right on ${MOBILE_VIEWPORTS.join("/")}px`,
  allCentered,
  MOBILE_VIEWPORTS.map((vw) => mobileBottomNavBox(vw))
);

const sample = mobileBottomNavBox(390);
check(
  "390px viewport: 8px gutters and 374px pill (not 100vw-16)",
  sample.left === 8 && sample.right === 8 && sample.width === 374
);

const tablet = mobileBottomNavBox(768);
check(
  "768px tablet: 416px pill exactly centered (176px each side)",
  tablet.width === 416 && tablet.left === 176 && tablet.right === 176
);

check(
  "Landing flex column cannot inflate past the viewport (min-w-0 + [&>*]:min-w-0)",
  homeSrc.includes("min-w-0") && homeSrc.includes("[&>*]:min-w-0") && homeSrc.includes("max-w-full")
);

check(
  "Landing wrapper does not use overflow-x (preserves sticky Navbar)",
  homeClass.includes("relative flex min-h-screen") && !/overflow-x-(hidden|clip)/.test(homeClass)
);

check(
  "Marquee is a shrinkable overflow-hidden flex child (min-w-0 max-w-full)",
  marqueeSrc.includes("min-w-0") &&
    marqueeSrc.includes("max-w-full") &&
    marqueeSrc.includes("overflow-hidden")
);

check(
  "Bento decorative orbs are clipped on mobile only (lg:overflow-x-visible)",
  bentoSrc.includes("overflow-x-clip") && bentoSrc.includes("lg:overflow-x-visible")
);

check(
  "html/body cap width at 100% (no 100vw on the document)",
  cssSrc.includes("max-width: 100%") && !cssSrc.includes("100vw")
);

check(
  "Smart Assistant positioning is unchanged (fixed inset-0 + mobile left/top orb)",
  assistantSrc.includes("fixed inset-0") &&
    assistantSrc.includes("left: orbPos?.x") &&
    assistantSrc.includes("BOTTOM_NAV_OFFSET")
);

console.log("=".repeat(50));
console.log(
  failed === 0
    ? `🎉 Mobile landing geometry: ${passed}/${passed + failed} PASSED\n`
    : `⚠️ ${failed} FAILED, ${passed} passed\n`
);
if (failed > 0) process.exit(1);
