import { readFileSync, readdirSync } from "node:fs";
import { join, relative } from "node:path";

const root = process.cwd();
const kivCore = join(root, "src/core/kiv");
const apiRoot = join(root, "src/app/api/specialists/me/identity-cases");
const routeFiles = [
  join(apiRoot, "route.ts"),
  join(apiRoot, "[caseId]/route.ts"),
  join(apiRoot, "[caseId]/challenge/route.ts"),
  join(apiRoot, "[caseId]/artifacts/route.ts"),
];

let passed = 0;
let failed = 0;
function check(name: string, ok: boolean, detail?: unknown) {
  if (ok) {
    passed++;
    console.log(`✅ ${name}`);
  } else {
    failed++;
    console.error(`❌ ${name}`, detail ?? "");
  }
}

function walkTs(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return walkTs(path);
    return entry.isFile() && /\.(?:ts|tsx|mjs)$/.test(entry.name) ? [path] : [];
  });
}

function main() {
  const coreFiles = walkTs(kivCore);
  const core = coreFiles.map((path) => readFileSync(path, "utf8")).join("\n");
  const routes = routeFiles.map((path) => readFileSync(path, "utf8")).join("\n");
  const files = [...coreFiles, ...routeFiles];
  const source = files.map((path) => readFileSync(path, "utf8")).join("\n");
  const relFiles = files.map((path) => relative(root, path));

  check("KIV core/routes make no HTTP client or direct external fetch calls", !/\bfetch\s*\(|\baxios\b|\bhttps?:\/\//i.test(source));
  check("KIV code does not import Sentry or loggerService directly", !/@sentry\/|loggerService|captureException/.test(source));
  check("KIV API handlers do not log request/error bodies", !/console\.(?:log|warn|error)\s*\(/.test(routes));
  check("the only KIV database pool log emits the error name, not message/stack/parameters", /console\.error\("\[kiv-db\] private PostgreSQL pool error:", error instanceof Error \? error\.name : "unknown"\)/.test(core) && !/error\.(?:message|stack|detail)|console\.(?:log|warn)/.test(core));
  check("all KIV routes use Node runtime (never Edge runtime)", routeFiles.every((path) => readFileSync(path, "utf8").includes('runtime = "nodejs"')));
  check("all KIV route handlers require authenticated caller and document capability", routes.includes("requireCallerUser") && routes.includes('requireCapability(auth.callerUser, "documents")'));
  check("artifact upload binds scope to the server-derived specialist id", routes.includes("specialistId: gate.specialistId") && !routes.includes("specialistId: multipart"));
  check("case reads are scoped by both case id and specialist id", /getKivCaseForSpecialist\(\{\s*caseId,\s*specialistId:/s.test(routes) && /WHERE id = \$1 AND specialist_id = \$2/.test(core));
  check("artifact endpoint is upload-only; no HTTP handler streams stored artifacts back", !/export async function (?:GET|PUT|PATCH)/.test(readFileSync(routeFiles[3], "utf8")) && !/readDecryptedKivArtifact/.test(routes));
  check("Sentry server and client drop KIV API events before export", (() => {
    const server = readFileSync(join(root, "sentry.server.config.ts"), "utf8");
    const client = readFileSync(join(root, "sentry.client.config.ts"), "utf8");
    const scrub = readFileSync(join(root, "src/core/observability/scrub.ts"), "utf8");
    return server.includes("beforeSend: minimalSentryEvent") && client.includes("beforeSend: minimalSentryEvent") &&
      scrub.includes("if (shouldDropKivEvent(event)) return null");
  })());
  check("multipart input cannot choose a storage path or add arbitrary metadata", routes.includes("parseKivMultipart(req)") && !routes.includes("req.formData()") && core.includes("OBJECT_KEY = /^[0-9a-f]"));

  console.log(`\nKIV security-boundary checks: ${passed} passed, ${failed} failed (${relFiles.length} source files inspected).`);
  if (failed > 0) process.exit(1);
}

main();
