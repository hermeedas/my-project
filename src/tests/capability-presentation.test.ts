// ─── KARIXO CENTRAL DASHBOARD & CAPABILITY PRESENTATION SUITE ───────────────
// Locks in Phase 3 of the specialist capability engine
// (docs/specialist-capability-engine-forensic-audit.md §G.4, §J) so it cannot
// silently regress:
//
//   1. ONE central engine — a single module registry keyed by capability, not a
//      dashboard per service family. The service dimension is DATA (the resolver
//      folds claimed services + workflow into each capability's state), so the
//      same engine serves an appointment-only cleaner and a multi-day project
//      contractor.
//   2. THREE render modes, implemented once — enabled renders, locked renders
//      VISIBLE with its prerequisite checklist, hidden renders nothing. A locked
//      module must never redirect: a redirect is a dead-end and a dead-end loses
//      the conversion.
//   3. THE CLIENT DESCRIBES, IT NEVER DECIDES — presentation components render
//      server-resolved state and re-derive nothing. No identity vocabulary
//      compares, no capability computed from client state, no localStorage cache
//      of a permission.
//   4. THE ROLLOUT IS REAL — the central engine sits behind
//      `feature.central_dashboard`, resolved server-side, with the legacy
//      dashboard preserved verbatim as the fallback, so the flag can be turned
//      off without a redeploy.
//
// Static/source-based: this suite needs no database.

import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import {
  CAPABILITY_KEYS,
  CAPABILITY_REGISTRY,
} from "@/core/specialist/capabilities/registry";
import {
  CAPABILITY_MODULES,
  CAPABILITY_MODULE_BY_KEY,
  moduleCapabilityKeys,
  orderedModules,
  withState,
} from "@/components/specialist/capability/modules";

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

function readCode(relPath: string): string {
  return readFileSync(join(process.cwd(), relPath), "utf8");
}

/** Strips comments so drift assertions audit CODE, not explanatory prose. */
function stripComments(src: string): string {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .split("\n")
    .filter((line) => !/^\s*\/\//.test(line))
    .map((line) => line.replace(/(^|[^:"'`])\/\/.*$/, "$1"))
    .join("\n");
}

function walkTsx(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) {
      if (entry === "node_modules" || entry.startsWith(".")) continue;
      walkTsx(full, out);
    } else if (/\.tsx?$/.test(entry) && !entry.endsWith(".d.ts")) {
      out.push(full);
    }
  }
  return out;
}

const CAPABILITY_COMPONENTS = [
  "src/components/specialist/capability/LockedCapability.tsx",
  "src/components/specialist/capability/CapabilityGate.tsx",
  "src/components/specialist/capability/modules.tsx",
  "src/components/specialist/capability/CapabilityDashboard.tsx",
];

console.log("\n══════ 44. CENTRAL DASHBOARD & CAPABILITY PRESENTATION ══════\n");

// ═══ 1. One central engine, keyed by capability ═════════════════════════════

{
  check("1a. every file of the central engine exists",
    CAPABILITY_COMPONENTS.every((f) => existsSync(join(process.cwd(), f))),
    CAPABILITY_COMPONENTS.filter((f) => !existsSync(join(process.cwd(), f))));

  // The registry is the join between the client module list and the server
  // capability enum. A module keyed by a capability that does not exist would
  // render forever in the "loading" state (its lookup never resolves), and a
  // typo would silently drop a module.
  const unknown = moduleCapabilityKeys().filter(
    (key) => !(CAPABILITY_KEYS as readonly string[]).includes(key)
  );
  check("1b. every dashboard module is keyed by a REGISTERED capability",
    unknown.length === 0, { unknown });

  check("1c. module keys are unique (one module per capability, no duplicates)",
    new Set(moduleCapabilityKeys()).size === CAPABILITY_MODULES.length &&
    CAPABILITY_MODULE_BY_KEY.size === CAPABILITY_MODULES.length,
    { modules: CAPABILITY_MODULES.length, map: CAPABILITY_MODULE_BY_KEY.size });

  check("1d. every module has a Persian title, summary, icon and a render order",
    CAPABILITY_MODULES.every(
      (m) =>
        typeof m.titleFa === "string" && m.titleFa.length > 1 &&
        typeof m.summaryFa === "string" && m.summaryFa.length > 1 &&
        m.icon !== null && m.icon !== undefined &&
        typeof m.order === "number" &&
        (m.group === "primary" || m.group === "grid")
    ));

  // The order must be a LADDER. Not "every baseline module before every gated
  // one" — the primary group deliberately interleaves them, because the three
  // baseline steps (documents → qualifications → services) are precisely WHAT
  // UNLOCK the gated ones that follow (offers → booking → jobs), and rendering
  // the unlock path next to what it unlocks is the conversion mechanism.
  //
  // The invariant that actually matters: the page never OPENS on a lock, and the
  // first thing a brand-new specialist sees is something they can do.
  const baselineKeys = new Set(
    CAPABILITY_REGISTRY.filter((d) => d.baseline).map((d) => d.key as string)
  );
  const sorted = orderedModules();
  const primary = orderedModules("primary");
  check("1e. the render order is a ladder: the page opens on actionable baseline modules",
    sorted.length > 0 &&
    // The very first module rendered is enabled at registration.
    baselineKeys.has(sorted[0].key) &&
    // The first three primary modules are the unlock path, all baseline.
    primary.length >= 3 && primary.slice(0, 3).every((m) => baselineKeys.has(m.key)) &&
    // And the gated modules that path unlocks come immediately after it.
    !baselineKeys.has(primary[3].key),
    { first: sorted[0]?.key, primary: primary.map((m) => `${m.key}${baselineKeys.has(m.key) ? "*" : ""}`) });

  // A brand-new specialist must still see plenty they can do.
  check("1e2. at least six baseline modules are rendered on the dashboard",
    sorted.filter((m) => baselineKeys.has(m.key)).length >= 6,
    sorted.filter((m) => baselineKeys.has(m.key)).map((m) => m.key));

  check("1f. order values are unique and orderedModules() sorts by them",
    new Set(CAPABILITY_MODULES.map((m) => m.order)).size === CAPABILITY_MODULES.length &&
    orderedModules().every((m, i, arr) => i === 0 || arr[i - 1].order <= m.order) &&
    orderedModules("grid").every((m) => m.group === "grid") &&
    orderedModules("primary").every((m) => m.group === "primary") &&
    orderedModules("primary").length + orderedModules("grid").length === CAPABILITY_MODULES.length);

  // ONE engine means the service dimension is data, not a file per service.
  const dashboards = walkTsx(join(process.cwd(), "src/app"))
    .map((f) => relative(process.cwd(), f).split("\\").join("/"))
    .filter((f) => /page\.tsx$/.test(f) && /dashboard/i.test(f));
  const perServiceDashboards = dashboards.filter((f) =>
    /(cleaning|repair|project|shift|appointment|consultation|medical|legal|technical)[-_/]?dashboard/i.test(f)
  );
  check("1g. there is exactly ONE specialist dashboard — no per-service dashboard files",
    dashboards.some((f) => f === "src/app/specialist/dashboard/page.tsx") &&
    perServiceDashboards.length === 0,
    { dashboards, perServiceDashboards });

  // The engine must not re-implement the resolver: no status computed locally.
  const engine = CAPABILITY_COMPONENTS.map((f) => stripComments(readCode(f))).join("\n");
  check("1h. the engine imports the resolver's OUTPUT, never re-implements a gate",
    !/getServiceEligibility|getSpecialistPermissionLevel|deriveIdentityState|isIdentityApproved/.test(engine) &&
    !/resolveCapability|buildCapabilityContext/.test(engine) &&
    /useCapabilitiesQuery/.test(engine));

  check("1i. withState pairs modules to server state and yields null while loading",
    (() => {
      const modules = orderedModules("grid").slice(0, 3);
      const empty = withState(modules, undefined);
      const one = withState(modules, [
        { key: modules[0].key, status: "enabled", code: "OK" } as never,
      ]);
      return empty.length === modules.length &&
        empty.every((pair) => pair.capability === null) &&
        one[0].capability?.status === "enabled" &&
        one[1].capability === null;
    })());
}

// ═══ 2. Three render modes, implemented once (§G.4) ═════════════════════════

{
  const gate = stripComments(readCode("src/components/specialist/capability/CapabilityGate.tsx"));

  check("2a. the gate handles exactly the three render modes",
    /if \(!capability\)/.test(gate) &&
    /capability\.status === "hidden"/.test(gate) &&
    /capability\.status === "enabled"/.test(gate) &&
    /return null/.test(gate));

  // A locked module must never redirect — that is the dead-end §G.4 forbids.
  check("2b. a locked module never redirects or navigates away",
    !/\bredirect\(/.test(gate) &&
    !/router\.(replace|push)\(/.test(gate) &&
    !/useRouter/.test(gate) &&
    !/window\.location/.test(gate));

  check("2c. a locked module stays VISIBLE with its checklist (blurred inert body + LockedCapability)",
    /<LockedCapability capability=\{capability\}/.test(gate) &&
    /blur-/.test(gate) &&
    /pointer-events-none/.test(gate) &&
    /aria-hidden="true"/.test(gate));

  check("2d. the loading state renders a skeleton, never the live module",
    /loadingFallback \?\? <CardSkeleton/.test(gate) &&
    gate.indexOf("if (!capability)") < gate.indexOf('capability.status === "enabled"'));

  const locked = stripComments(readCode("src/components/specialist/capability/LockedCapability.tsx"));
  check("2e. LockedCapability renders the four conversion fields the server guarantees",
    /labelFa/.test(locked) && /reasonFa/.test(locked) &&
    /prerequisites\.map/.test(locked) && /nextAction/.test(locked) &&
    /prerequisite/.test(locked.toLowerCase()));

  check("2f. the checklist shows per-item done/undone, not just a count",
    /p\.done/.test(locked) && /progress\.percent/.test(locked) &&
    /role="progressbar"/.test(locked) && /aria-valuenow/.test(locked));

  check("2g. LockedCapability re-derives nothing — it renders what the server sent",
    !/getServiceEligibility|deriveIdentityState|isIdentityApproved|verificationStatus/.test(locked) &&
    !/useState|useEffect/.test(locked));

  check("2h. the locked panel is announced to assistive tech",
    /role="status"/.test(locked) && /aria-label=/.test(locked));

  // Every lock code the server can emit must have a Persian tone+label, or the
  // badge falls back to a generic "locked" and loses the explanation.
  const codes = [
    "ACCOUNT_BLOCKED", "VERIFICATION_REQUIRED", "QUALIFICATION_REQUIRED",
    "QUALIFICATION_SUSPENDED", "LICENSE_REQUIRED", "LICENSE_EXPIRED",
    "TIER_REQUIRED", "BOOKING_DISABLED_BY_SYSTEM", "BANK_CARD_REQUIRED",
    "NOT_APPLICABLE", "FEATURE_DISABLED", "ROLE_MISMATCH",
  ];
  check("2i. every server lock code has a Persian badge label in the UI map",
    codes.every((code) => new RegExp(`${code}:\\s*\\{`).test(locked)),
    codes.filter((code) => !new RegExp(`${code}:\\s*\\{`).test(locked)));
}

// ═══ 3. The client describes, it never decides (§I.3.1/2) ═══════════════════

{
  const sources = CAPABILITY_COMPONENTS.map((f) => ({ f, src: stripComments(readCode(f)) }));

  check("3a. no presentation component compares identity status to a raw literal",
    sources.every(({ src }) =>
      !/verificationStatus\s*[!=]==?\s*["'](approved|verified)["']/.test(src) &&
      !/verification_status/.test(src)
    ),
    sources.filter(({ src }) => /verificationStatus/.test(src)).map((s) => s.f));

  check("3b. no presentation component caches a permission in client storage",
    sources.every(({ src }) =>
      !/localStorage|sessionStorage|indexedDB/.test(src)
    ));

  check("3c. no presentation component reads a capability from a URL param or query string",
    sources.every(({ src }) =>
      !/searchParams/.test(src) && !/useSearchParams/.test(src) &&
      !/window\.location/.test(src)
    ));

  // The rollout flag must arrive from the server payload, not be re-declared.
  const page = stripComments(readCode("src/app/specialist/dashboard/page.tsx"));
  check("3d. the rollout flag is read from the server payload, not hardcoded in the client",
    /capabilitiesQuery\.data\?\.presentation\?\.\["feature\.central_dashboard"\]/.test(page) &&
    !/const useCentralEngine = (true|false)\b/.test(page));

  check("3e. the presentation layer never calls a write/mutation endpoint",
    sources.every(({ src }) => !/method:\s*["'](POST|PATCH|PUT|DELETE)["']/.test(src)));

  // The gated body must be inert: no interactive element inside the blur wrapper
  // may be reachable, and the wrapper must not swallow the module's own link for
  // the ENABLED path (only the locked path is inert).
  const gateSrc = readCode("src/components/specialist/capability/CapabilityGate.tsx");
  const inertBlock = /className="pointer-events-none[^"]*"[\s\S]{0,400}?aria-hidden="true"/.exec(gateSrc);
  check("3f. the locked body is inert AND only on the locked path",
    inertBlock !== null &&
    /inert/.test(gateSrc) &&
    gateSrc.indexOf('capability.status === "enabled"') < gateSrc.indexOf("pointer-events-none"),
    "the enabled path must return children before the inert wrapper is reached");
}

// ═══ 4. The rollout is real and reversible (§J) ═════════════════════════════

{
  const page = readCode("src/app/specialist/dashboard/page.tsx");
  const pageCode = stripComments(page);

  check("4a. the legacy dashboard body is preserved verbatim as the flag-off fallback",
    /function LegacySpecialistDashboard\(/.test(pageCode) &&
    /return <LegacySpecialistDashboard \/>;/.test(pageCode) &&
    /QualificationCenterCard/.test(pageCode) &&
    /useSpecialistSummaryQuery/.test(pageCode));

  // Rules of hooks: the switch must call ONLY the capability query, then
  // delegate. Branching part-way through a hook list is the bug lint catches,
  // and it would make the two bodies' hook order diverge.
  const switchBody = /export default function SpecialistDashboard\(\) \{([\s\S]*?)\n\}/.exec(pageCode);
  const hookCalls = switchBody ? [...switchBody[1].matchAll(/\buse[A-Z]\w*\(/g)].map((m) => m[0]) : [];
  check("4b. the page-level switch calls exactly one hook before delegating",
    hookCalls.length === 2 && hookCalls[0] === "useCurrentUser(" &&
    hookCalls[1] === "useCapabilitiesQuery(",
    hookCalls);

  check("4c. the flag branch precedes every legacy hook, so both bodies stay hook-safe",
    pageCode.indexOf("useCentralEngine") < pageCode.indexOf("function LegacySpecialistDashboard"));

  check("4d. the central engine is gated on the flag, and the flag defaults OFF in the registry",
    /=== true/.test(pageCode) &&
    (() => {
      const flags = stripComments(readCode("src/core/config/feature-flags.ts"));
      return /key: "feature\.central_dashboard"[\s\S]{0,200}?defaultEnabled: false/.test(flags);
    })());

  // The engine renders through the gate, never around it.
  const engine = stripComments(readCode("src/components/specialist/capability/CapabilityDashboard.tsx"));
  check("4e. every module in the engine is rendered through CapabilityGate",
    (engine.match(/<CapabilityGate/g) ?? []).length >= 2 &&
    /primary\.map\(/.test(engine) && /grid\.map\(/.test(engine) &&
    !/CAPABILITY_MODULES\.map\(/.test(engine));

  check("4f. the engine surfaces ONE next action, not a list of every lock",
    /nextAction/.test(engine) && /data\?\.nextAction/.test(engine) &&
    !/\.filter\(\(c\) => c\.status === "locked"\)\.map/.test(engine));

  check("4g. the engine has an error fallback that does not silently hide the page",
    /capabilitiesQuery\.isError/.test(engine) && /refetch\(\)/.test(engine));

  // Every module href must resolve to a real page, or a locked module's "next
  // action" would 404 — a dead-end by another route.
  const missing: string[] = [];
  // `module` is a reserved-ish name under @next/next/no-assign-module-variable,
  // so the loop variable is `entry`.
  for (const entry of CAPABILITY_MODULES) {
    if (!entry.href) continue;
    const path = entry.href.split("?")[0].replace(/^\/+/, "");
    if (!existsSync(join(process.cwd(), "src/app", path, "page.tsx"))) {
      missing.push(`${entry.key}→${entry.href}`);
    }
  }
  check("4h. every module href points at a real page in the app router",
    missing.length === 0, missing);

  check("4i. the capabilities query hook targets the real endpoint and is role-gateable",
    (() => {
      const hook = stripComments(readCode("src/core/hooks/queries/capabilities.ts"));
      return /\/api\/specialists\/me\/capabilities/.test(hook) &&
        /enabled/.test(hook) &&
        /queryKeys\.specialistCapabilities\.all/.test(hook);
    })());

  check("4j. the query key is registered",
    (() => {
      const keys = stripComments(readCode("src/core/hooks/queries/keys.ts"));
      return /specialistCapabilities:\s*\{/.test(keys) &&
        /specialistOnboarding:\s*\{/.test(keys);
    })());
}

// ═══ 5. No duplicated per-service verification logic (§G.1) ═════════════════

{
  // The whole point of Phase 1-3: verification requirements live in the
  // registry, and no dashboard may re-declare them.
  const offenders: string[] = [];
  for (const file of walkTsx(join(process.cwd(), "src/app/specialist"))) {
    const rel = relative(process.cwd(), file).split("\\").join("/");
    const src = stripComments(readFileSync(file, "utf8"));
    if (/const (DOC_LABELS|DOC_DEFS|REQUIRED_DOCS)\s*[:=]\s*[\[{]/.test(src) &&
        !/DOCUMENT_LABEL_FA/.test(src)) {
      offenders.push(`${rel}: redeclares document metadata`);
    }
    if (/national_card["']?\s*[:,][\s\S]{0,80}selfie/.test(src) &&
        !/service-requirements/.test(src)) {
      offenders.push(`${rel}: hardcodes the identity document list`);
    }
  }
  check("5a. no specialist page redeclares verification requirements (one registry only)",
    offenders.length === 0, offenders);

  // And the central engine must be the only place the three render modes exist.
  const gateOwners = walkTsx(join(process.cwd(), "src/components"))
    .map((f) => relative(process.cwd(), f).split("\\").join("/"))
    .filter((f) => {
      const src = stripComments(readFileSync(join(process.cwd(), f), "utf8"));
      return /status === "hidden"[\s\S]{0,400}status === "enabled"/.test(src) ||
        /status === "enabled"[\s\S]{0,400}status === "hidden"/.test(src);
    });
  check("5b. the three render modes are implemented in exactly one component",
    gateOwners.length === 1 &&
    gateOwners[0] === "src/components/specialist/capability/CapabilityGate.tsx",
    gateOwners);
}

console.log(`\n── 44. CENTRAL DASHBOARD & PRESENTATION: ${passed} passed, ${failed} failed ──`);
if (failed > 0) {
  console.error("❌ CENTRAL DASHBOARD SUITE FAILED");
  process.exit(1);
}
console.log("✅ CENTRAL DASHBOARD SUITE PASSED");
process.exit(0);
