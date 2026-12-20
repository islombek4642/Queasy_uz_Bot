import assert from 'node:assert/strict';
import { CONFIG } from '../tgcloud/lib/constants/config.js';
import {
  getTashkentDateKey,
  getSubscriptionTiers,
} from '../tgcloud/lib/services/subscription_service.js';

console.log('🧪 Testing subscription_service constants & helpers...');

assert.equal(CONFIG.SUBSCRIPTION.FREE_INITIAL, 3);
assert.equal(CONFIG.SUBSCRIPTION.FREE_DAILY, 1);
assert.equal(CONFIG.AI.MAX_QUESTIONS_PER_BATCH, 500);
assert.equal(CONFIG.TEZCHECK.CASH_DESK_CODE, 'cdk_Ec34govJtGsZ1dCwjDoIxlqeJYvu');

assert.equal(CONFIG.SUBSCRIPTION.TIERS[1].priceUzs, 8000);
assert.equal(CONFIG.SUBSCRIPTION.TIERS[1].aiQuota, 1);
assert.equal(CONFIG.SUBSCRIPTION.TIERS[3].priceUzs, 18000);
assert.equal(CONFIG.SUBSCRIPTION.TIERS[3].aiQuota, 2);
assert.equal(CONFIG.SUBSCRIPTION.TIERS[7].priceUzs, 39000);
assert.equal(CONFIG.SUBSCRIPTION.TIERS[7].aiQuota, 5);

const dk = getTashkentDateKey(Date.UTC(2026, 11, 20, 20, 0, 0)); // 20:00 UTC = 01:00 UTC+5 next day
assert.equal(dk, '2026-12-21');

const tiers = await getSubscriptionTiers();
assert.equal(tiers[7].priceUzs, 39000);

console.log('✅ test_subscription_service.mjs PASSED!');

