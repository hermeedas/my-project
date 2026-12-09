// ─── KARIXO GOOGLE SEARCH CONSOLE INGESTION ─────────────────────────────────
// Reads REAL Google Search Console performance data when it is available, and
// degrades gracefully (empty dataset) when it is not. It NEVER fabricates
// queries, impressions, clicks, CTR, or positions — if there is no export, the
// opportunity model (opportunityModel.ts) falls back to real marketplace supply
// signals instead of inventing search volume.
//
// HOW TO CONNECT REAL DATA (either path works, no code change required):
//   1) CSV export — In Search Console → Performance → Export → CSV. Drop the
//      unzipped files into `data/gsc/`:
//         data/gsc/Queries.csv   (columns: Query, Clicks, Impressions, CTR, Position)
//         data/gsc/Pages.csv     (columns: Page,  Clicks, Impressions, CTR, Position)
//      (The «Queries.csv» / «Pages.csv» names are what GSC's ZIP produces.)
//   2) JSON — write `data/gsc/performance.json` shaped like GscDataset below
//      (e.g. from the Search Console API `searchanalytics.query`).
//
// The `data/gsc/` directory is git-ignored (see .gitignore) so real, private
// search data is never committed to the repo.

import { promises as fs } from "node:fs";
import path from "node:path";

export interface GscQueryRow {
  query: string;
  clicks: number;
  impressions: number;
  ctr: number; // 0..1
  position: number;
}

export interface GscPageRow {
  page: string;
  clicks: number;
  impressions: number;
  ctr: number;
  position: number;
}

export interface GscDataset {
  queries: GscQueryRow[];
  pages: GscPageRow[];
  /** Where the data came from — for transparency in the report/UI. */
  source: "csv" | "json" | "none";
  /** ISO date this dataset was loaded/exported, if known. */
  loadedAt: string;
}

const GSC_DIR = path.join(process.cwd(), "data", "gsc");

const EMPTY: GscDataset = { queries: [], pages: [], source: "none", loadedAt: "" };

/** Parse a percentage/number cell from a GSC CSV ("12.34%" → 0.1234, "3" → 3). */
function parseNum(cell: string | undefined): number {
  if (!cell) return 0;
  const s = cell.trim().replace(/,/g, "").replace(/%$/, "");
  const n = Number(s);
  if (!Number.isFinite(n)) return 0;
  // CTR cells are percentages in GSC exports.
  return n;
}

/** Minimal, dependency-free CSV line splitter (handles quoted fields). */
function splitCsvLine(line: string): string[] {
  const out: string[] = [];
  let cur = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else inQuotes = !inQuotes;
    } else if (ch === "," && !inQuotes) {
      out.push(cur);
      cur = "";
    } else cur += ch;
  }
  out.push(cur);
  return out;
}

async function readCsv(file: string): Promise<string[][] | null> {
  try {
    const raw = await fs.readFile(file, "utf8");
    const lines = raw.split(/\r?\n/).filter((l) => l.trim().length > 0);
    if (lines.length < 2) return null;
    return lines.map(splitCsvLine);
  } catch {
    return null;
  }
}

function toQueryRows(rows: string[][]): GscQueryRow[] {
  const [, ...body] = rows; // drop header
  return body
    .map((r) => ({
      query: (r[0] ?? "").trim(),
      clicks: parseNum(r[1]),
      impressions: parseNum(r[2]),
      ctr: parseNum(r[3]) / 100,
      position: parseNum(r[4]),
    }))
    .filter((r) => r.query.length > 0);
}

function toPageRows(rows: string[][]): GscPageRow[] {
  const [, ...body] = rows;
  return body
    .map((r) => ({
      page: (r[0] ?? "").trim(),
      clicks: parseNum(r[1]),
      impressions: parseNum(r[2]),
      ctr: parseNum(r[3]) / 100,
      position: parseNum(r[4]),
    }))
    .filter((r) => r.page.length > 0);
}

/**
 * Load the real GSC dataset if present. Order of preference: JSON, then CSV.
 * Returns an EMPTY dataset (source:"none") when nothing is available — callers
 * must handle the no-data case without fabricating numbers.
 */
export async function loadGscDataset(): Promise<GscDataset> {
  // 1) JSON (Search Console API shape)
  try {
    const raw = await fs.readFile(path.join(GSC_DIR, "performance.json"), "utf8");
    const parsed = JSON.parse(raw) as Partial<GscDataset>;
    if (Array.isArray(parsed.queries) || Array.isArray(parsed.pages)) {
      return {
        queries: (parsed.queries ?? []).filter((q) => q && q.query),
        pages: (parsed.pages ?? []).filter((p) => p && p.page),
        source: "json",
        loadedAt: parsed.loadedAt || new Date().toISOString(),
      };
    }
  } catch {
    // no JSON — try CSV
  }

  // 2) CSV (GSC export ZIP contents)
  const [q, p] = await Promise.all([
    readCsv(path.join(GSC_DIR, "Queries.csv")),
    readCsv(path.join(GSC_DIR, "Pages.csv")),
  ]);
  if (q || p) {
    return {
      queries: q ? toQueryRows(q) : [],
      pages: p ? toPageRows(p) : [],
      source: "csv",
      loadedAt: new Date().toISOString(),
    };
  }

  return EMPTY;
}

/** True when real GSC data is present (used to switch the model's mode). */
export function hasGscData(ds: GscDataset): boolean {
  return ds.source !== "none" && (ds.queries.length > 0 || ds.pages.length > 0);
}
