// tests/test_xp_system.mjs
import assert from 'node:assert';
import {
  computeSessionBonusXp,
  computeDailyStreak,
  toTashkentDayInfo,
  getLeaderboardXpStats,
  getUserXpSummary,
} from '../tgcloud/lib/services/xp_service.js';
import { calculateLevelProgress, calculateSessionXp } from '../src/utils/gamification.js';

console.log('🧪 Testing Unified XP, Streak, Accuracy Bonus & Weekly Activity...\n');

// 1. Accuracy Bonus Rules
assert.strictEqual(computeSessionBonusXp(2, 0), 0, 'Fewer than 3 questions should give 0 bonus');
assert.strictEqual(computeSessionBonusXp(0, 5), 0, '0 correct should give 0 bonus');
assert.strictEqual(computeSessionBonusXp(10, 0), 30, '100% accuracy (>=3 Qs) should give +30 XP');
assert.strictEqual(computeSessionBonusXp(8, 2), 15, '80% accuracy should give +15 XP');
assert.strictEqual(computeSessionBonusXp(7, 3), 0, '70% accuracy should give 0 bonus');

// Frontend helper parity
const res100 = calculateSessionXp(10, 0);
assert.strictEqual(res100.baseXp, 100);
assert.strictEqual(res100.bonusXp, 30);
assert.strictEqual(res100.totalXp, 130);
const res80 = calculateSessionXp(4, 1);
assert.strictEqual(res80.baseXp, 40);
assert.strictEqual(res80.bonusXp, 15);
assert.strictEqual(res80.totalXp, 55);
console.log('✅ Session accuracy bonus & frontend parity verified');

// 2. Tashkent (UTC+5) timezone conversion
// 2026-12-03 20:30:00 UTC -> 2026-12-04 01:30:00 UTC+5
const utcLateSec = Math.floor(Date.UTC(2026, 11, 3, 20, 30, 0) / 1000);
assert.strictEqual(toTashkentDayInfo(utcLateSec).dateKey, '2026-12-04', 'Must use UTC+5 Tashkent date');
console.log('✅ Tashkent UTC+5 day boundary verified');

// 3. Daily Streak calculation
const nowSec = Math.floor(Date.UTC(2026, 11, 3, 12, 0, 0) / 1000);
const todayKey = toTashkentDayInfo(nowSec).dateKey;
const yestKey = toTashkentDayInfo(nowSec - 86400).dateKey;
const twoDaysAgoKey = toTashkentDayInfo(nowSec - 2 * 86400).dateKey;
const fourDaysAgoKey = toTashkentDayInfo(nowSec - 4 * 86400).dateKey;

assert.deepStrictEqual(computeDailyStreak(new Set(), nowSec), { days: 0, solvedToday: false });
assert.deepStrictEqual(computeDailyStreak(new Set([todayKey, yestKey, twoDaysAgoKey]), nowSec), { days: 3, solvedToday: true });
// Still alive if solved yesterday (not yet today)
assert.deepStrictEqual(computeDailyStreak(new Set([yestKey, twoDaysAgoKey, fourDaysAgoKey]), nowSec), { days: 2, solvedToday: false });
// Broken if last solved 2 days ago
assert.deepStrictEqual(computeDailyStreak(new Set([twoDaysAgoKey]), nowSec), { days: 0, solvedToday: false });
console.log('✅ Daily streak calculation verified');

// 4. Unified Turso XP & Leaderboard parity check (read-only live check if Turso enabled)
const summary = await getUserXpSummary(8756078762);
const leaderboard = await getLeaderboardXpStats({ thresholdSec: 0 });
const lbEntry = leaderboard.find((u) => u.id === 8756078762);
assert.ok(summary.xp >= 0, 'Summary XP must be non-negative');
assert.strictEqual(summary.weeklyActivity.length, 7, 'Weekly activity must always have 7 days');
if (lbEntry) {
  assert.strictEqual(summary.xp, lbEntry.xp, 'User XP on Home/Profile MUST exactly match Leaderboard XP');
  assert.strictEqual(summary.globalRank, leaderboard.findIndex((u) => u.id === 8756078762) + 1, 'Global rank MUST match Leaderboard rank');
}
console.log('✅ Home/Profile XP === Leaderboard XP parity verified');

// 5. Level progress sanity
const lvl = calculateLevelProgress(250);
assert.strictEqual(lvl.level, 3);
assert.strictEqual(lvl.currentLevelXp, 50);

console.log('\n🎉 ALL XP SYSTEM TESTS PASSED!');

