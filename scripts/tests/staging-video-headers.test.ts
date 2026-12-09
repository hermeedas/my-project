import assert from 'node:assert/strict';
import test from 'node:test';
import { NextRequest } from 'next/server';
import { SESSION_COOKIE } from '../../src/app/api/_lib/session-cookie';
import proxy from '../../src/proxy';

const flag = { KARIXO_MANAGED_RUNTIME: 'true', KARIXO_DEPLOYMENT_ENV: 'staging', KARIXO_IDENTITY_PILOT: 'isolated-staging', IDENTITY_STAGING_VIDEO_CAPTURE: 'true' };
const path = (url: string, hasCookie = true) => new NextRequest(`https://fixture.invalid${url}`, { headers: hasCookie ? { cookie: `${SESSION_COOKIE}=fixture` } : {} });

test('Only explicitly enabled staging identity capture path relaxes device permission', () => {
  const before = Object.fromEntries(Object.keys(flag).map(key => [key, process.env[key]]));
  try {
    Object.assign(process.env, flag);
    assert.match(proxy(path('/identity-verification')).headers.get('permissions-policy') ?? '', /camera=\(self\), microphone=\(self\)/);
    assert.equal(proxy(path('/identity-verification', false)).headers.get('permissions-policy'), null);
    assert.equal(proxy(path('/identity-verification/review')).headers.get('permissions-policy'), null);
    assert.equal(proxy(path('/api/identity/assurance')).headers.get('permissions-policy'), null);
    process.env.KARIXO_DEPLOYMENT_ENV = 'production';
    assert.equal(proxy(path('/identity-verification')).headers.get('permissions-policy'), null);
    process.env.KARIXO_DEPLOYMENT_ENV = 'staging';
    delete process.env.IDENTITY_STAGING_VIDEO_CAPTURE;
    assert.equal(proxy(path('/identity-verification')).headers.get('permissions-policy'), null);
  } finally {
    for (const [key,value] of Object.entries(before)) if (value === undefined) delete process.env[key]; else process.env[key] = value;
  }
});
