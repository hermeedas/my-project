// ─── KARIXO OBSERVABILITY PII SCRUB (P5) ─────────────────────────────────
// Sentry payloads must never carry personal data: phones, emails and IPs are
// personal data under Iranian privacy expectations and GDPR-style care. Every
// non-KIV event that leaves the app passes through `scrubEvent` (wired as the
// Sentry `beforeSend` hook); every value logged by loggerService is scrubbed
// at ingest. KIV API events are dropped rather than exported.
//
// The scrubber is pure and dependency-light so it can run in any runtime
// (server, edge, client) and be unit-tested without a database.

import { maskMobile } from "@/services/otp/otp-phone";

/** Sentry v11 defaults to collecting request/database/AI data; opt out explicitly. */
export function restrictiveSentryDataCollection() {
  return {
    userInfo: false,
    cookies: false,
    httpHeaders: false,
    httpBodies: [],
    urlQueryParams: false,
    graphQL: { document: false, variables: false },
    genAI: { inputs: false, outputs: false },
    mcp: { inputs: false, outputs: false },
    databaseQueryData: false,
    queues: false,
    stackFrameVariables: false,
    frameContextLines: 0,
  };
}

/** Iranian mobile in any common form (with/without +98 / 0098 / leading 0). */
const PHONE_RE =
  /(\+98|0098|98|0)?9\d{9}/g;
/** Bare 11-digit 0-prefixed number not already caught by PHONE_RE. */
const PHONE_RE_BARE = /(?<!\d)0\d{10}(?!\d)/g;
const EMAIL_RE = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g;
const IPV4_RE = /\b(?:\d{1,3}\.){3}\d{1,3}\b/g;

/** Masks an Iranian phone the same way the OTP layer does (0912***67). */
export function maskPhone(value: string): string {
  return maskMobile(value.replace(/[^\d+]/g, ""));
}

/** Scrubs a single string: phones, emails, IPv4 addresses. */
export function scrubString(input: string): string {
  return input
    .replace(PHONE_RE, (m) => maskPhone(m))
    .replace(PHONE_RE_BARE, (m) => maskPhone(m))
    .replace(EMAIL_RE, "***@***")
    .replace(IPV4_RE, "***.***.***.***");
}

/**
 * Deep-scrubs a value: string leaves are scrubbed; object/array shapes are
 * preserved (used for `extra`, `contexts`, `user`, tags, breadcrumbs…).
 */
export function scrubValue(value: unknown): unknown {
  if (typeof value === "string") return scrubString(value);
  if (Array.isArray(value)) return value.map((v) => scrubValue(v));
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
      out[key] = scrubValue(val);
    }
    return out;
  }
  return value;
}

const KIV_API_PATH = /(?:^|\/)(?:api\/specialists\/me\/identity-cases|api\/identity|identity-verification)(?:[\/#?]|$)/i;

function isKivApiPath(value: unknown): boolean {
  if (typeof value !== "string") return false;
  if (KIV_API_PATH.test(value)) return true;
  try {
    const path = new URL(value, "https://karixo.invalid").pathname;
    return KIV_API_PATH.test(path);
  } catch {
    return false;
  }
}

/**
 * KIV route failures are not sent to Sentry at all. Generic PII scrubbing is
 * not an adequate boundary for identity-document/biometric data, so KIV API
 * telemetry is dropped rather than transformed and exported.
 */
export function shouldDropKivEvent(event: unknown): boolean {
  if (typeof event !== "object" || event === null) return false;
  const value = event as Record<string, unknown>;
  const request = value.request as Record<string, unknown> | undefined;
  const contexts = value.contexts as Record<string, unknown> | undefined;
  const contextRequest = contexts?.request as Record<string, unknown> | undefined;
  const tags = value.tags as Record<string, unknown> | undefined;
  return [
    request?.url,
    contextRequest?.url,
    value.transaction,
    tags?.["http.route"],
    tags?.transaction,
  ].some(isKivApiPath);
}

/**
 * Sentry `beforeSend` hook: scrubs every PII-bearing part of a captured
 * non-KIV event. Works on the plain-JSON Sentry event shape without depending
 * on SDK internals. Mutates and returns the same event.
 */
export function scrubEvent<T extends object>(event: T): T {
  const e = event as unknown as Record<string, unknown>;
  if (typeof e.message === "string") {
    e.message = scrubString(e.message);
  }
  if (typeof e.extra === "object" && e.extra !== null) {
    e.extra = scrubValue(e.extra) as Record<string, unknown>;
  }
  if (e.exception && typeof e.exception === "object") {
    const values = Array.isArray((e.exception as { values?: unknown }).values)
      ? ((e.exception as { values: unknown[] }).values as Array<Record<string, unknown>>)
      : [];
    for (const v of values) {
      if (typeof v.value === "string") v.value = scrubString(v.value);
      if (typeof v.type === "string") v.type = scrubString(v.type);
      const stack = v.stacktrace as { frames?: Array<Record<string, unknown>> } | undefined;
      if (stack?.frames) {
        for (const frame of stack.frames) {
          if (typeof frame.filename === "string") frame.filename = scrubString(frame.filename);
          if (typeof frame.function === "string") frame.function = scrubString(frame.function);
          if (typeof frame.context_line === "string") frame.context_line = scrubString(frame.context_line);
        }
      }
    }
  }
  if (typeof e.user === "object" && e.user !== null) {
    const user = e.user as Record<string, unknown>;
    if (typeof user.ip_address === "string") user.ip_address = scrubString(user.ip_address);
    if (typeof user.email === "string") user.email = scrubString(user.email);
    if (typeof user.phone === "string") user.phone = scrubString(user.phone);
    if (typeof user.username === "string") user.username = scrubString(user.username);
  }
  const contexts = e.contexts as Record<string, unknown> | undefined;
  if (contexts && typeof contexts === "object") {
    const request = contexts.request as Record<string, unknown> | undefined;
    if (request) {
      if (typeof request.headers === "object" && request.headers !== null) {
        request.headers = scrubValue(request.headers);
      }
      const url = request.url as string | undefined;
      if (typeof url === "string") request.url = scrubString(url);
      if (typeof request.query_string === "string") request.query_string = scrubString(request.query_string);
    }
    const device = contexts.device as Record<string, unknown> | undefined;
    if (device) {
      if (typeof device.ip_address === "string") device.ip_address = scrubString(device.ip_address);
    }
  }
  // Sweep the whole event one last time for anything we missed (breadcrumbs,
  // custom tags, module metadata) — preserves structure, removes PII.
  return scrubValue(e) as unknown as T;
}

/** Export an allowlisted error envelope. Regex masking cannot sanitize unknown
 * payloads, exception messages, signed URLs, frames with locals, or chat text. */
export function minimalSentryEvent<T extends object>(event: T): T | null {
  if (shouldDropKivEvent(event)) return null;
  const input = event as Record<string, unknown>;
  const trace = (input.contexts as { trace?: { trace_id?: unknown; span_id?: unknown } } | undefined)?.trace;
  const traceId = trace?.trace_id;
  const spanId = trace?.span_id;
  const exceptions = (input.exception as { values?: { type?: unknown; stacktrace?: { frames?: Record<string, unknown>[] } }[] } | undefined)?.values;
  const allowTypes = new Set(['Error', 'TypeError', 'RangeError', 'SyntaxError', 'ReferenceError', 'AbortError', 'TimeoutError']);
  const values = (Array.isArray(exceptions) ? exceptions : []).slice(-4).map(({ type, stacktrace }) => ({
    type: typeof type === 'string' && allowTypes.has(type) ? type : 'Error',
    value: 'Details withheld',
    stacktrace: { frames: (Array.isArray(stacktrace?.frames) ? stacktrace.frames : []).slice(-25).map((frame) => ({
      ...(typeof frame.filename === 'string' && /^(?:app:\/\/\/)?(?:\.next\/)?(?:static|server)\/(?:chunks\/)?[a-z0-9_./\[\]-]{1,200}\.js$/i.test(frame.filename) && !frame.filename.includes('..') ? { filename: frame.filename } : {}),
      ...(Number.isSafeInteger(frame.lineno) && Number(frame.lineno) > 0 ? { lineno: frame.lineno } : {}),
      ...(Number.isSafeInteger(frame.colno) && Number(frame.colno) > 0 ? { colno: frame.colno } : {}),
    })) },
  }));
  const release = input.release;
  const environment = input.environment;
  const id = input.event_id;
  return {
    platform: 'javascript', level: 'error',
    ...(typeof id === 'string' && /^[a-f0-9]{32}$/.test(id) ? { event_id: id } : {}),
    ...(typeof release === 'string' && /^[a-f0-9]{40}$/.test(release) ? { release } : {}),
    ...(environment === 'production' || environment === 'staging' || environment === 'development' ? { environment } : {}),
    ...(typeof traceId === 'string' && /^[a-f0-9]{32}$/.test(traceId) && typeof spanId === 'string' && /^[a-f0-9]{16}$/.test(spanId) ? { contexts: { trace: { trace_id: traceId, span_id: spanId } } } : {}),
    ...(values.length ? { exception: { values } } : { message: 'Application error' }),
  } as T;
}
