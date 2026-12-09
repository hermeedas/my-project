// ─── KARIXO OBSERVABILITY SUITE (P5) ─────────────────────────────────────
// Verifies the errors-only Sentry integration without needing a DSN or the
// network:
//   - PII scrub correctness (phones / emails / IPv4, nested values, full
//     Sentry-event shape) — the privacy gate for the whole integration
//   - loggerService scrubs at ingest, no longer posts to the dead /api/logs
//     sink, and stays a no-op when SENTRY_DSN is unset (out-of-band)
//   - ErrorHandler normalization + scrub at the boundary
//
// No database required (pure unit tests).

import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  maskPhone,
  scrubString,
  scrubValue,
  scrubEvent,
  shouldDropKivEvent,
  restrictiveSentryDataCollection,
} from "@/core/observability/scrub";
import { loggerService } from "@/core/services/loggerService";
import { ErrorHandler } from "@/core/utils/errorHandler";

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

function main() {
  console.log("\n🛰️  Karixo Observability Suite (P5)");
  console.log("==================================================");

  // ── 1. Scrub: phones ────────────────────────────────────────────────────
  check("maskPhone masks an Iranian mobile (0912***67)", maskPhone("09121234567") === "0912***67", maskPhone("09121234567"));
  check("maskPhone masks +98 form", maskPhone("+989121234567") === "0912***67");
  check("maskPhone masks 0098 form", maskPhone("00989121234567") === "0912***67");
  check("scrubString masks a phone inside text", scrubString("تماس با 09121234567 فوری") === "تماس با 0912***67 فوری");
  check("scrubString masks a bare 11-digit landline", scrubString("شماره 02123456789 تماس") === "شماره 0212***89 تماس");
  check("scrubString leaves short numeric ids alone", scrubString("id=12345") === "id=12345");

  // ── 2. Scrub: emails + IPs ──────────────────────────────────────────────
  check("scrubString masks an email", scrubString("mail: ali@example.com ok") === "mail: ***@*** ok");
  check("scrubString masks IPv4", scrubString("from 192.168.10.1 hit") === "from ***.***.***.*** hit");
  check("scrubValue deep-scrubs nested objects/arrays", (() => {
    const out = scrubValue({
      phone: "09121234567",
      list: [{ ip: "10.0.0.1" }],
      keep: "سلام",
      n: 42,
    }) as Record<string, unknown>;
    return (
      out.phone === "0912***67" &&
      (out.list as Array<Record<string, unknown>>)[0].ip === "***.***.***.***" &&
      out.keep === "سلام" &&
      out.n === 42
    );
  })());

  // ── 3. Scrub: full Sentry event shape ───────────────────────────────────
  const event = scrubEvent({
    message: "پرداخت ناموفق برای 09121234567 از 192.168.1.1",
    extra: { phone: "09121234567", email: "a@b.com" },
    exception: {
      values: [
        {
          type: "Error",
          value: "OTP failed for +989121234567",
          stacktrace: { frames: [{ filename: "file:///app/src/a.ts", context_line: "fetch(10.0.0.5)" }] },
        },
      ],
    },
    user: { ip_address: "10.20.30.40", email: "x@y.z" },
    contexts: { request: { url: "https://karixo.ir/api?phone=09121234567", headers: { "x-forwarded-for": "10.0.0.9" } } },
    event_id: "abc",
  } as any);

  check("scrubEvent scrubs message + extra", (() => {
    const e = event as any;
    return (
      !String(e.message).includes("09121234567") &&
      String(e.message).includes("***") &&
      e.extra.phone === "0912***67" &&
      e.extra.email === "***@***"
    );
  })(), event.message);
  check("scrubEvent scrubs exception values/frames", (() => {
    const e = event as any;
    const ex = e.exception.values[0];
    return !ex.value.includes("989121234567") && !ex.stacktrace.frames[0].context_line.includes("10.0.0.5");
  })());
  check("scrubEvent scrubs user + request context", (() => {
    const e = event as any;
    return (
      !String(e.user.ip_address).includes("10.20.30.40") &&
      e.user.email === "***@***" &&
      !e.contexts.request.url.includes("09121234567") &&
      !e.contexts.request.headers["x-forwarded-for"].includes("10.0.0.9")
    );
  })());
  check("scrubEvent never drops a non-KIV event", (event as any).event_id === "abc");
  check("Sentry drops KIV request events instead of exporting biometric-context errors", shouldDropKivEvent({ request: { url: "https://karixo.ir/api/specialists/me/identity-cases/00000000-0000-4000-8000-000000000001/artifacts" } }));
  check("Sentry drops KIV transaction names even without a request object", shouldDropKivEvent({ transaction: "POST /api/specialists/me/identity-cases" }));
  check("Sentry drops KIV route tags", shouldDropKivEvent({ tags: { "http.route": "/api/specialists/me/identity-cases/[caseId]" } }));
  check("Sentry does not suppress unrelated routes", !shouldDropKivEvent({ request: { url: "https://karixo.ir/api/payments" } }));
  const collection = restrictiveSentryDataCollection();
  check("Sentry v11 automatic user/cookie/header/body/query collection is explicitly disabled", !collection.userInfo && collection.cookies === false && collection.httpHeaders === false && collection.httpBodies.length === 0 && collection.urlQueryParams === false);
  check("Sentry v11 database/AI/queue/GraphQL/MCP payload collection is disabled", !collection.databaseQueryData && !collection.queues && !collection.genAI.inputs && !collection.genAI.outputs && !collection.mcp.inputs && !collection.mcp.outputs && !collection.graphQL.document && !collection.graphQL.variables);
  check("Sentry v11 stack variables and source context are disabled", collection.stackFrameVariables === false && collection.frameContextLines === 0);

  // ── 4. loggerService: scrub at ingest + dead sink removed ───────────────
  loggerService.clearLogs();
  loggerService.error("پرداخت ناموفق", { phone: "09121234567", userId: "u_123", stack: "at x (10.1.2.3)" });
  const errLog = loggerService.getLogs("error")[0];
  check("loggerService scrubs data at ingest", (() => {
    const d = errLog?.data as Record<string, unknown>;
    return d?.phone === "0912***67" && !String(d?.stack).includes("10.1.2.3");
  })(), errLog?.data);

  const loggerSrc = readFileSync(join(process.cwd(), "src", "core", "services", "loggerService.ts"), "utf8");
  check(
    "dead /api/logs sink removed from loggerService (no functional reference)",
    !loggerSrc.includes('fetch("/api/logs"') && !loggerSrc.includes("sendToServer("),
    loggerSrc.split("\n").filter((l) => l.includes("api/logs") || l.includes("sendToServer"))
  );
  check("loggerService keeps the in-memory ring", Array.isArray(loggerService.getLogs()) && loggerService.getLogs().length >= 1);

  // ── 5. No-DSN safety: observability must never break the app ────────────
  const env = process.env as Record<string, string | undefined>;
  const prevEnv = env.NODE_ENV;
  const prevDsn = env.SENTRY_DSN;
  env.NODE_ENV = "production";
  delete env.SENTRY_DSN;
  let crashed = false;
  try {
    loggerService.error("خطای تست بدون DSN", { n: 1 });
  } catch {
    crashed = true;
  }
  if (prevEnv === undefined) delete env.NODE_ENV;
  else env.NODE_ENV = prevEnv;
  if (prevDsn === undefined) delete env.SENTRY_DSN;
  else env.SENTRY_DSN = prevDsn;
  check("loggerService error() is a safe no-op without SENTRY_DSN", !crashed);

  // ── 6. ErrorHandler: normalization + scrub at the boundary ──────────────
  const appErr = ErrorHandler.handle(new Error("مشکل در پرداخت 09121234567"), "payment");
  check("ErrorHandler.normalize returns AppError shape", appErr.code === "UNKNOWN_ERROR" && typeof appErr.message === "string");
  check("ErrorHandler scrubs phone from the handled message", !appErr.message.includes("09121234567") && appErr.message.includes("***"), appErr.message);
  const stringErr = ErrorHandler.normalize("boom");
  check("ErrorHandler.normalize handles plain strings", stringErr.code === "ERROR" && stringErr.message === "boom");
  const objErr = ErrorHandler.normalize({ code: "E1", message: "m" });
  check("ErrorHandler.normalize passes through AppError objects", objErr.code === "E1" && objErr.message === "m");
  const wrapped = ErrorHandler.normalize(null);
  check("ErrorHandler.normalize handles unknown input", wrapped.code === "UNKNOWN_ERROR");

  console.log("==================================================");
  console.log(`📊 نتایج مشاهده‌پذیری: ${passed} موفق، ${failed} ناموفق از ${passed + failed} تست`);
  if (failed > 0) process.exit(1);
}

main();
