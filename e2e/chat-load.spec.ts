import { expect, test } from "@playwright/test";
import { fixtureIdentity, loginViaFixtureFresh } from "./helpers/isolated-auth";
import { closePool, dbQuery, seedMarketplaceFlow } from "./helpers/seed";

// An explicit opt-in probe on the isolated runner; never against a deployment.
test("local HTTP chat probe: concurrent paginated history", async ({ playwright }) => {
  test.skip(process.env.KARIXO_CHAT_LOAD_PROBE !== "1" || process.env.KARIXO_E2E_ISOLATED !== "1", "local isolated probe only");
  const [identity] = await dbQuery(`SELECT current_user AS role, current_setting('listen_addresses') AS listen,
    inet_server_addr() IS NULL AS local_socket`);
  expect(identity).toEqual({ role: "karixo_qa", listen: "", local_socket: true });
  const client = await loginViaFixtureFresh(playwright, "client");
  const specialist = await loginViaFixtureFresh(playwright, "specialist");
  try {
    const flow = await seedMarketplaceFlow(client, specialist);
    const thread = await client.get(`/api/chat/conversations?request=${encodeURIComponent(flow.requestId)}`);
    expect(thread.ok()).toBe(true);
    const { data: [{ id }] } = await thread.json();
    await dbQuery(`INSERT INTO messages (conversation_id, sender_id, content, is_read, created_at)
      SELECT $1, $2, 'synthetic history', true, TIMESTAMPTZ '2020-01-01 00:00:00.123456+00' + i * INTERVAL '1 microsecond'
      FROM generate_series(1, 20000) i`, [id, fixtureIdentity("client").id]);
    const path = `/api/chat/messages?conversationId=${encodeURIComponent(id)}`;
    const latest = await specialist.get(path);
    expect(latest.ok()).toBe(true);
    const { data: newest, nextCursor } = await latest.json();
    expect(newest).toHaveLength(50);
    expect(nextCursor).toBeTruthy();
    const newestIds = new Set(newest.map((row: { id: string }) => row.id));
    const times: number[] = [];
    const upstream: number[] = [];
    const start = performance.now();
    for (let window = 0; window < 3; window++) {
      await Promise.all(Array.from({ length: 24 }, async (_, i) => {
        const sent = performance.now();
        const priorPage = i % 2 === 0;
        const response = await specialist.get(priorPage ? `${path}&before=${encodeURIComponent(nextCursor)}` : path, { timeout: 15_000 });
        expect(response.status()).toBe(200);
        const { data } = await response.json();
        expect(data).toHaveLength(50);
        expect(data.every((row: { id: string }) => newestIds.has(row.id) !== priorPage)).toBe(true);
        times.push(performance.now() - sent);
        const elapsed = response.headers()['x-fixture-upstream-ms'];
        if (elapsed) upstream.push(Number(elapsed));
        await response.dispose();
      }));
    }
    const elapsedMs = performance.now() - start;
    times.sort((a, b) => a - b);
    upstream.sort((a, b) => a - b);
    const [db] = await dbQuery(`SELECT pg_database_size(current_database())::text AS bytes,
      numbackends AS connections FROM pg_stat_database WHERE datname = current_database()`);
    const result = { requests: times.length, concurrency: 24, historicalRows: 20000,
      p50Ms: +times[35].toFixed(1), p95Ms: +times[68].toFixed(1), maxMs: +times.at(-1)!.toFixed(1), upstreamP95Ms: upstream.at(68) ?? null,
      throughputPerSecond: +(1000 * times.length / elapsedMs).toFixed(1), db };
    console.log("Isolated chat HTTP probe:", JSON.stringify(result));
    await test.info().attach("local-chat-http-probe", { body: JSON.stringify(result, null, 2), contentType: "application/json" });
  } finally {
    await specialist.dispose();
    await closePool();
  }
});

test('local baseline: 50 independent authenticated sessions', async ({ playwright }) => {
  test.skip(process.env.KARIXO_CHAT_LOAD_PROBE !== '1' || process.env.KARIXO_E2E_ISOLATED !== '1', 'isolated fixture only');
  const [identity] = await dbQuery(`SELECT current_user AS role, current_setting('listen_addresses') AS listen, inet_server_addr() IS NULL AS local_socket`);
  expect(identity).toEqual({ role: 'karixo_qa', listen: '', local_socket: true });
  const sessions: Awaited<ReturnType<typeof loginViaFixtureFresh>>[] = [];
  try {
    for (let offset = 0; offset < 50; offset += 10) {
      const batch = await Promise.all(Array.from({length: 10}, (_, i) => loginViaFixtureFresh(playwright, i % 2 ? "specialist" : "client")));
      sessions.push(...batch);
    }
    const flow = await seedMarketplaceFlow(sessions[0], sessions[1]);
    const thread = await sessions[0].get(`/api/chat/conversations?request=${encodeURIComponent(flow.requestId)}`);
    expect(thread.ok()).toBe(true);
    const { data: [{ id }] } = await thread.json();
    const sends = await sessions[0].post('/api/chat/messages', { data: { conversationId: id, content: 'load fixture' } });
    expect(sends.ok()).toBe(true);
    const cookies = await Promise.all(sessions.map(c => c.storageState()));
    const keys = cookies.map(s => s.cookies.find(c => c.name === 'karixo_session')?.value);
    expect(keys.every(Boolean)).toBe(true);
    expect(new Set(keys).size).toBe(50);
    const paths = ['/api/auth/session', '/api/chat/conversations', `/api/chat/messages?conversationId=${encodeURIComponent(id)}`];
    const times: { path: number; ms: number; status: number; upstream?: number }[] = [];
    let maxObservedConnections = 0;
    for (let window = 0; window < 3; window++) {
      const pending = sessions.map(async (ctx, i) => {
        const path = (i + window) % paths.length;
        const start = performance.now();
        try {
          const response = await ctx.get(paths[path], { timeout: 15_000 });
          const upstream = response.headers()['x-fixture-upstream-ms'];
          times.push({path, status: response.status(), ms: performance.now() - start, upstream: upstream ? Number(upstream) : undefined});
          await response.dispose();
        } catch { times.push({path, status: 0, ms: performance.now() - start}); }
      });
      const [sample] = await dbQuery(`SELECT count(*)::int AS connections FROM pg_stat_activity WHERE datname=current_database()`);
      maxObservedConnections = Math.max(maxObservedConnections, Number(sample.connections));
      await Promise.all(pending);
    }
    const ms = times.map(r => r.ms).sort((a,b)=>a-b);
    const upstream = times.flatMap(r => r.upstream === undefined ? [] : [r.upstream]).sort((a,b) => a-b);
    const results = {
      requests: times.length, sessions: keys.length, distinctActors: 2, errors: times.filter(r => r.status !== 200).length,
      p95Ms: +ms[Math.ceil(ms.length * .95) - 1].toFixed(1),
      upstreamP95Ms: upstream[Math.ceil(upstream.length * .95) - 1] ?? null,
      maxObservedConnections,
      endpoints: paths.map((path, i) => {
        const set = times.filter(r => r.path === i).map(r => r.ms).sort((a,b)=>a-b);
        return { path: path.split('?')[0], p95Ms: +set[Math.ceil(set.length * .95)-1].toFixed(1) };
      }),
    };
    console.log('Isolated 50-session baseline:', JSON.stringify(results));
    expect(results.errors).toBe(0);
  } finally {
    await Promise.all(sessions.map(ctx => ctx.dispose()));
    await closePool();
  }
});
