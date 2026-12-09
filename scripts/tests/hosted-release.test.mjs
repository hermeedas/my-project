import assert from 'node:assert/strict';
import test from 'node:test';
import { isolatedBuildEnv, hostedSettings } from '../hosted-build.mjs';
import { localPgConfig } from '../managed-postgres.mjs';
import { getRealtimeEndpoint } from '../../src/core/realtime/endpoint.ts';
import { createContentSecurityPolicy } from '../../src/core/security/content-security-policy.ts';

const configured = {
  CONTEXT: 'production', DATABASE_URL: 'postgresql://runtime:fixture@staging.invalid/karixo', DATABASE_SSL: 'verify-full',
  KARIXO_MANAGED_TARGET_ID: '8c3497ce-270e-4715-af23-91236095027b', KARIXO_MANAGED_TARGET_ENDPOINT: 'staging.invalid:5432', SEO_CANONICAL_ORIGIN: 'https://example.ir',
  AUTH_PASSWORD_PEPPER: 'fixture-only-password-pepper', OTP_HMAC_SECRET: 'fixture-only-otp-secret-is-long-enough',
  NEXT_PUBLIC_SITE_URL: 'https://stage.invalid', WEB_AUTHN_ORIGIN: 'https://stage.invalid', WEB_AUTHN_RP_ID: 'stage.invalid',
};

test('production gate rejects identity, TLS and mock configuration before a database connection', () => {
  assert.throws(() => hostedSettings({}), /CONTEXT/);
  assert.throws(() => hostedSettings({ ...configured, KARIXO_MANAGED_TARGET_ID: '' }), /TLS_AND_TARGET/);
  assert.throws(() => hostedSettings({ ...configured, KARIXO_MANAGED_TARGET_ENDPOINT: 'elsewhere.invalid:5432' }), /ENDPOINT_MISMATCH/);
  assert.throws(() => hostedSettings({ ...configured, DATABASE_SSL: 'require' }), /TLS_AND_TARGET/);
  assert.throws(() => hostedSettings({ ...configured, NODE_TLS_REJECT_UNAUTHORIZED: '0' }), /TLS_AND_TARGET/);
  assert.throws(() => hostedSettings({ ...configured, DATABASE_URL: `${configured.DATABASE_URL}?sslmode=require` }), /DATABASE_CONFIG/);
  assert.throws(() => hostedSettings({ ...configured, ALLOW_TEST_AUTH: 'true' }), /TEST_AUTH_OR_MOCK/);
  assert.throws(() => hostedSettings({ ...configured, NEXT_PUBLIC_REALTIME_ENABLED: 'true' }), /REALTIME_CONFIG/);
  const settings = hostedSettings(configured);
  assert.equal(settings.context, 'production');
  assert.equal(settings.config.ssl.rejectUnauthorized, true);
  assert.deepEqual(settings.proof.values, [configured.KARIXO_MANAGED_TARGET_ID, 'karixo', 'runtime']);
});

test('preview build never inherits runtime/database/provider inputs or emits a realtime or test-enabled bundle', () => {
  const env = { ...configured, CONTEXT: 'deploy-preview', NEXT_PUBLIC_REALTIME_ENABLED: 'true', NEXT_PUBLIC_USE_MOCK_API: 'true',
    NEXT_PUBLIC_SUPABASE_URL: 'https://rt.invalid', NEXT_PUBLIC_SUPABASE_ANON_KEY: 'anon', KARI_SVC_KEY: 'do-not-pass', PGHOST: 'other.invalid',
    E2E_ALLOW_TEST_AUTH: 'true', MELIPAYAMAK_PASSWORD: 'fixture-password', CHAT_MINIO_SECRET_KEY: 'fixture-secret' };
  assert.deepEqual(hostedSettings(env), { context: 'preview' });
  const child = isolatedBuildEnv(env, '/tmp/empty-build/socket', 'preview');
  for (const key of ['KARI_SVC_KEY', 'PGHOST', 'E2E_ALLOW_TEST_AUTH', 'MELIPAYAMAK_PASSWORD', 'CHAT_MINIO_SECRET_KEY',
    'AUTH_PASSWORD_PEPPER', 'NEXT_PUBLIC_SUPABASE_URL', 'NEXT_PUBLIC_SUPABASE_ANON_KEY', 'KARIXO_MANAGED_TARGET_ID']) assert.ok(!(key in child), key);
  assert.equal(new URL(child.DATABASE_URL).searchParams.get('host'), '/tmp/empty-build/socket');
  assert.equal(new URL(child.DATABASE_URL).password, '');
  assert.equal(child.SEO_CANONICAL_ORIGIN, 'https://example.ir');
  assert.equal(child.NEXT_PUBLIC_REALTIME_ENABLED, 'false');
  assert.equal(child.NEXT_PUBLIC_USE_MOCK_API, 'false');
});

test('hosted preview builds retain no platform credentials whatsoever', () => {
  const env = { ...configured, CONTEXT: 'deploy-preview',
    NEXT_PRIVATE_STANDALONE: 'true', NEXT_DEPLOYMENT_ID: 'public-fixture-deploy-id',
    NEXT_PRIVATE_UNRELATED: 'must-not-pass', DEPLOY_ID: 'deploy-fixture',
    DEPLOY_URL: 'https://fixture.invalid', DEPLOY_PRIME_URL: 'https://fixture.invalid',
    COMMIT_REF: 'fixture', BRANCH: 'fixture', BUILD_ID: 'fixture',
    PLATFORM_AUTH_TOKEN: 'must-not-pass', MELIPAYAMAK_PASSWORD: 'must-not-pass' };
  const child = isolatedBuildEnv(env, '/tmp/empty-build/socket', 'preview');
  for (const key of ['NEXT_PRIVATE_STANDALONE', 'NEXT_DEPLOYMENT_ID', 'NEXT_PRIVATE_UNRELATED',
    'PLATFORM_AUTH_TOKEN', 'MELIPAYAMAK_PASSWORD', 'AUTH_PASSWORD_PEPPER']) {
    assert.ok(!(key in child), key);
  }
  assert.equal(child.NEXT_PUBLIC_USE_MOCK_API, 'false');
  assert.equal(child.NEXT_PUBLIC_REALTIME_ENABLED, 'false');
});

test('default migration accepts loopback or Unix socket and refuses parameters that reroute it', () => {
  assert.equal(localPgConfig('postgresql://role@localhost/db').host, '127.0.0.1');
  assert.equal(localPgConfig('postgresql://role@localhost/db?host=%2Ftmp%2Fisolated').host, '/tmp/isolated');
  for (const url of ['postgresql://localhost@outside.invalid/db', 'postgresql://role@localhost/db?host=outside.invalid',
    'postgresql://role@localhost/db?host=/tmp/a&host=/tmp/b', 'postgresql://role@localhost/db?options=-csearch_path%3Devil',
    'postgresql://role@localhost/db?sslmode=require', 'postgresql://role@localhost/db?host=/tmp/../elsewhere']) {
    assert.throws(() => localPgConfig(url), /INVALID_LOCAL_DATABASE/);
  }
});

test('browser CSP uses a request nonce and exact realtime source only when enabled', () => {
  assert.deepEqual(getRealtimeEndpoint('https://rt.example.net:8443/'), { origin: 'wss://rt.example.net:8443', endpoint: 'wss://rt.example.net:8443/realtime/v1' });
  for (const url of ['http://rt.example.net', 'https://*.example.net', 'https://rt.example.net;anything',
    'https://user@rt.example.net', 'https://rt.example.net/?', 'https://rt.example.net/subpath']) assert.equal(getRealtimeEndpoint(url), null, url);
  const enabled = createContentSecurityPolicy('bm9uY2U=', {
    production: true,
    env: { NEXT_PUBLIC_REALTIME_ENABLED: 'true', NEXT_PUBLIC_SUPABASE_URL: 'https://rt.example.net' },
  });
  assert.match(enabled, /connect-src [^;]+ wss:\/\/rt\.example\.net;/);
  assert.match(enabled, /'nonce-bm9uY2U='/);
  assert.doesNotMatch(enabled.match(/script-src[^;]+/)?.[0] ?? '', /'unsafe-inline'/);
  const disabled = createContentSecurityPolicy('bm9uY2U=', {
    production: true,
    env: { NEXT_PUBLIC_REALTIME_ENABLED: 'false', NEXT_PUBLIC_SUPABASE_URL: 'https://rt.example.net' },
  });
  assert.doesNotMatch(disabled, /wss:/);
  const invalid = createContentSecurityPolicy('bm9uY2U=', {
    production: true,
    env: { NEXT_PUBLIC_REALTIME_ENABLED: 'true', NEXT_PUBLIC_SUPABASE_URL: 'https://*.example.net' },
  });
  assert.doesNotMatch(invalid, /wss:/);
});

test('SEO noindex is unconditional in hosted previews and uses an exact canonical host elsewhere', async () => {
  const { default: wrapper } = await import('../../next.config.ts?fixture=seo');
  const config = typeof wrapper === 'function' ? await wrapper('phase-production-build', { defaultConfig: {} }) : wrapper;
  const keys = ['CONTEXT', 'SEO_CANONICAL_ORIGIN'];
  const prior = keys.map((key) => process.env[key]);
  try {
    process.env.SEO_CANONICAL_ORIGIN = 'https://example.ir';
    const rule = async () => (await config.headers()).find((item) => item.headers.some((header) => header.key === 'X-Robots-Tag' && header.value === 'noindex, nofollow'));
    process.env.CONTEXT = 'production';
    assert.deepEqual((await rule()).missing, [{ type: 'host', value: 'example\\.ir' }]);
    for (const preview of ['deploy-preview', 'branch-deploy']) {
      process.env.CONTEXT = preview;
      assert.equal((await rule()).missing, undefined);
    }
  } finally {
    for (const [i, key] of keys.entries()) {
      if (prior[i] === undefined) delete process.env[key]; else process.env[key] = prior[i];
    }
  }
});

test('the build worker pool is capped small so large builders cannot OOM the deploy build', async () => {
  const { default: wrapper } = await import('../../next.config.ts?fixture=cpus-cap');
  const config = typeof wrapper === 'function' ? await wrapper('phase-production-build', { defaultConfig: {} }) : wrapper;
  const cpus = config.experimental?.cpus;
  // Next.js 16.4.5 defaults experimental.cpus to os.cpus().length - 1 and
  // eagerly forks that many child processes for "Collecting page data" /
  // "Generating static pages". On the 80-vCPU Runflare builder that is 79
  // forked Node processes; the memory spike OOM-killed deploy v1 mid-phase
  // (exit 137, log ends at "Collecting page data using 79 workers"). The cap
  // must stay a small fixed integer on every builder size: it bounds peak RSS
  // while 210 prerendered pages still generate in seconds. Removal (undefined)
  // or a large value reintroduces the fork storm.
  assert.ok(Number.isInteger(cpus), `experimental.cpus must be set to a fixed integer, got ${cpus}`);
  assert.ok(cpus >= 1 && cpus <= 4, `experimental.cpus must stay within the bounded band 1-4, got ${cpus}`);
});

test('browser-safe redirects never load server crypto or accept parser-normalized external paths', async () => {
  const { sanitizeRedirectUrl } = await import('../../src/core/security/redirect-url.ts');
  assert.equal(sanitizeRedirectUrl('/chat?conversation=example'), '/chat?conversation=example');
  for (const value of ['//outside.invalid', '/\\outside.invalid', '/\t/outside.invalid', '/\t\\outside.invalid', '/\r/outside.invalid', 'https://outside.invalid']) {
    assert.equal(sanitizeRedirectUrl(value), null, JSON.stringify(value));
  }
  const { readFileSync } = await import('node:fs');
  for (const file of ['app/login/page.tsx', 'app/register/page.tsx', 'components/auth/StaffLoginScreen.tsx']) {
    const source = readFileSync(new URL(`../../src/${file}`, import.meta.url), 'utf8');
    assert.match(source, /import \{ sanitizeRedirectUrl \} from "@\/core\/security\/redirect-url";/);
    assert.doesNotMatch(source, /securityHelpers/);
  }
});
