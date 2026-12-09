#!/usr/bin/env node
// ─── KARIXO PWA ICON GENERATOR ─────────────────────────────────────────────
// Regenerates the PWA/app icons in public/brand/logo with correct
// maskable-safe-zone padding.
//
// Why this exists:
//   The previous icons placed the logo artwork on a transparent canvas at
//   ~82% of the canvas width. Solid logo pixels reached the artwork bbox
//   corners, which sit OUTSIDE the maskable safe zone (central circle of
//   80% canvas diameter). Android launchers / iOS therefore cropped the
//   logo — the home-screen icon looked zoomed in and distorted.
//
// What it produces:
//   - Full-bleed brand background (#09090b with a subtle blue radial tint),
//     as recommended for maskable icons.
//   - The ENTIRE logo artwork (every opaque pixel) scaled so it fits inside
//     the maskable safe circle — object-contain semantics: centered, padded,
//     never cropped, never zoomed.
//   - Sizes: 512, 192, 180 (iOS touch icon), 32 and 16 (favicons).
//
// Run:  node scripts/generate-pwa-icons.mjs
import sharp from "sharp";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const LOGO_DIR = path.resolve(__dirname, "../public/brand/logo");

const SOURCE = path.join(LOGO_DIR, "karixo-logo.png");
const OUTPUTS = [
  { file: "icon-512x512.png", size: 512 },
  { file: "icon-192x192.png", size: 192 },
  { file: "apple-touch-icon-180x180.png", size: 180 },
  { file: "favicon-32x32.png", size: 32 },
  { file: "favicon-16x16.png", size: 16 },
];

// Artwork bounding box inside the 1254x1254 source (opaque pixels).
const BBOX = { left: 133, top: 117, width: 1026, height: 1019 };
// Max distance from the artwork center of ANY visible (alpha>5) pixel,
// including the faintest glow — the strictest containment bound.
const MAX_ART_RADIUS = 653.76;
// Maskable safe zone: central circle with 80% of the canvas diameter.
const SAFE_RADIUS_FRACTION = 0.4;
// Safety margin so resize interpolation/rounding can never push a pixel
// outside the safe circle (observed overshoot without it: ~0.3%).
const SCALE_SAFETY = 0.965;

// Full-bleed brand background: #09090b + a faint blue radial tint for depth.
function backgroundSvg(size) {
  return Buffer.from(`<svg width="${size}" height="${size}" xmlns="http://www.w3.org/2000/svg">
    <rect width="${size}" height="${size}" fill="#09090b"/>
    <defs>
      <radialGradient id="g" cx="50%" cy="42%" r="75%">
        <stop offset="0%" stop-color="#2563eb" stop-opacity="0.14"/>
        <stop offset="55%" stop-color="#2563eb" stop-opacity="0.05"/>
        <stop offset="100%" stop-color="#09090b" stop-opacity="0"/>
      </radialGradient>
    </defs>
    <rect width="${size}" height="${size}" fill="url(#g)"/>
  </svg>`);
}

async function buildIcon(size) {
  // Scale so the farthest opaque pixel lands inside the safe circle with
  // margin (SCALE_SAFETY) for interpolation/rounding.
  const safeRadius = SAFE_RADIUS_FRACTION * size;
  const scale = (safeRadius / MAX_ART_RADIUS) * SCALE_SAFETY;
  const logoWidth = Math.max(8, Math.round(BBOX.width * scale));

  const logo = await sharp(SOURCE)
    .extract(BBOX)
    .resize({ width: logoWidth, height: logoWidth, fit: "inside" })
    .png()
    .toBuffer();

  const bg = await sharp(backgroundSvg(size)).png().toBuffer();

  const icon = await sharp(bg)
    .composite([{ input: logo, gravity: "center" }])
    .png()
    .toBuffer();

  return { icon, logo, size, safeRadius };
}

// Verify: composite the scaled logo alone onto a TRANSPARENT canvas and
// confirm no opaque pixel falls outside the maskable safe circle.
async function verify(logoBuffer, size, safeRadius) {
  const { data, info } = await sharp({
    create: { width: size, height: size, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } },
  })
    .composite([{ input: logoBuffer, gravity: "center" }])
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  const { width: w, height: h, channels } = info;
  const cx = w / 2 - 0.5;
  const cy = h / 2 - 0.5;
  let maxD = 0;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const a = data[(y * w + x) * channels + 3];
      if (a > 5) {
        const d = Math.hypot(x - cx, y - cy);
        if (d > maxD) maxD = d;
      }
    }
  }
  const ok = maxD <= safeRadius + 0.5;
  console.log(
    `  verify: farthest logo px ${maxD.toFixed(1)}px vs safe radius ${safeRadius.toFixed(1)}px → ${ok ? "OK ✓" : "EXCEEDS ✗"}`
  );
  return ok;
}

async function main() {
  console.log("KARIXO PWA icon generator — maskable-safe-zone padding");
  for (const { file, size } of OUTPUTS) {
    const dest = path.join(LOGO_DIR, file);
    const { icon, logo, safeRadius } = await buildIcon(size);
    await sharp(icon).toFile(dest);
    console.log(`✓ wrote ${file}`);
    await verify(logo, size, safeRadius);
  }
  console.log("Done.");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
