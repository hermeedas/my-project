import assert from 'node:assert/strict';
import test from 'node:test';
import { createServer } from 'node:net';
import { runtimePgConfig, databasePoolMax } from '../managed-postgres.mjs';
import { ArvanS3Provider } from '../../src/services/storage/arvan-s3';
import { minimalSentryEvent } from '../../src/core/observability/scrub';
import { scanUpload } from '../../src/services/storage/upload-scan';
import { readFileSync, readdirSync } from 'node:fs';

const key = `chat/arvan/v1/${'f'.repeat(32)}.pdf`;
const s3 = { ARVAN_S3_ENDPOINT: 'https://object.example.invalid', ARVAN_S3_REGION: 'default', ARVAN_S3_CHAT_BUCKET: 'private-chat-fixture', ARVAN_S3_CHAT_ACCESS_KEY: 'fixture-only', ARVAN_S3_CHAT_SECRET_KEY: 'not-a-secret' };

test('runtime DB never allows remote plaintext, insecure URI or pool overcommit', () => {
  const db = 'postgresql://operator:example@pg.example.invalid/app';
  assert.equal((runtimePgConfig(db, {}).ssl as { rejectUnauthorized: boolean }).rejectUnauthorized, true);
  assert.throws(() => runtimePgConfig(db, { DATABASE_SSL: 'false' }));
  assert.throws(() => runtimePgConfig(`${db}?sslmode=no-verify`, {}));
  assert.throws(() => runtimePgConfig(`${db}?sslmode=verify-full`, { NODE_TLS_REJECT_UNAUTHORIZED: '0' }));
  assert.equal(runtimePgConfig('postgresql://fixture@localhost/test?host=/tmp/private', { NODE_ENV: 'test' }).ssl, false);
  assert.throws(() => runtimePgConfig('postgresql://fixture@localhost/test?host=/tmp/private', { NODE_ENV: 'production' }));
  assert.equal(databasePoolMax('6'), 6); assert.throws(() => databasePoolMax('222'));
});

test('Arvan object scoping, private signed GET and no DELETE', async () => {
  const adapter = new ArvanS3Provider(s3);
  const url = new URL((await adapter.getSignedUrl(key, 60, 'documents'))!);
  assert.equal(url.origin, s3.ARVAN_S3_ENDPOINT);
  assert.equal(url.pathname, `/private-chat-fixture/${key}`);
  assert.equal(url.searchParams.get('X-Amz-Expires'), '60');
  assert.equal(await adapter.getSignedUrl(key, 61, 'documents'), null);
  assert.equal(await adapter.getSignedUrl(key, 60, 'attachments'), null);
  assert.equal(await adapter.getSignedUrl('../'+key, 60, 'documents'), null);
  assert.equal(await new ArvanS3Provider({ ...s3, ARVAN_S3_PORTFOLIO_BUCKET: s3.ARVAN_S3_CHAT_BUCKET }).getSignedUrl(key, 60, 'documents'), null);
  assert.equal(adapter.getPublicUrl(), null); assert.equal((await adapter.delete()).success, false);
  assert.equal((await adapter.upload({ key, bucket: 'documents', data: new Uint8Array(64), contentType: 'image/png' })).errorCode, 'invalid_file');
});

test('staging PUT signs checksum, size and non-overwrite under quarantine, not public key', async () => {
  const adapter = new ArvanS3Provider(s3);
  const ticket = await adapter.signStagedUpload(key, 'documents', 'application/pdf', 123, 'b'.repeat(64));
  assert(ticket);
  const url = new URL(ticket.url);
  assert.equal(url.pathname, `/private-chat-fixture/quarantine/v1/${key}`);
  assert.equal(url.searchParams.get('X-Amz-Expires'), '60');
  assert.equal(url.searchParams.get('X-Amz-SignedHeaders'), 'content-length;content-type;host;if-none-match;x-amz-content-sha256');
  assert.equal(ticket.headers['If-None-Match'], '*');
  assert.equal(await adapter.signStagedUpload(key, 'documents', 'application/pdf', 90_000_000, 'b'.repeat(64)), null);
  assert.equal(await adapter.getSignedUrl(`quarantine/v1/${key}`, 60, 'documents'), null);
});

test('Sentry allowlist strips arbitrary text, secrets and request metadata', () => {
  const secret = 'OTP-123456-chat-1234567890-IR000000000000000000000000';
  const event = { release: 'a'.repeat(40), environment: 'staging', exception: { values: [{ type: 'TypeError', value: secret, stacktrace: { frames: [{filename: `https://private.invalid/${secret}`, lineno: 4, vars: { token: secret }}] } }] }, request: { url: `https://karixo.invalid/files?signature=${secret}`, headers: { Authorization: secret } }, extra: { secret }, contexts: { trace: { trace_id: 'a'.repeat(32), span_id: 'b'.repeat(16) } } };
  const clean = JSON.stringify(minimalSentryEvent(event));
  assert(!clean.includes(secret)); assert(!clean.includes('Authorization')); assert(!clean.includes('https:'));
  assert.match(clean, /TypeError/); assert.match(clean, /trace_id/);
  assert.equal(minimalSentryEvent({ request: { url: 'https://x.invalid/api/specialists/me/identity-cases' } }), null);
});

test('scan protocol accepts only the clean exact response', async () => {
  let reply = Buffer.from('stream: OK\0');
  const expected = Buffer.concat([Buffer.from('zINSTREAM\0'), Buffer.from([0,0,0,9]), Buffer.from('synthetic'), Buffer.alloc(4)]);
  const server = createServer((socket) => {
    let input = Buffer.alloc(0);
    socket.on('data', chunk => {
      input = Buffer.concat([input,chunk]);
      if (input.length < expected.length) return;
      assert.deepEqual(input,expected);
      socket.write(reply.subarray(0,4));
      socket.end(reply.subarray(4));
    });
  });
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r));
  try {
    const address = server.address(); if (!address || typeof address === 'string') throw new Error();
    const env = { KARIXO_CLAMD_HOST: '127.0.0.1', KARIXO_CLAMD_PORT: String(address.port) };
    assert.equal(await scanUpload(Buffer.from('synthetic'), env), 'clean');
    reply = Buffer.from('stream: Example FOUND\0'); assert.equal(await scanUpload(Buffer.from('synthetic'), env), 'infected');
    reply = Buffer.from('stream: size limit exceeded ERROR\0'); assert.equal(await scanUpload(Buffer.from('synthetic'), env), 'unavailable');
    reply = Buffer.from('stream: OK\0'); reply[0] |= 0x80;
    assert.equal(await scanUpload(Buffer.from('synthetic'), env), 'unavailable', 'high-bit bytes must not be decoded as ASCII clean');
    reply = Buffer.from('stream: OK\0extra');
    assert.equal(await scanUpload(Buffer.from('synthetic'), env), 'unavailable');
    assert.equal(await scanUpload(Buffer.from('synthetic'), {}), 'unavailable');
  } finally { await new Promise<void>((r) => server.close(() => r())); }
});

test('active tags are unchanged before the additive queue; pending migration prefixes unique', () => {
  const { entries } = JSON.parse(readFileSync('drizzle/meta/_journal.json','utf8')) as { entries: {idx: number; when: number; tag: string}[] };
  const files = [...readdirSync('drizzle'), ...readdirSync('drizzle/pending')].filter((name) => /(^\d{4}_.+)(?<!\.down)\.sql$/.test(name));
  assert.equal(new Set(files.map(name=>name.slice(0,4))).size, files.length);
  // 0099-0101 tighten catalog/reconciliation/audit writes; 0102-0108 are the
  // user-privacy RLS and managed-target boundary; 0109 is additive hardening.
  assert.deepEqual(entries.slice(-12).map(x=>x.tag), ['0099_catalog_groups_and_attributes','0100_reconciliation_records_append_only','0101_audit_activity_runtime_append_only','0102_user_privacy_rls_boundary','0103_preauth_signed_account_functions','0104_session_revoke_all_signed_rpc','0105_activity_log_signed_rpc','0106_users_marketplace_counterpart_policy','0107_users_public_listing_visibility','0108_managed_target_enrollment','0109_signed_rpc_role_and_managed_target_hardening','0110_signed_rpc_one_use_nonce']);
  assert(entries.every((row,index)=>row.idx===index));
  assert.deepEqual(entries.filter((row,index)=>index>0 && row.when<=entries[index-1].when).map(row=>row.tag), ['0028_scheduled_runs']);
});

test('Managed S3 candidate uses a separate namespace, keys and buckets without moving legacy objects', async () => {
  const managedKey = key.replace('/arvan/', '/s3/');
  const env = { ...s3, KARIXO_S3_ENDPOINT: 'https://managed-fixture.example.invalid', KARIXO_S3_REGION: 'default',
    KARIXO_S3_CHAT_BUCKET: 'separate-chat-fixture', KARIXO_S3_CHAT_ACCESS_KEY: 'candidate-only', KARIXO_S3_CHAT_SECRET_KEY: 'fixture' };
  const managed = new ArvanS3Provider(env, 's3');
  const legacy = new ArvanS3Provider(env);
  assert.equal(await legacy.getSignedUrl(managedKey, 60, 'documents'), null);
  assert.equal(await managed.getSignedUrl(key, 60, 'documents'), null);
  assert.equal(await managed.signStagedUpload(key, 'documents', 'application/pdf', 123, 'a'.repeat(64)), null);
  const signed = new URL((await managed.getSignedUrl(managedKey, 60, 'documents'))!);
  assert.equal(signed.origin, env.KARIXO_S3_ENDPOINT);
  assert.equal(signed.pathname, `/separate-chat-fixture/${managedKey}`);
  assert.match(signed.searchParams.get('X-Amz-Credential')!, /^candidate-only\//);
  const old = new URL((await legacy.getSignedUrl(key, 60, 'documents'))!);
  assert.equal(old.origin, env.ARVAN_S3_ENDPOINT);
  assert.equal(await new ArvanS3Provider(s3, 's3').getSignedUrl(managedKey, 60, 'documents'), null);
});
