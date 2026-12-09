import { readFile } from "node:fs/promises";
import { join } from "node:path";

type OgFontWeight = 400 | 700 | 900;

export type OgFont = {
  name: string;
  data: Buffer;
  weight: OgFontWeight;
  style: "normal";
};

const FONT_DIR = join(process.cwd(), "node_modules/@fontsource/vazirmatn/files");

/**
 * Load the already-installed Vazirmatn WOFF files for `next/og`.
 *
 * Satori (inside ImageResponse) cannot render Persian with the default Geist
 * TTF. Missing glyphs trigger a Google Fonts download of Noto at prerender —
 * that 400 / GSUB crash is what failed the serverless deploy. Two family names cover
 * Arabic + Latin so no network fallback runs.
 *
 * Paths are plain filesystem reads (not `require.resolve`) so Turbopack does
 * not try to bundle the WOFF files as modules.
 */
function readWoff(file: string): Promise<Buffer> {
  return readFile(join(FONT_DIR, file));
}

let cached: Promise<OgFont[]> | undefined;

export function loadOgFonts(): Promise<OgFont[]> {
  cached ??= Promise.all([
    pack("Vazirmatn", "vazirmatn-arabic-400-normal.woff", 400),
    pack("Vazirmatn", "vazirmatn-arabic-700-normal.woff", 700),
    pack("Vazirmatn", "vazirmatn-arabic-900-normal.woff", 900),
    pack("VazirmatnLatin", "vazirmatn-latin-400-normal.woff", 400),
    pack("VazirmatnLatin", "vazirmatn-latin-700-normal.woff", 700),
    pack("VazirmatnLatin", "vazirmatn-latin-900-normal.woff", 900),
  ]);
  return cached;
}

async function pack(name: string, file: string, weight: OgFontWeight): Promise<OgFont> {
  return {
    name,
    data: await readWoff(file),
    weight,
    style: "normal",
  };
}

export const OG_FONT_FAMILY = "Vazirmatn, VazirmatnLatin";
