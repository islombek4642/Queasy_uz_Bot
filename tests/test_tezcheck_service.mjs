import assert from 'node:assert/strict';
import { CONFIG } from '../tgcloud/lib/constants/config.js';
import {
  createTezCheckBill,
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

console.log('✅ test_tezcheck_service.mjs PASSED!');

