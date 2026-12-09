// ─── KARIXO RUNTIME CATALOG SOURCE SUITE ────────────────────────────────────
// Locks in the mission directive that ALL runtime catalog surfaces read the
// live DB catalog (active entities, admin-created included) — the static
// taxonomy seed may only be referenced by seed/migration code, never by a
// page, component, API route, service or job that serves traffic.
//
//   1. NO RUNTIME IMPORT OF THE SEED — every .ts/.tsx under app/, components/,
//      core/, services/ and db/ (excluding the seed allowlist) is scanned;
//      an import of "@/db/taxonomy" or a relative "taxonomy" module fails.
//   2. THE SITEMAP IS DB-DRIVEN — sitemapData builds category paths from the
//      live catalog (fetchCatalogTree) and buildSitemapEntries takes them as
//      a parameter, so an admin-created top-level category appears in the
//      sitemap without a code deploy.
//   3. THE GLOBAL SEARCH IS DB-DRIVEN — the /api/search route answers from
//      fetchCatalogSearchIndex (live DB) and never imports the seed.
//   4. CLIENT PICKERS ARE DB-DRIVEN — the client catalog hook fetches
//      /api/catalog/active once; no component imports the seed taxonomy.
//
// Static source-drift checks run everywhere; no database required.

import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";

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

function* walk(dir: string): Generator<string> {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      yield* walk(full);
      continue;
    }
    if (/\.(ts|tsx|js|mjs)$/.test(entry)) yield full;
  }
}

// The seed itself and the code that intentionally consumes it to POPULATE the
// database (migrations, dev-only seed route) — never to decide runtime catalog
// truth. The two sealed classifier modules additionally keep the seed as their
// DOCUMENTED middle tier (risk: override → seeded → fail-closed): they expose
// static slug→risk/workflow tables, never which services exist or how they are
// named, and every admin-created slug resolves there to "none" (fail closed).
// Adding a NEW import of the seed there — or anywhere else — fails this gate.
const SEED_ALLOWLIST = new Set([
  "src/db/taxonomy.ts",          // the seed module itself
  "src/db/taxonomy-seed.ts",     // seed-row builder (migration tooling)
  "src/db/seed.ts",              // static seed fixtures (migration tooling)
  "src/db/seed-db.ts",           // seed runner (migration tooling)
  "src/db/specialist-seed-data.ts", // demo specialist fixtures (dev tooling)
  "src/db/sync-reference-data.ts",  // seed mirror sync (dev tooling)
  "src/app/api/seed/route.ts",   // dev-only seed endpoint (404 in prod)
  "src/db/service-risk.ts",      // sealed classifier: seeded risk tier only
  "src/db/service-workflow.ts",  // sealed classifier: seeded workflow tier only
]);

const ROOTS = ["src/app", "src/components", "src/core", "src/services", "src/db"];
const SEED_IMPORT = /from\s+["'](?:@\/db\/taxonomy|\.{1,2}\/(?:[^"']*\/)?taxonomy)["']/;
// taxonomy re-exports its search-term helpers through core/utils/searchTerms —
// importing THAT module is fine and must not be flagged.
const VIOLATIONS: string[] = [];
for (const root of ROOTS) {
  for (const file of walk(join(process.cwd(), root))) {
    const rel = relative(process.cwd(), file);
    if (SEED_ALLOWLIST.has(rel)) continue;
    const src = readFileSync(file, "utf8");
    if (SEED_IMPORT.test(src)) VIOLATIONS.push(rel);
  }
}
check("1. no runtime source file imports the static taxonomy seed", VIOLATIONS.length === 0, VIOLATIONS);

const sitemapData = readFileSync(join(process.cwd(), "src/services/seo/sitemapData.ts"), "utf8");
check("2a. sitemapData reads top-level category slugs from the live catalog",
  /fetchCatalogTree/.test(sitemapData) && /categorySlugs/.test(sitemapData));
const sitemapEntries = readFileSync(join(process.cwd(), "src/services/seo/sitemapEntries.ts"), "utf8");
check("2b. buildSitemapEntries takes the category slugs as a parameter (DB-supplied)",
  /categorySlugs:\s*readonly string\[\]\s*=\s*\[\]/.test(sitemapEntries) && !/@\/db\/taxonomy/.test(sitemapEntries));

const searchRoute = readFileSync(join(process.cwd(), "src/app/api/search/route.ts"), "utf8");
check("3. /api/search answers from the live DB catalog index",
  /fetchCatalogSearchIndex/.test(searchRoute) && !/@\/db\/taxonomy/.test(searchRoute));

const catalogHook = readFileSync(join(process.cwd(), "src/components/catalog/useCatalog.ts"), "utf8");
check("4a. client pickers fetch /api/catalog/active", /\/api\/catalog\/active/.test(catalogHook));
check("4b. client pickers never import the seed taxonomy", !/@\/db\/taxonomy/.test(catalogHook));

console.log(`\nRuntime catalog source suite: ${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
