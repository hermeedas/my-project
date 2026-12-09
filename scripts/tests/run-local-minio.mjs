// Usage: node --import tsx scripts/tests/run-local-minio.mjs /absolute/path/to/verified/minio
// Runs a fresh local-only MinIO and never uses deployment environment credentials.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { access, mkdir, mkdtemp, rm } from 'node:fs/promises';
import { constants } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { AwsClient } from 'aws4fetch';
import { MinioChatProvider } from '../../src/services/storage/minio-chat.ts';

const loopback = '127.0.0.1';
if (process.argv.length === 3 && isAbsolute(process.argv[2])) {
  const binary = process.argv[2];
  await access(binary, constants.X_OK);
  process.umask(0o077);
  const dir = await mkdtemp(join(tmpdir(), 'karixo-minio.'));
  try {
    await mkdir(join(dir, 'certs'));
    await mkdir(join(dir, 'data'));
    const cert = join(dir, 'certs/public.crt');
    execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=localhost',
      '-addext', 'subjectAltName=IP:127.0.0.1', '-keyout', join(dir, 'certs/private.key'), '-out', cert], { stdio: 'pipe' });
    // Async parent forwards signals and only removes files after the child exits.
    const child = spawn(process.execPath, ['--import', 'tsx', fileURLToPath(import.meta.url), '--isolated', binary, dir], {
      stdio: 'inherit', env: { PATH: process.env.PATH, HOME: dir, NODE_EXTRA_CA_CERTS: cert },
    });
    const stop = () => child.kill('SIGTERM');
    process.on('SIGTERM', stop);
    process.on('SIGINT', stop);
    try {
      await new Promise((resolve, reject) => {
        child.once('error', reject);
        child.once('exit', (code) => code === 0 ? resolve() : reject(new Error('local MinIO acceptance failed')));
      });
    } finally {
      process.off('SIGTERM', stop);
      process.off('SIGINT', stop);
    }
  } finally { await rm(dir, { recursive: true, force: true }); }
} else if (process.argv.length === 5 && process.argv[2] === '--isolated' && process.env.HOME === process.argv[4] &&
  process.env.NODE_EXTRA_CA_CERTS === join(process.argv[4], 'certs/public.crt') &&
  process.argv[4].startsWith(join(tmpdir(), 'karixo-minio.'))) {
  const [, , , binary, dir] = process.argv;
  async function localPort() {
    const server = createServer();
    await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, loopback, resolve); });
    const { port } = server.address();
    await new Promise((resolve, reject) => server.close(err => err ? reject(err) : resolve()));
    return port;
  }
  const port = await localPort();
  let consolePort = await localPort();
  while (consolePort === port) consolePort = await localPort();
  const origin = `https://${loopback}:${port}`;
  const accessKey = randomBytes(12).toString('hex');
  const secret = randomBytes(32).toString('hex');
  let instance;
  let interrupted = false;
  const interrupt = () => { interrupted = true; instance?.kill('SIGTERM'); };
  process.on('SIGTERM', interrupt);
  process.on('SIGINT', interrupt);
  async function start() {
    const child = spawn(binary, ['server', '--quiet', '--address', `${loopback}:${port}`, '--console-address', `${loopback}:${consolePort}`,
      '--certs-dir', join(dir, 'certs'), join(dir, 'data')], { stdio: 'ignore', env: {
      PATH: process.env.PATH, HOME: dir, MINIO_ROOT_USER: accessKey, MINIO_ROOT_PASSWORD: secret, MINIO_BROWSER: 'off', MINIO_UPDATE: 'off',
    } });
    instance = child;
    child.once('error', () => {});
    for (let i = 0; i < 80 && !interrupted && child.pid && child.exitCode === null && child.signalCode === null; i++) {
      const response = await fetch(`${origin}/minio/health/ready`, { signal: AbortSignal.timeout(500), redirect: 'error' }).catch(() => null);
      if (response?.ok) return;
      await pause(200);
    }
    throw new Error('local MinIO never became ready');
  }
  async function stop() {
    const child = instance;
    instance = null;
    if (!child?.pid || child.exitCode !== null || child.signalCode !== null) return;
    const exited = new Promise(resolve => child.once('exit', resolve));
    const force = setTimeout(() => child.kill('SIGKILL'), 4_000);
    child.kill('SIGTERM');
    try { await exited; } finally { clearTimeout(force); }
  }
  try {
    await start();
    const bucket = 'karixo-wire-fixture';
    const aws = new AwsClient({ accessKeyId: accessKey, secretAccessKey: secret, service: 's3', region: 'us-east-1', retries: 0 });
    assert.equal((await aws.fetch(`${origin}/${bucket}`, { method: 'PUT', redirect: 'error', signal: AbortSignal.timeout(5_000) })).ok, true);
    const provider = new MinioChatProvider({ CHAT_MINIO_ENDPOINT: origin, CHAT_MINIO_BUCKET: bucket,
      CHAT_MINIO_ACCESS_KEY: accessKey, CHAT_MINIO_SECRET_KEY: secret });
    const key = `chat/minio/v1/${randomBytes(16).toString('hex')}.pdf`;
    const data = Buffer.from('%PDF fixture that is safe to store locally');
    const upload = { key, bucket: 'documents', data, contentType: 'application/pdf', public: false };
    assert.equal((await provider.upload(upload)).success, true);
    assert.equal((await provider.upload({ ...upload, data: Buffer.from('must not overwrite') })).success, false);
    const localFetch = (url) => {
      assert.ok(url && new URL(url).origin === origin);
      return fetch(url, { redirect: 'error', signal: AbortSignal.timeout(5_000) });
    };
    assert.equal((await localFetch(`${origin}/${bucket}/${key}`)).status, 403);
    const download = await localFetch(await provider.getSignedUrl(key, 60, 'documents'));
    assert.equal(download.status, 200);
    assert.match(download.headers.get('content-disposition') ?? '', /^attachment;/i);
    assert.deepEqual(Buffer.from(await download.arrayBuffer()), data);
    const shortUrl = await provider.getSignedUrl(key, 1, 'documents');
    await pause(2_200);
    assert.equal((await localFetch(shortUrl)).status, 403);
    await stop();
    await start();
    const restored = await localFetch(await provider.getSignedUrl(key, 60, 'documents'));
    assert.equal(restored.status, 200);
    assert.deepEqual(Buffer.from(await restored.arrayBuffer()), data);
    assert.equal((await localFetch(`${origin}/${bucket}/${key}`)).status, 403);
    console.log('Local MinIO: validated TLS, anonymous denial, no-overwrite, exact bytes, signature expiry and restart persistence.');
  } finally { await stop(); }
} else {
  console.error('Usage: node --import tsx scripts/tests/run-local-minio.mjs /absolute/path/to/verified/minio');
  process.exitCode = 2;
}
