import assert from "node:assert/strict";
import test from "node:test";
import { startRealtimeTokenLease } from "../../src/core/realtime/tokenLease";

const flush = async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); };
const token = (value: string) => ({ token: value, expiresAt: new Date(Date.now() + 300_000).toISOString() });

test("renewal retries in seconds, replaces the deadline, and stops on identity mismatch", async (t) => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: 1_800_000_000_000 });
  const outcomes = [() => token("initial"), () => ({ status: 503 }), () => token("recovered"), () => ({ status: 409 })];
  const events: string[] = [];
  const lease = startRealtimeTokenLease({ request: async () => outcomes.shift()!(), apply: async v => { events.push(v); },
    drop: () => events.push("drop"), degraded: () => events.push("fallback"), jitter: () => 0 });
  const tick = async (ms: number) => { t.mock.timers.tick(ms); await flush(); };
  await flush();
  assert.equal(lease.isCurrent(), true);
  await tick(240_000);
  await tick(1_000);
  await tick(59_000);
  assert.deepEqual(events, ["initial", "fallback", "recovered"]);
  assert.equal(lease.isCurrent(), true, "old deadline was replaced");
  await tick(181_000);
  assert.deepEqual(events, ["initial", "fallback", "recovered", "drop"]);
  assert.equal(lease.isCurrent(), false);
  await tick(300_000);
  assert.equal(events.length, 4);
});

test("outage expires the old transport independently of a pending request, then recovers", async (t) => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: 1_800_000_000_000 });
  let finish!: (value: ReturnType<typeof token>) => void;
  let first = true;
  const events: string[] = [];
  const lease = startRealtimeTokenLease({ request: async () => {
    if (first) { first = false; return token("a"); }
    return new Promise(resolve => { finish = resolve; });
  }, apply: async v => { events.push(v); }, drop: () => events.push("drop"), degraded: () => {}, jitter: () => 0 });
  await flush();
  t.mock.timers.tick(240_000);
  await flush();
  t.mock.timers.tick(60_000);
  assert.equal(lease.isCurrent(), false);
  assert.deepEqual(events, ["a", "drop"]);
  finish(token("b"));
  await flush();
  assert.equal(lease.isCurrent(), true);
  assert.deepEqual(events, ["a", "drop", "b"]);
  lease.stop();
});

test("disconnect aborts a late token request and ignores its response", async () => {
  let signal!: AbortSignal;
  let finish!: (value: ReturnType<typeof token>) => void;
  const lease = startRealtimeTokenLease({ request: async s => { signal = s; return new Promise(resolve => { finish = resolve; }); },
    apply: async () => assert.fail("disconnected identity must not apply a token"), drop: () => {}, degraded: () => assert.fail("no retry") });
  lease.stop();
  assert.equal(signal.aborted, true);
  finish(token("stale"));
  await flush();
  assert.equal(lease.isCurrent(), false);
});

test("renewal applying across the previous deadline cannot resurrect an expired socket", async (t) => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: 1_800_000_000_000 });
  const events: string[] = [];
  let issued = 0;
  let resume!: () => void;
  const lease = startRealtimeTokenLease({ request: async () => token(String(++issued)), apply: async value => {
    events.push(value);
    if (value === "2") await new Promise<void>(resolve => { resume = resolve; });
  }, drop: () => events.push("drop"), degraded: () => events.push("fallback"), jitter: () => 0 });
  await flush();
  t.mock.timers.tick(240_000);
  await flush();
  t.mock.timers.tick(60_000);
  assert.equal(lease.isCurrent(), false);
  resume();
  await flush();
  assert.equal(lease.isCurrent(), false);
  assert.equal(events.at(-1), "fallback");
  t.mock.timers.tick(1_000);
  await flush();
  assert.equal(events.at(-1), "3");
  assert.equal(lease.isCurrent(), true);
  lease.stop();
});
