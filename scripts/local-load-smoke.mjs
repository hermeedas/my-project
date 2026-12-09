#!/usr/bin/env node
// Short loopback-only capacity smoke. This is not a managed staging benchmark.
import { setTimeout as wait } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";

const ROUTES = [
  { kind: "readiness", path: "/api/health", ok: (b) => b?.ok === true },
  { kind: "catalog", path: "/api/categories", ok: (b) => b?.success === true && Array.isArray(b.data) && b.data.length > 0 },
];
const MAX_IN_FLIGHT = 12;
const DEADLINE_MS = 1500;
const BODY_LIMIT = 1024 * 1024;

function origin(value) {
  const url = new URL(value);
  if (!/^http:\/\/(?:127\.0\.0\.1|\[::1\]):[0-9]+\/?$/.test(value) || !url.port) throw new Error("LOCAL_LOAD_LOOPBACK_REQUIRED");
  return url.origin;
}

function quantile(values, p) {
  return values.length ? Math.round(values[Math.ceil(values.length * p) - 1] * 10) / 10 : null;
}

async function sample(base, route, fetcher) {
  const started = performance.now();
  let finding = "transport";
  try {
    const response = await fetcher(`${base}${route.path}`, { redirect: "manual", cache: "no-store", signal: AbortSignal.timeout(DEADLINE_MS) });
    if (!response.ok) {
      finding = response.status === 429 ? "throttled" : "http";
      await response.body?.cancel();
    } else if (!response.headers.get("content-type")?.startsWith("application/json") || !response.body) {
      finding = "contract";
      await response.body?.cancel();
    } else {
      finding = "contract";
      let bytes = 0;
      const chunks = [];
      for await (const chunk of response.body) {
        bytes += chunk.byteLength;
        if (bytes > BODY_LIMIT) return { finding, elapsed: performance.now() - started };
        chunks.push(chunk);
      }
      if (route.ok(JSON.parse(Buffer.concat(chunks).toString("utf8")))) finding = "ok";
    }
  } catch {
    // No URLs, payload, cookies or exception text in the report.
  }
  return { finding, elapsed: performance.now() - started };
}

export async function localLoadSmoke({ url, rps = 20, seconds = 10 }, fetcher = fetch) {
  const base = origin(url);
  if (!Number.isInteger(rps) || rps < 2 || rps > 60 || !Number.isInteger(seconds) || seconds < 1 || seconds > 30) {
    throw new Error("LOCAL_LOAD_BOUNDS_INVALID");
  }
  for (const route of ROUTES) {
    if ((await sample(base, route, fetcher)).finding !== "ok") throw new Error(`LOCAL_LOAD_PREFLIGHT_${route.kind.toUpperCase()}`);
  }
  const started = performance.now();
  const inFlight = new Set();
  const reports = ROUTES.map(({ kind }) => ({ kind, served: [], failed: {}, dropped: 0 }));
  for (let i = 0; i < seconds * rps; i++) {
    const due = started + i * 1000 / rps;
    if (due > performance.now()) await wait(due - performance.now());
    const index = i % ROUTES.length;
    const target = reports[index];
    if (inFlight.size >= MAX_IN_FLIGHT || performance.now() - due >= 1000 / rps) {
      target.dropped++;
      continue;
    }
    const job = sample(base, ROUTES[index], fetcher).then(({ finding, elapsed }) => {
      if (finding === "ok") target.served.push(elapsed);
      else target.failed[finding] = (target.failed[finding] ?? 0) + 1;
    });
    inFlight.add(job);
    void job.then(() => inFlight.delete(job));
  }
  await Promise.all(inFlight);
  const routes = reports.map(({ kind, served, failed, dropped }) => {
    served.sort((a, b) => a - b);
    return { kind, success: served.length, failed, dropped, p50Ms: quantile(served, .50), p95Ms: quantile(served, .95), p99Ms: quantile(served, .99) };
  });
  const smokePassed = routes.every((route) => route.success > 0 && route.p95Ms <= 300 && route.p99Ms <= DEADLINE_MS && !Object.keys(route.failed).length && !route.dropped);
  return { kind: "loopback_read_smoke", rps, seconds, routes, smokePassed, stagingCapacityVerified: false };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    if (process.argv.length < 3 || process.argv.length > 5) throw new Error("LOCAL_LOAD_USAGE");
    const [, , url, rps = "20", seconds = "10"] = process.argv;
    const report = await localLoadSmoke({ url, rps: Number(rps), seconds: Number(seconds) });
    console.log(JSON.stringify(report));
    if (!report.smokePassed) process.exitCode = 1;
  } catch (error) {
    console.error(/^LOCAL_LOAD_[A-Z_]+$/.test(error?.message ?? "") ? error.message : "LOCAL_LOAD_INPUT_UNAVAILABLE");
    process.exitCode = 2;
  }
}
