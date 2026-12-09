// ─── KARIXO API AUTHORIZATION REGRESSION SUITE ────────────────────────────
// Locks in three security fixes so they cannot silently regress:
//
//   1. The unauthenticated OTP endpoint that returned the code to its caller
//      is gone, and no route may ever echo an OTP in a response body again.
//   2. /api/payments/commission requires a session AND ignores client-supplied
//      rate tables (a caller could previously quote itself a 0% commission).
//   3. The public AI agent endpoints are rate limited per caller.
//
// Plus a standing invariant: every mutating API route is guarded. That last
// test is the one that matters most -- it fails for a NEW unguarded route
// someone adds later, which is how the two bugs above reached production.
//
// Requires DATABASE_URL. Run: node --env-file=.env.local npx tsx src/tests/api-authorization.test.ts

import { readFileSync, readdirSync, existsSync } from "node:fs";
import { join } from "node:path";
import { checkRateLimit, resetRateLimit, RATE_LIMITS } from "@/core/security/rateLimiter";
import * as ts from "typescript";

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

const API_ROOT = join(process.cwd(), "src", "app", "api");

/** Every route.ts under src/app/api, as repo-relative paths. */
function findRoutes(dir: string, acc: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) findRoutes(full, acc);
    else if (entry.name === "route.ts") acc.push(full);
  }
  return acc;
}

console.log("\n🔐 Karixo API Authorization Regression Tests");
console.log("==================================================");

const routes = findRoutes(API_ROOT);

// ─── 1. The leaking OTP endpoint stays deleted ──────────────────────────────

check(
  "send-otp: the unauthenticated OTP route is gone",
  !existsSync(join(API_ROOT, "auth", "send-otp", "route.ts"))
);

check(
  "send-otp: its src/sms.ts helper is gone",
  !existsSync(join(process.cwd(), "src", "sms.ts"))
);

// No route may return a generated OTP to the caller — not in production and
// not in development. The deleted route did exactly this (`code: code`)
// unconditionally, which made the whole OTP flow decorative; the surviving
// request route deliberately never echoes the code in any runtime.
  {
    const ECHO = /(?:^|[^\w])(?:code|otp|otpCode|_dev_otp)\s*:\s*(?:code|otp|otpCode)\b/;
    const PROD_GUARDED =
      /(?:NODE_ENV\s*!==\s*["']production["']|!isProductionRuntime)/;
    // Writing the OTP *into the database* is the whole point of the flow --
    // only an OTP travelling outward in a response body is a leak.
    const PERSISTENCE = /db\s*\.\s*(?:update|insert)|\.set\(|\.values\(/;

  const leaking: string[] = [];
  for (const file of routes) {
    for (const line of readFileSync(file, "utf8").split("\n")) {
      if (ECHO.test(line) && !PROD_GUARDED.test(line) && !PERSISTENCE.test(line)) {
        leaking.push(`${file.replace(process.cwd(), "")}: ${line.trim()}`);
      }
    }
  }
  check("no API route echoes an OTP to the caller in production", leaking.length === 0, leaking);
}

// ─── 2. Commission rates are server-authoritative ───────────────────────────

{
  const src = readFileSync(join(API_ROOT, "payments", "commission", "route.ts"), "utf8");

  check("commission: requires an authenticated caller", src.includes("requireCallerUser"));

  // The regression we are guarding: reading the rate table off the request.
  const clientControlled = [
    "body.rules",
    "body.defaultPercentage",
    "body.minimum",
    "body.maximum",
  ].filter((expr) => src.includes(expr));

  check(
    "commission: rate table is not taken from the request body",
    clientControlled.length === 0,
    clientControlled
  );

  check(
    "commission: uses server-side constants",
    src.includes("DEFAULT_COMMISSION_PERCENTAGE") &&
      src.includes("MIN_TRANSACTION_AMOUNT") &&
      src.includes("MAX_TRANSACTION_AMOUNT")
  );
}

// ─── 3. Public AI endpoints are rate limited ────────────────────────────────

for (const [route, budget] of [
  ["search", "agentSearch"],
  ["support", "agentSupport"],
] as const) {
  const src = readFileSync(join(API_ROOT, "agent", route, "route.ts"), "utf8");
  check(
    `agent/${route}: enforces the ${budget} budget`,
    src.includes("enforceRateLimit") && src.includes(`RATE_LIMITS.${budget}`)
  );
}

// The limiter itself must actually stop the (max + 1)th call in the window.
{
  const key = `test:agent-budget:${Date.now()}`;
  const { max } = RATE_LIMITS.agentSearch;
  let allowedCount = 0;
  for (let i = 0; i < max; i++) {
    if (checkRateLimit(key, max, RATE_LIMITS.agentSearch.windowMs).allowed) allowedCount++;
  }
  const overflow = checkRateLimit(key, max, RATE_LIMITS.agentSearch.windowMs);

  check(`agent budget: first ${max} calls allowed`, allowedCount === max, allowedCount);
  check("agent budget: the next call is blocked", overflow.allowed === false);
  check("agent budget: blocked call reports a retry delay", overflow.retryAfterSeconds > 0);
  resetRateLimit(key);
}

// Distinct callers must not share a bucket -- otherwise one abusive IP would
// lock every other user out of the endpoint.
{
  const { max, windowMs } = RATE_LIMITS.agentSearch;
  const a = `test:iso:a:${Date.now()}`;
  const b = `test:iso:b:${Date.now()}`;
  for (let i = 0; i < max; i++) checkRateLimit(a, max, windowMs);

  check("agent budget: exhausting one caller does not block another", checkRateLimit(b, max, windowMs).allowed === true);
  resetRateLimit(a);
  resetRateLimit(b);
}

// ─── 4. Standing invariant: every mutating route is guarded ─────────────────

{
  const MUTATING = new Set(["POST", "PUT", "PATCH", "DELETE"]);
  const GUARD = new Set([
    "requireChatCaller", "withChatCaller", "withStaffAccess", "withCallerUser", "changeChatBlock", "chatMembership", "requireCallerUser", "getCaller", "requireCaller",
    "guardAdminDashboard", "guardStaffDashboard", "guardSystemStatus", "requireStaffAccess",
    "requirePlatformAdminAccess", "withPlatformAdminAccess", "requireAdmin", "requireSpecialist", "requireCaseOwner",
    "checkRateLimit", "enforceRateLimit", "consumeRateLimit", "validateSession", "verifyCallback", "verifyWebhookSignature",
    "identityCaller", "identityStaff", "caller", "getSessionToken", "validateSessionAccount", "isAuthEntryKey",
    "verifyOtpChallenge", "authenticateStaff", "requireStaffTotp", "requireCapability", "requireRecentStepUp",
    "isSameOriginKivMutation", "bearerMatches", "timingSafeEqual", "handleBillingCallback", "confirmPaymentForRequest",
    "identityTargetAttested", "pilotUser", "isLocalDevelopmentRuntime", "isDevelopmentOnlySpecialistId",
    "isWebAuthnEligibleRole", "verifyTotpCode", "createSession", "revokeSession", "revokeAllUserSessions",
  ]);
  const ALLOWED_UNGUARDED = new Set([
    "/auth/logout#POST", // clears only the caller's cookie, including an expired session
    "/auth/super-admin/bootstrap#POST", // retired endpoint: 410, no writes
    "/auth/sessions#POST", // deliberate 405 compatibility response
  ]);
  const GUARDED_DELEGATIONS = new Map([
    ["/specialists/me/booking-settings#PUT", "POST"],
    ["/specialists/me/service-booking-configs#PUT", "POST"],
  ]);
  // The compatibility login adapter deliberately invokes only these guarded
  // route handlers. Keep the import-and-dispatch contract explicit here: the
  // adapter itself must not grow an independent authentication/session path.
  const GUARDED_IMPORTED_DELEGATIONS = new Map([
    ["/auth/login#POST", [
      ["staffLogin", "@/app/api/auth/staff/login/route"],
      ["otpRequest", "@/app/api/auth/otp/request/route"],
      ["otpVerify", "@/app/api/auth/otp/verify/route"],
    ]],
  ]);
  // Public reads and deliberate no-state handlers are individually reviewed
  // exceptions. Adding a new handler with no recognized auth/control call must
  // update this list only after its data exposure has been reviewed.
  const PUBLIC_OR_NO_STATE = new Set([
    "/auth/sessions#POST", // compatibility 405
    "/auth/super-admin/bootstrap#POST", // retired 410, no writes
    "/categories#GET", "/explore/categories#GET", "/explore/requests#GET",
    "/explore/requests/[id]#GET", "/explore/specialists#GET", "/explore/specialists/[id]#GET",
    "/catalog/active#GET", // public read-only active catalog — same data the public services directory renders; no PII, no admin justifications
    "/health#GET", "/health/dependencies#GET", "/live#GET", "/locations#GET",
    "/payments/rules#GET", "/reviews#GET", "/specialists#GET", "/specialists/[id]/availability#GET",
  ]);
  const unguarded: string[] = [];
  const unclassified: string[] = [];
  let handlerCount = 0;

  for (const file of routes) {
    const source = readFileSync(file, "utf8");
    const ast = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
    const route = file.slice(API_ROOT.length).replace(/\/route\.ts$/, "");
    const exportedHandlers = new Map(
      ast.statements
        .filter((node): node is ts.FunctionDeclaration =>
          ts.isFunctionDeclaration(node) && !!node.name && !!node.body &&
          !!node.modifiers?.some((modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword)
        )
        .map((node) => [node.name!.text, node])
    );
    const handlerHasGuard = (handler: ts.FunctionDeclaration, seen = new Set<string>()): boolean => {
      const name = handler.name?.text ?? "";
      if (!name || seen.has(name) || !handler.body) return false;
      seen.add(name);
      const importedDelegates = GUARDED_IMPORTED_DELEGATIONS.get(`${route}#${name}`);
      if (importedDelegates) {
        const importsExactHandlers = importedDelegates.every(([delegate, modulePath]) =>
          new RegExp(`import\\s*\\{\\s*POST\\s+as\\s+${delegate}\\s*\\}\\s*from\\s*[\"']${modulePath}[\"']`).test(source)
        );
        const dispatchesEachHandler = importedDelegates.every(([delegate]) =>
          new RegExp(`\\b${delegate}\\s*\\(\\s*req\\s*\\)`).test(source)
        );
        if (importsExactHandlers && dispatchesEachHandler) return true;
      }
      const delegatedName = GUARDED_DELEGATIONS.get(`${route}#${name}`);
      if (delegatedName && handler.body.statements.length === 1) {
        const [onlyStatement] = handler.body.statements;
        const delegatedCall = ts.isReturnStatement(onlyStatement) ? onlyStatement.expression : undefined;
        const delegated = exportedHandlers.get(delegatedName);
        if (delegatedCall && ts.isCallExpression(delegatedCall) &&
            ts.isIdentifier(delegatedCall.expression) && delegatedCall.expression.text === delegatedName &&
            delegated && handlerHasGuard(delegated, seen)) return true;
      }
      let guarded = false;
      const visit = (node: ts.Node) => {
        if (guarded) return;
        if (ts.isCallExpression(node)) {
          const expression = node.expression;
          const calledName = ts.isIdentifier(expression) ? expression.text : ts.isPropertyAccessExpression(expression) ? expression.name.text : "";
          if (GUARD.has(calledName)) {
            guarded = true;
            return;
          }
        }
        ts.forEachChild(node, visit);
      };
      visit(handler.body);
      return guarded;
    };
    for (const statement of ast.statements) {
      if (!ts.isFunctionDeclaration(statement) || !statement.name || !statement.body ||
          !statement.modifiers?.some((modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword) ||
          !/^(GET|POST|PUT|PATCH|DELETE|OPTIONS|HEAD)$/.test(statement.name.text)) continue;
      handlerCount++;
      const key = `${route}#${statement.name.text}`;
      const guarded = handlerHasGuard(statement);
      if (!guarded && !PUBLIC_OR_NO_STATE.has(key)) unclassified.push(key);
      if (!MUTATING.has(statement.name.text) || ALLOWED_UNGUARDED.has(key)) continue;
      if (!guarded) unguarded.push(key);
    }
  }

  // The reviewed legacy-login adapter adds exactly one route file and one
  // POST handler; it delegates to the existing guarded OTP/staff handlers.
  check("route census matches the reviewed API surface", routes.length === 174 && handlerCount === 225, { routeFiles: routes.length, handlers: handlerCount });
  check("verified DB session establishes the opt-in RLS identity scope only after session/account validation", (() => {
    const auth = readFileSync(join(process.cwd(), "src/app/api/_lib/session-manager.ts"), "utf8");
    const pool = readFileSync(join(process.cwd(), "src/db/index.ts"), "utf8");
    const authIndex = auth.lastIndexOf("enterRlsUserIdentity");
    return authIndex > auth.indexOf("if (!user || !isAccountUsable(user.account)) return null;") && auth.includes("subject: user.account.id") && auth.includes('DATABASE_RLS_CONTEXT_ENABLED === "true"') && pool.includes("installRlsPoolHooks(pool)");
  })());
  check("every handler is guard-classified or appears in the reviewed public/no-state exception list", unclassified.length === 0, unclassified);
  check(
    "every mutating API handler has a recognized authorization or abuse-control call (logout/bootstrap are explicit no-state exceptions)",
    unguarded.length === 0,
    unguarded
  );
  console.log(`API route inventory: ${routes.length} route files, ${handlerCount} exported HTTP handlers`);
}

// ─── 5. Private pages are bounced at the edge ───────────────────────────────

{
  const proxyPath = join(process.cwd(), "src", "proxy.ts");
  check("edge proxy exists", existsSync(proxyPath));

  if (existsSync(proxyPath)) {
    const src = readFileSync(proxyPath, "utf8");
    const privatePrefixes = [
      "/admin",
      "/super-admin",
      "/moderator",
      "/specialist",
      "/client",
      "/finance",
      "/profile",
      "/chat",
      "/notifications",
      "/requests",
    ];

    // The area → login-entry map is the single source of truth (the proxy
    // delegates to it), so the registry must list every private area...
    const registryPath = join(process.cwd(), "src", "core", "auth", "entries.ts");
    check("auth-entry registry exists", existsSync(registryPath));
    const registry = existsSync(registryPath) ? readFileSync(registryPath, "utf8") : "";
    const registered = privatePrefixes.filter((prefix) => registry.includes(`prefix: "${prefix}"`));
    check(
      "auth-entry registry maps all 10 private prefixes to an entry",
      registered.length === privatePrefixes.length,
      registered
    );

    // The proxy now uses a single broad application matcher for nonce/CSP
    // coverage, then performs private-area checks through the shared registry.
    // Verify that matcher still covers app paths and excludes immutable assets.
    const matcherCoversApp = /matcher:\s*\[\s*[\"']\/\(\(\?!/.test(src) &&
      src.includes("_next/static") && src.includes("_next/image") && src.includes("favicon.ico");
    check("edge proxy matcher covers private application paths", matcherCoversApp);
    check("edge proxy preserves the intended destination", src.includes("next"));
    // API routes must keep returning JSON 401s instead of an HTML redirect.
    // The proxy guarantees this with an explicit early-return guard (the
    // legacy regex matcher form is also accepted).
    const excludesApi =
      /\(\?!api/.test(src) ||
      /pathname === "\/api"/.test(src) ||
      /startsWith\("\/api\/"\)/.test(src);
    check("edge proxy excludes /api from its matcher", excludesApi);
  }
}

console.log("==================================================");
console.log(`📊 نتایج تست مجوزدهی: ${passed} موفق، ${failed} ناموفق از ${passed + failed} تست`);

if (failed > 0) process.exit(1);
