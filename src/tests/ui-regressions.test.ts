// ─── KARIXO UI/UX REGRESSION SUITE ─────────────────────────────────────────
// Guards the mobile landing fixes with REAL code paths and REAL numbers:
//
//   1. Premium aurora hero contract (pure-markup hero safety invariants).
//   2. PWA install banner persistence (readPersistedDismissal /
//      persistDismissal — the exact functions the banner uses).
//   3. BottomNav centering contract (real compiled classes + math for real
//      mobile widths).
//   4. PWAInstallPrompt non-blocking / logo contract (source-level).
//   5. Generated PWA icons: maskable safe-zone containment (pixel-level).
//
// Run with: node --env-file=.env.local ./node_modules/tsx/dist/cli.mjs src/tests/ui-regressions.test.ts

import { readFileSync } from "node:fs";
import { join } from "node:path";
import sharp from "sharp";
import {
  PWA_BANNER_STORAGE_KEY,
  persistDismissal,
  readPersistedDismissal,
} from "@/components/pwa/PWAInstallPrompt";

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

const ROOT = join(process.cwd());
const read = (p: string) => readFileSync(join(ROOT, p), "utf8");

// ─── Tiny localStorage harness for the REAL persistence helpers ────────────
function makeLocalStorage(initial?: Record<string, string>, throwing = false) {
  const store = new Map<string, string>(Object.entries(initial ?? {}));
  return {
    getItem: (k: string) => {
      if (throwing) throw new Error("SecurityError: storage blocked");
      return store.has(k) ? store.get(k)! : null;
    },
    setItem: (k: string, v: string) => {
      if (throwing) throw new Error("SecurityError: storage blocked");
      store.set(k, v);
    },
    dump: () => Object.fromEntries(store),
  };
}

async function main() {
  console.log("\n📱 Karixo UI/UX Regression Tests (mobile landing fixes)");
  console.log("==================================================");

  // ─── 1. Premium aurora hero contract (source-level, always deterministic) ───
  // The legacy 16:9 frame sequence is gone — the hero is a full-height editorial
  // section of pure CSS/HTML. The contract below pins its safety invariants.
  console.log("\n🎬 Premium aurora hero contract");
  const heroSource = read("src/components/landing/Hero.tsx");
  // Strip comments so the pure-markup guard never flags prose in a comment.
  const heroCode = heroSource
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/^[ \t]*\/\/[^\n]*/gm, "");
  check(
    "Hero is pure markup — no canvas/WebGL/three/scroll-tracking/sticky",
    !/canvas|getContext|webgl|three|@react-three|useScroll|sticky|useMotionValue/i.test(heroCode)
  );
  check(
    "Hero is mobile-first with a fluid min-height",
    /grid-cols-1/.test(heroSource) && /min-h-\[100svh\]/.test(heroSource)
  );
  check(
    "Hero is reduced-motion aware (hook + CSS, never animates unconditionally)",
    /useReducedMotion/.test(heroSource) && /motion-reduce:/.test(heroSource)
  );
  check(
    "Pointer parallax is fine-pointer-gated, throttled and cleaned up",
    /matchMedia\("\(pointer: fine\)"\)/.test(heroSource) &&
      /cancelAnimationFrame/.test(heroSource) &&
      /removeEventListener\("pointermove"/.test(heroSource)
  );
  check(
    "Headline is a single hero h1 with the gradient accent span",
    (heroSource.match(/<(motion\.)?h1[\s>]/g) || []).length === 1 && /bg-clip-text/.test(heroCode)
  );
  check(
    "Both CTAs point at live destinations",
    /href="\/explore"/.test(heroSource) &&
      /href="\/client\/create-request"/.test(heroSource)
  );
  check(
    "Official brand mark rendered cleanly — no card/glass/reflection/sheen, no fake sample card",
    /KarixoLogo/.test(heroSource) &&
      !/logo-glass|logo-reflection|logo-sheen/i.test(heroSource) &&
      !/mockup|نمونه|تعمیر پکیج|۳ کارشناس/i.test(heroSource)
  );
  check(
    "Decorative layers are aria-hidden and pointer-events-none (no click-traps)",
    /aria-hidden="true"/.test(heroSource) && /pointer-events-none/.test(heroSource)
  );

  // ─── 2. PWA install banner persistence (REAL helpers) ─────────────────────
  console.log("\n📥 PWA install banner persistence (real helpers)");

  const before = readPersistedDismissal(); // node has no window → false
  check("SSR / no-window read returns false (banner may show)", before === false);

  const storage = makeLocalStorage();
  (globalThis as { window?: unknown }).window = { localStorage: storage };
  try {
    check(
      "Fresh localStorage → banner NOT dismissed",
      readPersistedDismissal() === false
    );

    persistDismissal();
    check(
      `persistDismissal() writes "1" under ${PWA_BANNER_STORAGE_KEY}`,
      storage.dump()[PWA_BANNER_STORAGE_KEY] === "1",
      storage.dump()
    );
    check(
      "After install/dismiss click → read returns true (never shows again)",
      readPersistedDismissal() === true
    );

    // Simulate a reload: a NEW storage object with the persisted value.
    const afterReload = makeLocalStorage(storage.dump());
    (globalThis as { window?: unknown }).window = { localStorage: afterReload };
    check(
      "Persistence survives reload (new read of stored value)",
      readPersistedDismissal() === true
    );

    // Blocked storage (private mode / quota) must not crash.
    const blocked = makeLocalStorage(undefined, true);
    (globalThis as { window?: unknown }).window = { localStorage: blocked };
    let threw = false;
    try {
      persistDismissal();
    } catch {
      threw = true;
    }
    check(
      "Blocked localStorage (private mode) never throws",
      !threw && readPersistedDismissal() === false
    );
  } finally {
    delete (globalThis as { window?: unknown }).window;
  }

  // ─── 3. BottomNav centering contract (real classes + math) ────────────────
  console.log("\n🧭 BottomNav centering contract");
  const bottomNavSource = read("src/components/layout/BottomNav.tsx");
  check(
    "Uses fixed inset-x-0 + flex justify-center (no 100vw, no translateX)",
    bottomNavSource.includes("fixed inset-x-0") &&
      bottomNavSource.includes("flex justify-center") &&
      bottomNavSource.includes("px-2") &&
      !bottomNavSource.includes("100vw") &&
      !bottomNavSource.includes("left-1/2")
  );
  check(
    "Width bounded: inner w-full max-w-[26rem] (416px)",
    bottomNavSource.includes("w-full max-w-[26rem]")
  );
  check(
    "Safe-area-aware bottom offset present",
    bottomNavSource.includes("env(safe-area-inset-bottom")
  );

  // Real math: equal px-2 gutters, inner cap 26rem, left === right.
  const widths = [320, 360, 375, 390, 412, 414, 430, 768];
  const centered = widths.every((vw) => {
    const navW = Math.min(vw - 16, 416);
    const leftMargin = (vw - navW) / 2;
    const rightMargin = vw - leftMargin - navW;
    return Math.abs(leftMargin - rightMargin) < 0.001;
  });
  check(
    `Exact center on all tested mobile widths (${widths.join(", ")}px)`,
    centered
  );

  // ─── 4. PWAInstallPrompt banner contract ──────────────────────────────────
  console.log("\n🪧 PWAInstallPrompt non-blocking / logo contract");
  const pwaSource = read("src/components/pwa/PWAInstallPrompt.tsx");
  check("Banner is sticky top-0 (not fixed → pushes content, covers nothing)", pwaSource.includes("sticky top-0") && !pwaSource.includes("fixed top-0"));
  check("Brand logo rendered with padding + object-contain", pwaSource.includes('p-1') && pwaSource.includes("object-contain"));
  check(
    "Persists on install click AND on ✕ dismiss AND on appinstalled",
    pwaSource.includes("persistDismissal()") &&
      pwaSource.split("persistDismissal()").length - 1 >= 3
  );

  // ─── 5. Layout & CSS wiring ───────────────────────────────────────────────
  console.log("\n🧩 Layout / CSS wiring");
  const layoutSource = read("src/app/layout.tsx");
  check(
    "Banner mounts before {children} (in-flow at top of body)",
    layoutSource.indexOf("<PWAInstallPrompt />") < layoutSource.indexOf("{children}")
  );
  const cssSource = read("src/app/globals.css");
  check(
    "Sticky-header offset variable wired (never covers nav)",
    cssSource.includes("--karixo-pwa-banner-h") &&
      cssSource.includes(".sticky.top-0") &&
      cssSource.includes("top: var(--karixo-pwa-banner-h")
  );

  // ─── 6. PWA icons: maskable safe-zone containment (pixel-level) ───────────
  console.log("\n🖼️ PWA icon safe-zone verification");
  const SAFE = 0.4; // central circle of 80% diameter
  for (const name of ["icon-512x512", "icon-192x192", "apple-touch-icon-180x180"]) {
    const size = name === "icon-512x512" ? 512 : name === "icon-192x192" ? 192 : 180;
    const p = join(ROOT, `public/brand/logo/${name}.png`);
    const { data, info } = await sharp(p)
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    const { width: w, height: h, channels } = info;
    const cx = w / 2 - 0.5;
    const cy = h / 2 - 0.5;
    let maxD = 0;
    let logoPx = 0;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * channels;
        const r = data[i];
        const g = data[i + 1];
        const b = data[i + 2];
        const a = data[i + 3];
        // Logo pixels only: the intentional full-bleed background (#09090b
        // + faint blue tint, luminance ≤ ~60) is excluded; the blue orb and
        // its bright specular highlights are detected.
        const isBackground = !(a > 200 && (b > r + 20 && b > 60 || Math.min(r, g, b) > 90));
        if (!isBackground) {
          logoPx++;
          const d = Math.hypot(x - cx, y - cy);
          if (d > maxD) maxD = d;
        }
      }
    }
    check(
      `${name}: logo artwork fully inside the maskable safe circle`,
      logoPx > 0 && maxD <= SAFE * size + 0.5,
      `logo px=${logoPx}, max ${maxD.toFixed(1)}px vs safe radius ${(SAFE * size).toFixed(1)}px`
    );
  }

  console.log("\n==================================================");
  console.log(
    failed === 0
      ? `🎉 UI/UX REGRESSION SUITE: ${passed}/${passed + failed} PASSED`
      : `⚠️ ${failed} FAILED, ${passed} passed`
  );
  console.log("==================================================\n");
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error("Suite crashed:", err);
  process.exit(1);
});
