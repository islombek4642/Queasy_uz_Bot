import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { CONFIG } from '../tgcloud/lib/constants/config.js';
import {
  buildTezCheckSignedHeaders,
  createTezCheckBill,
  hmacSha256HexFallback,
  verifyTezCheckBill,
} from '../tgcloud/lib/services/tezcheck_service.js';

console.log('🧪 Testing tezcheck_service...');

// Invalid tier guard
const badTier = await createTezCheckBill({ userId: 123, tierDays: 99 });
assert.equal(badTier.success, false);
assert.equal(badTier.error, 'INVALID_TIER');

// Verify missing bill returns not_found
const missing = await verifyTezCheckBill('nonexistent_bill_xyz_999', async () => ({ ok: false, status: 404, json: async () => ({}) }));
assert.equal(missing.success, false);
assert.equal(missing.status, 'not_found');

assert.equal(CONFIG.TEZCHECK.BASE_URL, 'https://api.tezcheck.uz/api/merchant/v1');

// Verify HMAC-SHA256 signing matches TezCheck spec
const testBody = '{"amount_minor":800000}';
const signed = await buildTezCheckSignedHeaders({
  apiKey: 'aps_test_secret',
  cashDeskCode: 'cdk_test',
  method: 'POST',
  url: 'https://api.tezcheck.uz/api/merchant/v1/bills',
  bodyText: testBody,
});
assert.ok(Number(signed['X-TezCheck-Timestamp']) > 0);
assert.match(signed['X-TezCheck-Signature'], /^v1=[0-9a-f]{64}$/);
const expectedBodyHash = crypto.createHash('sha256').update(testBody).digest('hex');
const expectedSig = crypto
  .createHmac('sha256', 'aps_test_secret')
  .update(`${signed['X-TezCheck-Timestamp']}.POST./api/merchant/v1/bills.${expectedBodyHash}`)
  .digest('hex');
assert.equal(signed['X-TezCheck-Signature'], `v1=${expectedSig}`);
assert.equal(
  hmacSha256HexFallback('aps_test_secret', `${signed['X-TezCheck-Timestamp']}.POST./api/merchant/v1/bills.${expectedBodyHash}`),
  expectedSig
);

console.log('✅ test_tezcheck_service.mjs PASSED!');

