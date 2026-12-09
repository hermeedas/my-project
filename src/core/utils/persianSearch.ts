// ─── KARIXO PERSIAN-ROBUST SEARCH ─────────────────────────────────────────
// Normalizes Persian/Arabic text variants so search matches regardless of:
//   - ي (Arabic Yeh) vs ی (Persian Yeh), ك (Arabic Kaf) vs ک (Persian Kaf)
//   - ZWNJ / نیم‌فاصله, ZWJ and directional marks
//   - Persian / Arabic-Indic / ASCII digits
//   - Latin case differences
//
// IMPORTANT: every substitution below is a single-character-to-single-
// character mapping. This keeps `normalizePersian(text)` exactly the same
// length (in UTF-16 code units) as `text`, which means offsets found in the
// normalized string are always valid offsets into the ORIGINAL string —
// this is what makes highlight-range mapping correct and cheap.

const CHAR_MAP: Record<string, string> = {
  // Arabic ↔ Persian letterforms
  "ي": "ی",
  "ك": "ک",
  "ة": "ه",
  "أ": "ا",
  "إ": "ا",
  "آ": "ا",
  // Arabic-Indic digits → ASCII
  "٠": "0", "١": "1", "٢": "2", "٣": "3", "٤": "4",
  "٥": "5", "٦": "6", "٧": "7", "٨": "8", "٩": "9",
  // Persian digits → ASCII
  "۰": "0", "۱": "1", "۲": "2", "۳": "3", "۴": "4",
  "۵": "5", "۶": "6", "۷": "7", "۸": "8", "۹": "9",
  // Invisible formatting characters (incl. نیم‌فاصله / ZWNJ) → space
  "\u200c": " ",
  "\u200d": " ",
  "\u200e": " ",
  "\u200f": " ",
  "\u0640": " ", // Arabic tatweel
};

/** Normalizes a single string while preserving its UTF-16 length exactly. */
export function normalizePersian(input: string): string {
  let out = "";
  for (const ch of input) {
    out += (CHAR_MAP[ch] ?? ch).toLowerCase();
  }
  return out;
}

/** True when `query` appears anywhere inside `text`, ignoring the variants above. */
export function matchesQuery(text: string, query: string): boolean {
  const q = normalizePersian(query.trim());
  if (!q) return true;
  return normalizePersian(text).includes(q);
}

// Persian stop-words + possessive suffixes stripped before token matching so
// colloquial queries («کولرم خراب شده», «برای مادرم یه پرستار میخوام») can
// match the taxonomy terms instead of failing on function words.
const STOP_WORDS = new Set([
  "برای", "یه", "یک", "یکی", "میخوام", "می‌خوام", "میخواهم", "میخواستم", "باید",
  "کسی", "چیزی", "لطفا", "لطفاً", "باشه", "هست", "هستم", "دارم", "داره",
  "نیاز", "به", "از", "در", "که", "و", "با", "را", "این", "آن", "من", "تو",
  "الان", "امروز", "فردا", "بعد", "الان", "نزدیک", "من", "مون", "خونه",
  "میخام", "خواهم", "کردن", "کنم", "بکنم", "بکن", "انجام", "حالا", "همین",
]);

/** Normalized tokens of a phrase with stop-words and possessive suffixes removed. */
export function tokenizeQuery(query: string): string[] {
  const normalized = normalizePersian(query)
    .replace(/[،.;:!؟?()\[\]{}\"'«»]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  const tokens = normalized.split(" ");
  const cleaned: string[] = [];
  for (const raw of tokens) {
    // Strip possessive suffixes: «کولرم» → «کولر», «ماشینت» → «ماشین»
    let t = raw;
    if (t.endsWith("م") && t.length > 3) t = t.slice(0, -1);
    else if (t.endsWith("ت") && t.length > 3) t = t.slice(0, -1);
    else if (t.endsWith("ش") && t.length > 3) t = t.slice(0, -1);
    if (t.length >= 3 && !STOP_WORDS.has(t)) cleaned.push(t);
  }
  return cleaned;
}

/**
 * Colloquial-tolerant matcher used by the global search. Falls back through:
 *   1. exact one-way substring (matchesQuery semantics)
 *   2. two-way substring — the whole query contains the whole term
 *      («کولر گازی» typed inside a longer sentence)
 *   3. token intersection — every meaningful query token (len ≥ 3, stop-words
 *      and possessive suffixes stripped) appears in the term. AND semantics
 *      keeps this precise: a 3-token query must match all 3 tokens.
 */
export function matchesQuerySmart(text: string, query: string): boolean {
  if (matchesQuery(text, query)) return true;
  const q = normalizePersian(query.trim());
  const t = normalizePersian(text).trim();
  if (!q || !t) return true;
  if (t.length >= 3 && q.includes(t)) return true;
  const tokens = tokenizeQuery(query);
  if (tokens.length < 2) return false;
  return tokens.every((tok) => t.includes(tok));
}

/**
 * Builds an ILIKE pattern from a RAW (un-normalized) query that tolerates the
 * same Persian variants as `matchesQuery`, for DB-side searching where stored
 * values are not normalized (P3 — no generated column, no regex).
 *
 * WHY ILIKE AND NOT REGEX: the local test database is initialized as
 * SQL_ASCII with C collation, where the regex engine works byte-by-byte and
 * `.`/bracket classes cannot span multi-byte UTF-8 characters. ILIKE `%...%`
 * is byte-safe on both SQL_ASCII and UTF-8 (production) databases, stays
 * trgm-GIN-index eligible for the plain substring part, and matches exactly
 * the semantics the approved plan chose ("normalize the query, apply ilike").
 *
 *   - The query is normalized to the PERSIAN canonical form (ي→ی, ك→ک, ة→ه,
 *     أ/إ→ا, all digit forms → ASCII, ZWNJ/ZWJ/tatweel → space) so Arabic-form
 *     or half-spaced queries match Persian-form storage — the same robustness
 *     the old in-memory matchesQuery provided.
 *   - NOTE: آ (alef-madda) is deliberately NOT folded to ا here. matchesQuery
 *     normalizes BOTH sides (آ→ا), which is safe in memory; but for ILIKE only
 *     the query side is normalized, so folding آ→ا would make "نوآزمون" search
 *     for "نوازمون" and miss stored "نوآزمون". Keeping آ literal keeps the
 *     exact form working (the overwhelmingly common way Persian users type).
 *   - Spaces (incl. ZWNJ/ZWJ/tatweel after normalization) become `%`
 *     wildcards, so "کولر گازی" (half-spaced) matches stored "کولر گازی" and
 *     vice versa.
 *   - ILIKE metacharacters (`%`, `_`, `\`) in user input are escaped so the
 *     pattern can never widen beyond the intended substring.
 *   - Known parity limitation (same as pre-existing behavior): a query typed
 *     WITHOUT a half-space (e.g. "کولرگازی") does not match storage WITH a
 *     half-space ("کولر\u200cگازی"), because ILIKE cannot express "optional
 *     joiner" without regex. Users searching with نیم‌فاصله (as the UI and
 *     stored data use it) are fully covered.
 */
export function buildPersianLikePattern(query: string): string {
  // Persian-canonical map: Arabic letterforms → Persian, digits → ASCII,
  // invisible joiners → space. آ intentionally absent (see doc comment).
  const DB_QUERY_MAP: Record<string, string> = {
    "\u064a": "\u06cc", // ي → ی
    "\u0643": "\u06a9", // ك → ک
    "\u0629": "\u0647", // ة → ه
    "\u0623": "\u0627", // أ → ا
    "\u0625": "\u0627", // إ → ا
    "\u0660": "0", "\u0661": "1", "\u0662": "2", "\u0663": "3", "\u0664": "4",
    "\u0665": "5", "\u0666": "6", "\u0667": "7", "\u0668": "8", "\u0669": "9",
    "\u06f0": "0", "\u06f1": "1", "\u06f2": "2", "\u06f3": "3", "\u06f4": "4",
    "\u06f5": "5", "\u06f6": "6", "\u06f7": "7", "\u06f8": "8", "\u06f9": "9",
    "\u200c": " ", "\u200d": " ", "\u200e": " ", "\u200f": " ", "\u0640": " ",
  };
  const q = query.trim().toLowerCase();
  if (!q) return "%";
  let out = "%";
  for (const ch of q) {
    if (ch === "%" || ch === "_" || ch === "\\") {
      out += `\\${ch}`;
    } else if (DB_QUERY_MAP[ch] === " ") {
      out += "%";
    } else {
      out += DB_QUERY_MAP[ch] ?? ch;
    }
  }
  out += "%";
  return out;
}

/**
 * Returns every [start, end) range (in ORIGINAL string offsets) where
 * `query` matches inside `text`. Used to highlight matched substrings.
 */
export function getHighlightRanges(text: string, query: string): Array<[number, number]> {
  const q = normalizePersian(query.trim());
  if (!q) return [];
  const t = normalizePersian(text);
  const ranges: Array<[number, number]> = [];
  let from = 0;
  while (from <= t.length - q.length) {
    const idx = t.indexOf(q, from);
    if (idx === -1) break;
    ranges.push([idx, idx + q.length]);
    from = idx + q.length;
  }
  return ranges;
}

/** Simple relevance score: exact > starts-with > contains. Lower is better. */
export function relevanceScore(text: string, query: string): number {
  const t = normalizePersian(text);
  const q = normalizePersian(query.trim());
  if (!q) return 2;
  if (t === q) return 0;
  if (t.startsWith(q)) return 1;
  return 2;
}
