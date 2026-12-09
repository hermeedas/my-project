// ─── PROXY BUNDLE CONTRACT TESTS ───────────────────────────────────────────
//
// Guards the production-runtime regression that broke a serverless deploy with
// "nextHandler is not a function".
//
// Cause: `src/proxy.ts` imported SESSION_COOKIE from `session-manager`, which
// imports `@/db` → `pg`. Turbopack treats `pg` as an *async external*, which
// turns every module in that import chain into a Turbopack async module.
// Async modules publish their exports on a later microtask, but the
// generated Node-middleware wrapper loads the entry synchronously:
//
//     const handlerMod = require("./" + middlewareEntrypoint);
//     const handler = handlerMod.default || handlerMod;   // -> {} not a fn
//     export default handler
//
// so the wrapper called an object and crashed at runtime on every matched page.
//
// These tests assert the two properties that keep the bundle loadable:
//   1. src/proxy.ts must not (transitively) import the database layer.
//   2. the built entry must expose a callable default export *synchronously*.
//
// Test 2 only runs when a production build exists, so `npm test` stays fast
// and green without one.

import { existsSync, readFileSync, readdirSync } from "fs";
import { join, dirname, resolve } from "path";
import { createRequire } from "module";

let passed = 0;
let failed = 0;

function check(name: string, fn: () => void) {
  try {
    fn();
    console.log(`✅ ${name}`);
    passed++;
  } catch (err) {
    console.log(`❌ ${name}`);
    console.log(`   ${(err as Error).message}`);
    failed++;
  }
}

function assert(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Error(msg);
}

const ROOT = process.cwd();
const SRC = join(ROOT, "src");

console.log("🛡️  KARIXO PROXY BUNDLE TESTS");
console.log("=".repeat(50));

// ── Static import-graph analysis ──────────────────────────────────────────
// Resolve a TS import specifier to a file on disk.
function resolveSpecifier(spec: string, fromFile: string): string | null {
  let base: string;
  if (spec.startsWith("@/")) base = join(SRC, spec.slice(2));
  else if (spec.startsWith(".")) base = resolve(dirname(fromFile), spec);
  else return null; // bare package

  const candidates = [
    base,
    `${base}.ts`,
    `${base}.tsx`,
    join(base, "index.ts"),
    join(base, "index.tsx"),
  ];
  return candidates.find((c) => existsSync(c) && !readdirSync_isDir(c)) ?? null;
}

function readdirSync_isDir(p: string): boolean {
  try {
    readdirSync(p);
    return true;
  } catch {
    return false;
  }
}

function importsOf(file: string): string[] {
  const src = readFileSync(file, "utf8");
  const specs: string[] = [];
  // static `import ... from "x"` / `export ... from "x"`
  const re = /(?:^|\n)\s*(?:import|export)[\s\S]*?from\s+["']([^"']+)["']/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(src))) specs.push(m[1]);
  // bare side-effect imports
  const re2 = /(?:^|\n)\s*import\s+["']([^"']+)["']/g;
  while ((m = re2.exec(src))) specs.push(m[1]);
  return specs;
}

/** Walk the static import graph from an entry file. */
function importGraph(entry: string) {
  const seen = new Set<string>();
  const bare = new Set<string>();
  const stack = [entry];
  const parents = new Map<string, string>();

  while (stack.length) {
    const file = stack.pop()!;
    if (seen.has(file)) continue;
    seen.add(file);
    for (const spec of importsOf(file)) {
      const resolved = resolveSpecifier(spec, file);
      if (resolved) {
        if (!parents.has(resolved)) parents.set(resolved, file);
        stack.push(resolved);
      } else {
        bare.add(spec);
      }
    }
  }
  return { files: seen, bare, parents };
}

const PROXY = join(SRC, "proxy.ts");

check("src/proxy.ts exists (Next 16 proxy convention)", () => {
  assert(existsSync(PROXY), "src/proxy.ts is missing");
});

check("src/proxy.ts exports a function named `proxy` or a default function", () => {
  const src = readFileSync(PROXY, "utf8");
  const ok =
    /export\s+default\s+(async\s+)?function/.test(src) ||
    /export\s+(async\s+)?function\s+proxy\b/.test(src) ||
    /export\s*\{[^}]*\bproxy\b[^}]*\}/.test(src);
  assert(ok, "Next requires an exported `proxy` or default function");
});

const graph = existsSync(PROXY) ? importGraph(PROXY) : null;

check("the proxy import graph never reaches the database layer", () => {
  assert(graph, "no graph");
  const dbFile = join(SRC, "db", "index.ts");
  if (graph.files.has(dbFile)) {
    // Build the offending chain for a useful failure message.
    const chain: string[] = [];
    let cur: string | undefined = dbFile;
    while (cur) {
      chain.unshift(cur.replace(ROOT + "/", ""));
      cur = graph.parents.get(cur);
    }
    throw new Error(
      "src/proxy.ts transitively imports the DB layer, which makes the " +
        "bundle an async module and breaks the serverless wrapper:\n     " +
        chain.join("\n       → ")
    );
  }
});

check("the proxy import graph never reaches `pg` or drizzle", () => {
  assert(graph, "no graph");
  const banned = [...graph.bare].filter(
    (b) => b === "pg" || b.startsWith("pg/") || b.startsWith("drizzle-orm")
  );
  assert(
    banned.length === 0,
    `proxy pulls in async externals: ${banned.join(", ")} — these make the ` +
      "entry a Turbopack async module with empty synchronous exports"
  );
});

check("the proxy imports SESSION_COOKIE from the dependency-free module", () => {
  const src = readFileSync(PROXY, "utf8");
  assert(
    /from\s+["']@\/app\/api\/_lib\/session-cookie["']/.test(src),
    "expected SESSION_COOKIE to come from @/app/api/_lib/session-cookie"
  );
  assert(
    !/import[^;]*\bfrom\s+["']@\/app\/api\/_lib\/session-manager["']/.test(src),
    "importing session-manager re-introduces the DB dependency"
  );
});

check("session-cookie.ts has no imports at all", () => {
  const f = join(SRC, "app", "api", "_lib", "session-cookie.ts");
  assert(existsSync(f), "session-cookie.ts is missing");
  const specs = importsOf(f);
  assert(
    specs.length === 0,
    `session-cookie.ts must stay dependency-free, found: ${specs.join(", ")}`
  );
});

check("session-manager still re-exports SESSION_COOKIE (no broken importers)", () => {
  const f = join(SRC, "app", "api", "_lib", "session-manager.ts");
  const src = readFileSync(f, "utf8");
  assert(
    /export\s*\{\s*SESSION_COOKIE\s*\}/.test(src) ||
      /export\s*\{[^}]*SESSION_COOKIE[^}]*\}\s*from/.test(src),
    "session-manager must keep exporting SESSION_COOKIE for existing callers"
  );
});

check("the cookie name is defined exactly once", () => {
  const hits: string[] = [];
  const walk = (dir: string) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (/\.tsx?$/.test(e.name)) {
        const s = readFileSync(p, "utf8");
        if (/SESSION_COOKIE\s*=\s*["']karixo_session["']/.test(s)) hits.push(p);
      }
    }
  };
  walk(SRC);
  assert(
    hits.length === 1,
    `expected 1 definition of the cookie name, found ${hits.length}: ${hits.join(", ")}`
  );
});

// ── Built-output contract (only when a production build is present) ───────
const BUILT = join(ROOT, ".next", "server", "middleware.js");

if (!existsSync(BUILT)) {
  console.log("⏭️  built proxy entry not found — run `next build` to check it");
} else {
  check("the built proxy entry is NOT a Turbopack async module", () => {
    const entry = readFileSync(BUILT, "utf8");
    const chunkRe = /R\.c\("([^"]+)"\)/g;
    const idRe = /R\.m\((\d+)\)/;
    const idMatch = entry.match(idRe);
    assert(idMatch, "could not find the module id in the built entry");
    const modId = idMatch[1];

    let m: RegExpExecArray | null;
    let found = false;
    while ((m = chunkRe.exec(entry))) {
      const chunkPath = join(ROOT, ".next", m[1]);
      if (!existsSync(chunkPath)) continue;
      const code = readFileSync(chunkPath, "utf8");
      const at = code.indexOf(`${modId},e=>`);
      if (at === -1) continue;
      found = true;
      const head = code.slice(at, at + 40);
      assert(
        !head.includes("e.a(async"),
        "the proxy entry compiled to an async module — its exports are " +
          "published on a microtask and the synchronous require() " +
          "will see {} and throw 'nextHandler is not a function'"
      );
    }
    assert(found, "could not locate the proxy module in any loaded chunk");
  });

  check("a synchronous require() yields a callable handler", () => {
    const req = createRequire(join(ROOT, ".next", "server", "/"));
    const mod = req("./middleware.js") as Record<string, unknown>;
    const handler = (mod.default as unknown) || mod; // exact serverless-wrapper line
    assert(
      typeof handler === "function",
      `handlerMod.default || handlerMod resolved to ${typeof handler}, not a ` +
        "function — this is the 'nextHandler is not a function' crash"
    );
  });

  check("the built proxy entry exposes both `default` and `handler`", () => {
    const req = createRequire(join(ROOT, ".next", "server", "/"));
    const mod = req("./middleware.js") as Record<string, unknown>;
    assert(typeof mod.default === "function", "missing callable `default`");
    assert(typeof mod.handler === "function", "missing callable `handler`");
  });

  check("the proxy's own chunks do not contain the DB bootstrap", () => {
    const entry = readFileSync(BUILT, "utf8");
    const chunkRe = /R\.c\("([^"]+)"\)/g;
    let m: RegExpExecArray | null;
    const leaking: string[] = [];
    while ((m = chunkRe.exec(entry))) {
      const chunkPath = join(ROOT, ".next", m[1]);
      if (!existsSync(chunkPath)) continue;
      const code = readFileSync(chunkPath, "utf8");
      if (code.includes("DATABASE_URL is required")) leaking.push(m[1]);
    }
    assert(
      leaking.length === 0,
      `the DB layer is bundled into the proxy: ${leaking.join(", ")}`
    );
  });
}

console.log("=".repeat(50));
console.log(
  `📊 نتایج قرارداد باندل پروکسی: ${passed} موفق، ${failed} ناموفق از ${passed + failed} تست`
);

if (failed > 0) process.exit(1);
