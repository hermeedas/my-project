import { channel } from "node:diagnostics_channel";
import type { IncomingMessage, ServerResponse } from "node:http";
import { performance } from "node:perf_hooks";

const families = new Set(["auth", "identity", "payments", "finance", "files", "chat", "specialists", "health", "live", "admin"]);
const methods = new Set(["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"]);
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
const registered = Symbol.for("karixo.managed.http.metrics.v1");

export function httpMetricRoute(url: string | undefined): string | null {
  const match = /^\/api(?:\/([a-z]+)(?=[\/?]|$)|[?\/]|$)/.exec(url ?? "");
  return match ? match[1] && families.has(match[1]) ? match[1] : "other" : null;
}

// Node HTTP diagnostics expose completion/status without wrapping handlers or
// intercepting streams. Never inspect headers except the server-generated ID.
export function installHttpMetrics(write: (value: string) => void, sampleBps: number) {
  if (!Number.isInteger(sampleBps) || sampleBps < 0 || sampleBps > 10000) throw Error("INVALID_API_LOG_SAMPLING");
  const starts = new WeakMap<ServerResponse, { t: number; route: string; method: string }>();
  const start = channel("http.server.request.start"), finish = channel("http.server.response.finish");
  const startListener = (msg: unknown) => {
    const { request, response } = msg as { request: IncomingMessage; response: ServerResponse };
    const route = httpMetricRoute(request.url);
    if (route) starts.set(response, { t: performance.now(), route, method: methods.has(request.method ?? "") ? request.method! : "OTHER" });
  };
  const finishListener = (msg: unknown) => {
    const { response } = msg as { response: ServerResponse };
    const entry = starts.get(response);
    if (!entry) return;
    starts.delete(response);
    const status = response.statusCode;
    if (status < 500 && Math.random() * 10000 >= sampleBps) return;
    const requestId = response.getHeader("x-request-id");
    // Log sinks shouldn't fail requests; never include the thrown object's contents.
    try { write(JSON.stringify({ component:"web", event:"api_completed", route:entry.route, method:entry.method, status,
      durationMs: Math.round(10*Math.max(0,performance.now()-entry.t))/10,
      ...(typeof requestId === "string" && uuid.test(requestId) ? { requestId } : {}) })); } catch { /* no request disruption */ }
  };
  start.subscribe(startListener); finish.subscribe(finishListener);
  return () => { start.unsubscribe(startListener); finish.unsubscribe(finishListener); };
}

export function registerManagedHttpMetrics(env = process.env) {
  if (env.KARIXO_MANAGED_RUNTIME !== "true" || env.KARIXO_API_LOGGING !== "true") return;
  const scope = globalThis as typeof globalThis & { [registered]?: boolean };
  if (scope[registered]) return;
  const raw = env.KARIXO_API_LOG_SAMPLE_BPS ?? "1000";
  if (!/^\d{1,5}$/.test(raw) || Number(raw)>10000) {
    console.error('{"component":"web","event":"invalid_api_sampling"}');
    return;
  }
  installHttpMetrics((line)=>console.log(line),Number(raw));
  scope[registered] = true;
}
