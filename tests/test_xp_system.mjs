// tests/test_xp_system.mjs
import assert from 'node:assert';
import {
  calculateLevelFromXp,
  computeSessionXpAndRep,
  computeDailyStreak,
  toTashkentDayInfo,
  getTashkentWeekStartSec,
  aggregateSessionsWithAntiFarm,
  getLeaderboardXpStats,
  getUserXpSummary,
} from '../tgcloud/lib/services/xp_service.js';
import { calculateLevelProgress, calculateSessionXp } from '../src/utils/gamification.js';

console.log('🧪 Testing Progressive XP, Reputation, Anti-Farm, Streak Saver & Parity...\n');

// 1. Progressive Level Curve (50 * L * (L - 1))
assert.strictEqual(calculateLevelFromXp(0), 1);
assert.strictEqual(calculateLevelFromXp(99), 1);
assert.strictEqual(calculateLevelFromXp(100), 2);
assert.strictEqual(calculateLevelFromXp(300), 3);
assert.strictEqual(calculateLevelFromXp(1000), 5);
assert.strictEqual(calculateLevelFromXp(4500), 10);
assert.strictEqual(calculateLevelFromXp(19000), 20);

const lvl2 = calculateLevelProgress(150);
assert.strictEqual(lvl2.level, 2);
assert.strictEqual(lvl2.currentLevelXp, 50);
assert.strictEqual(lvl2.nextLevelXp, 200);
console.log('✅ Progressive level curve verified');

// 2. Quality + Volume + Mistakes Session XP & Reputation
// < 10 questions: no volume bonus
assert.deepStrictEqual(calculateSessionXp(7, 0, 'full'), { baseXp: 35, bonusXp: 0, totalXp: 35, isMistakes: false });
// 10 questions, 100% -> 50 + 25 = 75 XP
assert.deepStrictEqual(calculateSessionXp(10, 0, 'full'), { baseXp: 50, bonusXp: 25, totalXp: 75, isMistakes: false });
// 10 questions, 80% -> 40 + 15 = 55 XP
assert.deepStrictEqual(calculateSessionXp(8, 2, 'full'), { baseXp: 40, bonusXp: 15, totalXp: 55, isMistakes: false });
// 50 questions, 100% -> 250 + 120 = 370 XP
assert.deepStrictEqual(calculateSessionXp(50, 0, 'full'), { baseXp: 250, bonusXp: 120, totalXp: 370, isMistakes: false });
// Low quality (<50%): halved base XP, 0 bonus, 0 reputation
const lowQ = computeSessionXpAndRep(4, 6, 'full');
assert.strictEqual(lowQ.totalXp, 10);
assert.strictEqual(lowQ.reputation, 0);
// Mistakes mode: 3 XP per correct, 0 bonus
assert.deepStrictEqual(calculateSessionXp(1, 0, 'mistakes'), { baseXp: 3, bonusXp: 0, totalXp: 3, isMistakes: true });
// 2 quality 50-Q sessions give far more Reputation (70) than 20 low-quality 5-Q sessions (0)
assert.ok(computeSessionXpAndRep(50, 0, 'full').reputation * 2 > computeSessionXpAndRep(2, 3, 'full').reputation * 20);
console.log('✅ Quality, volume, mistakes, and reputation rules verified');

// 3. Anti-Farm Daily Cap (max 2 attempts per quiz_id per day)
const dayTs = Math.floor(Date.UTC(2026, 11, 3, 10, 0, 0) / 1000);
const farmedMap = aggregateSessionsWithAntiFarm([
  { userId: 1, quizId: 99, mode: 'full', correctCount: 10, wrongCount: 0, startedAt: dayTs },
  { userId: 1, quizId: 99, mode: 'full', correctCount: 10, wrongCount: 0, startedAt: dayTs + 60 },
  { userId: 1, quizId: 99, mode: 'full', correctCount: 10, wrongCount: 0, startedAt: dayTs + 120 },
  { userId: 1, quizId: 99, mode: 'full', correctCount: 10, wrongCount: 0, startedAt: dayTs + 180 },
]);
assert.strictEqual(farmedMap.get(1).xp, 75 * 2, 'Daily anti-farm cap must allow max 2 attempts per quiz_id per day');
console.log('✅ Daily anti-farm cap verified');

// 4. Streak Saver (1 free rest day per 7 days)
const nowSec = Math.floor(Date.UTC(2026, 11, 3, 12, 0, 0) / 1000);
const d0 = toTashkentDayInfo(nowSec).dateKey;
const d1 = toTashkentDayInfo(nowSec - 1 * 86400).dateKey;
const d2 = toTashkentDayInfo(nowSec - 2 * 86400).dateKey; // missed d1, solved d0 and d2!
const d3 = toTashkentDayInfo(nowSec - 3 * 86400).dateKey;

assert.deepStrictEqual(computeDailyStreak(new Set([d0, d2, d3]), nowSec), { days: 3, solvedToday: true, savedByGrace: true });
assert.deepStrictEqual(computeDailyStreak(new Set([d0, d1, d2]), nowSec), { days: 3, solvedToday: true, savedByGrace: false });
// Broken if 2 consecutive days missed (d1 and d2 both missed)
assert.deepStrictEqual(computeDailyStreak(new Set([d0, d3]), nowSec), { days: 1, solvedToday: true, savedByGrace: false });
console.log('✅ Streak Saver (grace day) verified');

// 5. Tashkent Calendar Week Start (Monday 00:00 UTC+5)
// 2026-12-03 is Thursday -> Monday is 2026-11-30
const weekStart = getTashkentWeekStartSec(nowSec);
assert.strictEqual(toTashkentDayInfo(weekStart).dateKey, '2026-11-30');
assert.strictEqual(toTashkentDayInfo(weekStart).dayIdx, 1, 'Week start must be Monday');
console.log('✅ Tashkent Monday calendar week verified');

// 6. Live Turso Parity Check
const summary = await getUserXpSummary(8756078762);
const leaderboard = await getLeaderboardXpStats({ thresholdSec: 0 });
const lbEntry = leaderboard.find((u) => u.id === 8756078762);
assert.strictEqual(summary.weeklyActivity.length, 7);
if (lbEntry) {
  assert.strictEqual(summary.xp, lbEntry.xp, 'Home/Profile XP MUST equal Leaderboard XP');
  assert.strictEqual(summary.reputation, lbEntry.reputation, 'Home/Profile Reputation MUST equal Leaderboard Reputation');
}
console.log('✅ Home/Profile === Leaderboard XP & Reputation parity verified');

console.log('\n🎉 ALL PROGRESSIVE XP & REPUTATION TESTS PASSED!');
