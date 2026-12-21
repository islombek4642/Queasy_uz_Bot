// tests/test_latency_benchmark.mjs
// Measures Turso Cloud RTT and hot service-layer latencies (cold vs warm)

import { turso } from '../tgcloud/lib/turso_client.js';
import { getUser, getUserState } from '../tgcloud/lib/services/user_service.js';
import { getSubscriptionStatus, getRolloutMode } from '../tgcloud/lib/services/subscription_service.js';
import { getRequiredChannels, invalidateChannelsCache } from '../tgcloud/lib/services/channel_service.js';

async function measure(label, fn) {
  const t0 = performance.now();
  try {
    await fn();
    const dt = performance.now() - t0;
    console.log(`  ⏱️  ${label}: ${dt.toFixed(1)} ms`);
    return dt;
  } catch (err) {
    const dt = performance.now() - t0;
    console.log(`  ❌ ${label}: ERROR (${dt.toFixed(1)} ms) -> ${err.message}`);
    return dt;
  }
}

async function main() {
  console.log('🚀 Running Queasy Latency Benchmark...');
  const sampleUid = 373511163;

  await measure('Turso SELECT 1 (cold TCP+TLS)', () => turso.get('SELECT 1 as ok'));
  await measure('Turso SELECT 1 (warm keep-alive)', () => turso.get('SELECT 1 as ok'));

  await measure('getRolloutMode (cold)', () => getRolloutMode());
  await measure('getRolloutMode (warm TTL cache)', () => getRolloutMode());

  await measure('getSubscriptionStatus (cold)', () => getSubscriptionStatus(sampleUid));
  await measure('getSubscriptionStatus (warm batch + cached rollout)', () => getSubscriptionStatus(sampleUid));

  invalidateChannelsCache();
  await measure('getRequiredChannels (cold)', () => getRequiredChannels());
  await measure('getRequiredChannels (warm cache)', () => getRequiredChannels());

  await measure('getUser (cold)', () => getUser(sampleUid));
  await measure('getUser (warm cache)', () => getUser(sampleUid));

  await measure('getUserState (cold)', () => getUserState(sampleUid));
  await measure('getUserState (warm cache)', () => getUserState(sampleUid));

  await measure('Parallel warm [getUser, getSubscriptionStatus, getUserState]', () =>
    Promise.all([getUser(sampleUid), getSubscriptionStatus(sampleUid), getUserState(sampleUid)])
  );

  console.log('✅ Latency benchmark finished.');
}

main().catch((err) => {
  console.error('❌ Latency benchmark failed:', err);
  process.exit(1);
});

