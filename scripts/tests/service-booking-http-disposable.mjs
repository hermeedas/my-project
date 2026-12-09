#!/usr/bin/env node
// End-to-end service configuration test against a real Next HTTP server and the
// least-privilege karixo_runtime PostgreSQL role. The caller/session is created
// through the production signed-session path; only fixture setup/inspection uses
// the isolated test admin connection.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';
import pg from 'pg';

const adminUrl = process.env.KARIXO_RLS_TEST_ADMIN_DATABASE_URL;
const runtimeUrl = process.env.KARIXO_RLS_TEST_RUNTIME_DATABASE_URL;
const secret = process.env.KARIXO_RLS_TEST_SECRET;
assert.ok(adminUrl && runtimeUrl && /^[a-f0-9]{64}$/i.test(secret ?? ''), 'isolated RLS fixture inputs required');

const admin = new pg.Client({ connectionString: adminUrl });
await admin.connect();
const suffix = crypto.randomUUID();
const userA = `http-service-owner-${suffix}`;
const userB = `http-service-other-${suffix}`;
const profileA = `http-service-profile-${suffix}`;
const profileB = `http-service-profile-${suffix}-b`;
const category = `http-service-category-${suffix}`;
const service = `svc_http_${suffix.replaceAll('-', '')}`;
const slug = `http-service-${suffix}`;
const phones = [`09${String(Date.now()).slice(-9)}`, `08${String(Date.now() + 1).slice(-9)}`];
let server;
let sessionA;
let sessionB;
let appPool;
let port;

try {
  await admin.query(`INSERT INTO public.users(id,phone,role,is_active,is_verified,phone_verified_at)
    VALUES ($1,$3,'specialist',true,true,now()),($2,$4,'specialist',true,true,now())`,
    [userA, userB, phones[0], phones[1]]);
  await admin.query(`INSERT INTO public.specialist_profiles(id,user_id,verification_status,is_available)
    VALUES ($1,$2,'approved',true),($3,$4,'approved',true)`, [profileA, userA, profileB, userB]);
  await admin.query(`INSERT INTO public.categories(id,name,slug,is_active)
    VALUES ($1,'HTTP service fixture',$2,true)`, [category, category]);
  await admin.query(`INSERT INTO public.services(id,category_id,name,slug,min_price,is_active)
    VALUES ($1,$2,'HTTP service fixture',$3,100,true)`, [service, category, slug]);

  process.env.DATABASE_URL = runtimeUrl;
  process.env.DATABASE_SSL = 'disable';
  process.env.DATABASE_RLS_CONTEXT_ENABLED = 'true';
  process.env.DATABASE_RLS_CONTEXT_SECRET = secret;
  process.env.NODE_ENV = 'test';
  const [{ createSession }, { pool }] = await Promise.all([
    import('../../src/app/api/_lib/session-manager.ts'),
    import('../../src/db/index.ts'),
  ]);
  appPool = pool;
  sessionA = await createSession({ userId: userA, ip: '127.0.0.1', userAgent: 'service-config-http-test' });
  sessionB = await createSession({ userId: userB, ip: '127.0.0.1', userAgent: 'service-config-http-test' });
  await appPool.end();
  appPool = undefined;

  const portProbe = createServer();
  await new Promise((resolve, reject) => {
    portProbe.once('error', reject);
    portProbe.listen(0, '127.0.0.1', resolve);
  });
  port = portProbe.address().port;
  await new Promise((resolve) => portProbe.close(resolve));

  const env = {
    ...process.env,
    DATABASE_URL: runtimeUrl,
    DATABASE_SSL: 'disable',
    DATABASE_RLS_CONTEXT_ENABLED: 'true',
    DATABASE_RLS_CONTEXT_SECRET: secret,
    DATABASE_POOL_MAX: '5',
    NEXT_TELEMETRY_DISABLED: '1',
    NEXT_PUBLIC_SITE_URL: `http://127.0.0.1:${port}`,
    WEB_AUTHN_ORIGIN: `http://127.0.0.1:${port}`,
    NEXT_PUBLIC_API_URL: '/api',
    NEXT_PUBLIC_USE_MOCK_API: 'true',
    NODE_ENV: 'development',
  };
  server = spawn('./node_modules/.bin/next', ['dev', '--hostname', '127.0.0.1', '--port', String(port)], {
    cwd: process.cwd(), env, stdio: ['ignore', 'pipe', 'pipe'],
  });
  let logs = '';
  for (const stream of [server.stdout, server.stderr]) {
    stream.setEncoding('utf8');
    stream.on('data', chunk => { logs = (logs + chunk).slice(-16000); });
  }
  const baseUrl = `http://127.0.0.1:${port}`;
  const request = (path, token, init = {}) => fetch(`${baseUrl}${path}`, {
    ...init,
    headers: {
      cookie: `karixo_session=${token}`,
      origin: baseUrl,
      'content-type': 'application/json',
      ...init.headers,
    },
  });
  const endpoint = '/api/specialists/me/service-booking-configs';

  let ready = false;
  for (let attempt = 0; attempt < 120; attempt++) {
    if (server.exitCode !== null) throw new Error(`Next dev server exited early:\n${logs}`);
    try {
      const response = await request(endpoint, sessionA.token);
      if (response.status !== 500 && response.status !== 502) { ready = true; break; }
    } catch { /* Next is still compiling/starting. */ }
    await delay(500);
  }
  assert.ok(ready, `Next HTTP server did not become ready:\n${logs}`);

  const body = (active, priceOverride) => ({
    serviceId: service,
    deliveryModes: ['online'],
    requiresScheduling: true,
    isActive: active,
    priceOverride,
  });
  let response = await request(endpoint, sessionA.token, { method: 'POST', body: JSON.stringify(body(true, 1200)) });
  let payload = await response.json();
  assert.equal(response.status, 200, `owner HTTP insert failed (${response.status}): ${JSON.stringify(payload)}\n${logs}`);
  assert.equal(payload.success, true);
  assert.equal(payload.data.serviceId, service);
  const firstConfigId = payload.data.id;

  const firstState = await admin.query(`SELECT c.id,c.specialist_id,c.price_override,c.is_active,s.is_active AS claim_active,
      q.status AS qualification_status
    FROM public.service_booking_configs c
    JOIN public.specialist_services s ON s.specialist_id=c.specialist_id AND s.service_id=c.service_id
    JOIN public.specialist_service_qualifications q ON q.specialist_id=c.specialist_id AND q.service_id=c.service_id
    WHERE c.specialist_id=$1 AND c.service_id=$2`, [profileA, service]);
  assert.equal(firstState.rowCount, 1, 'HTTP POST creates exactly one owner configuration');
  assert.equal(firstState.rows[0].price_override, '1200.00');
  assert.equal(firstState.rows[0].claim_active, true);
  assert.equal(firstState.rows[0].qualification_status, 'review_required');

  response = await request(endpoint, sessionA.token);
  payload = await response.json();
  assert.equal(response.status, 200, `owner HTTP retrieval failed: ${JSON.stringify(payload)}\n${logs}`);
  assert.ok(payload.data.configs.some(config => config.id === firstConfigId && config.priceOverride === 1200));
  assert.ok(payload.data.offered.some(item => item.serviceId === service));

  // PUT is the same update contract as POST and must edit in place, not create a
  // duplicate. Turning the service off must also retire the claim used by other
  // eligibility and marketplace reads (the previously missed synchronization).
  response = await request(endpoint, sessionA.token, { method: 'PUT', body: JSON.stringify(body(false, 2400)) });
  payload = await response.json();
  assert.equal(response.status, 200, `owner HTTP update failed: ${JSON.stringify(payload)}\n${logs}`);
  assert.equal(payload.data.id, firstConfigId, 'update preserves config identity');
  const updatedState = await admin.query(`SELECT c.price_override,c.is_active,s.is_active AS claim_active
    FROM public.service_booking_configs c JOIN public.specialist_services s
      ON s.specialist_id=c.specialist_id AND s.service_id=c.service_id
    WHERE c.specialist_id=$1 AND c.service_id=$2`, [profileA, service]);
  assert.equal(updatedState.rowCount, 1);
  assert.equal(updatedState.rows[0].price_override, '2400.00');
  assert.equal(updatedState.rows[0].is_active, false);
  assert.equal(updatedState.rows[0].claim_active, false, 'disabled config deactivates the service claim');

  response = await request(endpoint, sessionA.token, { method: 'POST', body: JSON.stringify(body(true, 2600)) });
  payload = await response.json();
  assert.equal(response.status, 200, `owner HTTP reactivation failed: ${JSON.stringify(payload)}\n${logs}`);
  const reactivated = await admin.query(`SELECT c.is_active,s.is_active AS claim_active
    FROM public.service_booking_configs c JOIN public.specialist_services s
      ON s.specialist_id=c.specialist_id AND s.service_id=c.service_id
    WHERE c.specialist_id=$1 AND c.service_id=$2`, [profileA, service]);
  assert.equal(reactivated.rows[0].is_active, true);
  assert.equal(reactivated.rows[0].claim_active, true, 'reactivating the service restores its claim');

  // A second real authenticated caller cannot read or mutate the first owner's
  // row. A forged specialistId is ignored; any accepted write belongs to the
  // session-bound second specialist.
  response = await request(endpoint, sessionB.token);
  payload = await response.json();
  assert.equal(response.status, 200, `second specialist retrieval failed: ${JSON.stringify(payload)}\n${logs}`);
  assert.ok(!payload.data.configs.some(config => config.id === firstConfigId));
  response = await request(endpoint, sessionB.token, {
    method: 'POST', body: JSON.stringify({ ...body(true, 1800), specialistId: profileA }),
  });
  payload = await response.json();
  assert.equal(response.status, 200, `second specialist HTTP insert failed: ${JSON.stringify(payload)}\n${logs}`);
  assert.notEqual(payload.data.id, firstConfigId);
  assert.equal((await admin.query(`SELECT specialist_id FROM public.service_booking_configs WHERE id=$1`, [firstConfigId])).rows[0].specialist_id, profileA);
  assert.equal((await admin.query(`SELECT count(*)::int AS count FROM public.service_booking_configs WHERE specialist_id=$1 AND service_id=$2`, [profileB, service])).rows[0].count, 1);

  console.log('HTTP/RLS service configuration: owner POST/GET/PUT/reactivation, qualification, deactivation, and cross-owner isolation passed using karixo_runtime.');
} finally {
  if (server && server.exitCode === null) {
    server.kill('SIGTERM');
    await Promise.race([
      new Promise(resolve => server.once('exit', resolve)),
      delay(10000).then(() => { if (server.exitCode === null) server.kill('SIGKILL'); }),
    ]);
  }
  if (appPool) await appPool.end().catch(() => {});
  await admin.query('DELETE FROM public.users WHERE id=ANY($1::text[])', [[userA, userB]]).catch(() => {});
  await admin.query('DELETE FROM public.categories WHERE id=$1', [category]).catch(() => {});
  await admin.end();
}
