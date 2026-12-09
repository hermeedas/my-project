import assert from 'node:assert/strict';
import { test } from 'node:test';
import { FailClosedBankProvider, MockBankProvider } from '../../src/services/bank/bank-provider';

test('bank ownership outage is not a mismatch; mock only validates input format', async () => {
  const missing = await new FailClosedBankProvider().verifyAccount();
  assert.equal(missing.verified, false);
  assert.equal(missing.unavailable, true);
  const invalid = await new MockBankProvider().verifyAccount({ cardNumber: '0000', iban: 'bad', bankName: 'fixture', holderName: 'fixture' });
  assert.equal(invalid.verified, false);
  assert.equal(invalid.unavailable, undefined);
});
