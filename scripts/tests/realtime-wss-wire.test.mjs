import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:https';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { WebSocketServer } from 'ws';

const cert = process.env.KARIXO_WSS_FIXTURE_CERT;
if (!cert) {
  test('validated loopback WSS: forced disconnect, authenticated rejoin and account switch', { timeout: 20_000 }, () => {
    const dir = mkdtempSync(join(tmpdir(), 'karixo-wss.'));
    try {
      const crt = join(dir, 'server.crt'), key = join(dir, 'server.key');
      execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=localhost',
        '-addext', 'subjectAltName=IP:127.0.0.1', '-keyout', key, '-out', crt], { stdio: 'pipe' });
      execFileSync(process.execPath, ['--import', 'tsx', '--test', '--test-force-exit', fileURLToPath(import.meta.url)], {
        env: { PATH: process.env.PATH, NODE_EXTRA_CA_CERTS: crt, KARIXO_WSS_FIXTURE_CERT: crt, KARIXO_WSS_FIXTURE_KEY: key }, timeout: 17_000, stdio: "inherit",
      });
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
} else {
  test('real TLS + Supabase RealtimeClient; local Phoenix fixture, no hosted publication', { timeout: 14_000 }, async (t) => {
    const http = createServer({ cert: readFileSync(cert), key: readFileSync(process.env.KARIXO_WSS_FIXTURE_KEY) });
    const ws = new WebSocketServer({ server: http, path: '/realtime/v1/websocket' });
    const connections = [];
    const errors = [];
    process.env.SUPABASE_JWT_SECRET = 'loopback-fixture-not-a-deployment-secret';
    const { mintRealtimeToken, verifyRealtimeToken } = await import('../../src/core/realtime/supabaseJwt.ts');
    ws.on('connection', (socket, req) => {
      if (!req.socket.encrypted) errors.push('not TLS');
      const conn = { socket, joins: new Map() };
      connections.push(conn);
      socket.on('message', raw => void (async () => {
        const [joinRef, ref, topic, event, payload] = JSON.parse(raw.toString());
        const send = (response) => socket.send(JSON.stringify([joinRef, ref, topic, 'phx_reply', { status: 'ok', response }]));
        if (event === 'phx_join') {
          const subject = (await verifyRealtimeToken(payload.access_token))?.sub;
          if (!subject) throw new Error('join missing a verifiable token');
          const filters = payload.config.postgres_changes.map((filter, index) => ({ ...filter, id: index + 1 }));
          conn.joins.set(topic, { joinRef, subject });
          send({ postgres_changes: filters });
        } else if (event === 'phx_leave' || event === 'heartbeat') send({});
      })().catch(error => errors.push(String(error))));
    });
    await new Promise(resolve => http.listen(0, '127.0.0.1', resolve));
    try {
      process.env.NEXT_PUBLIC_REALTIME_ENABLED = 'true';
      process.env.NEXT_PUBLIC_SUPABASE_URL = `https://127.0.0.1:${http.address().port}`;
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'fixture-public-key';
      t.mock.method(globalThis, 'fetch', async (url, options) => {
        assert.equal(url, '/api/realtime/token');
        assert.equal(options.method, 'POST');
        return Response.json({ data: await mintRealtimeToken(options.headers['X-Karixo-Expected-User']) });
      });
      globalThis.window = {}; // wsService's browser-only guard; native Node WebSocket still opens real TLS.
      const { wsService } = await import('../../src/core/services/wsService.ts');
      try {
        const waitFor = async (condition) => {
          for (let i = 0; i < 200; i++) {
            assert.deepEqual(errors, []);
            if (condition()) return;
            await pause(30);
          }
          assert.fail('expected WSS event did not arrive');
        };
        const events = [], subscriptions = [];
        wsService.on('transport:subscribed', () => subscriptions.push('a'), 'alice');
        wsService.on('transport:subscribed', () => subscriptions.push('b'), 'bob');
        wsService.on('message:new', evt => events.push(['a', evt]), 'alice');
        wsService.on('message:new', evt => events.push(['b', evt]), 'bob');
        const send = (connection, conversation) => {
          const topic = 'realtime:karixo:changes:messages';
          const join = connection.joins.get(topic);
          connection.socket.send(JSON.stringify([join.joinRef, null, topic, 'postgres_changes', { ids: [1], data: {
            schema: 'public', table: 'messages', type: 'INSERT', columns: [], record: { conversation_id: conversation, content: 'never used by invalidation listeners' },
          } }]));
        };
        const release = wsService.connect('alice');
        await waitFor(() => subscriptions.length === 2);
        assert.ok([...connections[0].joins.values()].every(join => join.subject === 'alice'));
        send(connections[0], 'first');
        await waitFor(() => events.length === 1);
        connections[0].socket.terminate();
        await waitFor(() => connections.length >= 2 && subscriptions.length === 4);
        assert.ok([...connections[1].joins.values()].every(join => join.subject === 'alice'));
        send(connections[1], 'rejoined');
        await waitFor(() => events.length === 2);
        wsService.connect('bob');
        release(); // late cleanup cannot close Bob's connection
        await waitFor(() => subscriptions.includes('b') && connections.at(-1).joins.size === 2);
        assert.ok([...connections.at(-1).joins.values()].every(join => join.subject === 'bob'));
        send(connections.at(-1), 'new-identity');
        await waitFor(() => events.length === 3);
        await waitFor(() => connections[1].socket.readyState === connections[1].socket.CLOSED);
        assert.deepEqual(events.map(([who, evt]) => [who, evt.conversationId, evt.payload]),
          [['a', 'first', {}], ['a', 'rejoined', {}], ['b', 'new-identity', {}]]);
      } finally { wsService.close(); delete globalThis.window; }
    } finally {
      for (const socket of ws.clients) socket.terminate();
      ws.close();
      await new Promise(resolve => http.close(resolve));
    }
  });
}
