import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkShahkar } from '../../src/services/kiv/finnotech';

const scope = 'facility:shahkar:get';
const subject = { mobile: '09000000000', nationalCode: '0000000000' };
const config = { environment: 'sandbox', clientId: 'fixture', secret: 'fixtureOnly', operatorNid: '9999999999' };
const token = () => Response.json({ status: 'DONE', result: { value: 'token.fixture', scopes: [scope] } });

for (const isValid of [true, false]) test(`Finnotech fixture: ${isValid ? 'match' : 'mismatch'} is evidence only`, async () => {
  let calls = 0;
  const response = await checkShahkar(subject, config, async (raw, init) => {
    const url = new URL(raw as URL);
    assert.equal(url.origin, 'https://sandboxapi.finnotech.ir');
    assert.equal(init?.redirect, 'error');
    assert.equal(init?.cache, 'no-store');
    assert.ok(init?.signal);
    if (++calls === 1) {
      assert.equal(url.pathname, '/dev/v2/oauth2/token');
      assert.deepEqual(JSON.parse(String(init?.body)), { grant_type: 'client_credentials', nid: config.operatorNid, scopes: scope });
      assert.equal(new Headers(init?.headers).get('authorization'), `Basic ${Buffer.from('fixture:fixtureOnly').toString('base64')}`);
      return token();
    }
    assert.equal(url.pathname, '/facility/v2/clients/fixture/shahkar/verify');
    assert.equal(url.searchParams.get('mobile'), subject.mobile);
    assert.equal(url.searchParams.get('nationalCode'), subject.nationalCode);
    assert.equal(new Headers(init?.headers).get('authorization'), 'Bearer token.fixture');
    return Response.json({ status: 'DONE', trackId: url.searchParams.get('trackId'), result: { isValid, ...subject } });
  });
  assert.equal(calls, 2);
  assert.equal(response.kind, isValid ? 'match' : 'mismatch');
  assert.equal(JSON.stringify(response).includes(subject.nationalCode), false);
});

test('Finnotech fixture rejects failed, misleading, oversized and uncorrelated responses; never retries or leaks upstream data', async () => {
  const cases = [
    [() => new Response('secret', { status: 401 }), 'provider_auth'],
    [() => new Response('secret', { status: 429 }), 'rate_limited'],
    [() => new Response('secret', { status: 502 }), 'unavailable'],
    [() => { throw new Error('secret'); }, 'unavailable'],
    [() => new Response('x'.repeat(33_000)), 'invalid_response'],
    [(trackId: string | null) => Response.json({ trackId, status: 'FAILED', result: { isValid: true } }), 'invalid_response'],
    [(trackId: string | null) => Response.json({ trackId, status: 'DONE', result: { isValid: 'false' } }), 'invalid_response'],
    [() => Response.json({ trackId: 'wrong', status: 'DONE', result: { isValid: true } }), 'invalid_response'],
  ] as const;
  for (const [make, kind] of cases) {
    let calls = 0;
    assert.deepEqual(await checkShahkar(subject, config, async (url) => ++calls === 1 ? token() : make(new URL(url as URL).searchParams.get('trackId'))), { kind });
    assert.equal(calls, 2);
  }
  const noCall = () => { assert.fail('Unexpected network call'); };
  assert.deepEqual(await checkShahkar(subject, { ...config, environment: 'http://any.invalid' }, noCall), { kind: 'not_configured' });
  assert.deepEqual(await checkShahkar({ ...subject, mobile: '123' }, config, noCall), { kind: 'invalid_input' });
});
