// tgcloud/lib/services/xp_service.js
// Unified XP, Accuracy Bonus, Daily Streak, Weekly Activity, and Leaderboard aggregation

import { db } from 'sdk';
import { eq, and, sql } from 'sdk/db';
import { quizSessions } from '../../schema.js';
import { CONFIG } from '../constants/config.js';
import turso from '../turso_client.js';

const TASHKENT_OFFSET_SEC = 5 * 3600;
const DAY_NAMES_UZ = ['Yak', 'Du', 'Se', 'Chor', 'Pay', 'Jum', 'Shan'];
const DAY_KEYS = ['DAY_SUN', 'DAY_MON', 'DAY_TUE', 'DAY_WED', 'DAY_THU', 'DAY_FRI', 'DAY_SAT'];

/**
 * Pure helper: computes accuracy bonus XP for a finished quiz session.
 * Requires at least 3 answered questions so short aborts don't farm bonuses.
 * 100% -> +30 XP, >= 80% -> +15 XP, otherwise 0.
 */
export function computeSessionBonusXp(correctCount = 0, wrongCount = 0) {
  const correct = Math.max(0, Number(correctCount) || 0);
  const wrong = Math.max(0, Number(wrongCount) || 0);
  const total = correct + wrong;
  if (total < 3 || correct <= 0) return 0;
  if (wrong === 0) return 30;
  if (correct * 100 >= total * 80) return 15;
  return 0;
}

/**
 * Formats a Unix timestamp (seconds) into Tashkent (UTC+5) YYYY-MM-DD and day-of-week index.
 */
export function toTashkentDayInfo(unixSec) {
  const d = new Date((Number(unixSec) + TASHKENT_OFFSET_SEC) * 1000);
  return {
    dateKey: d.toISOString().slice(0, 10),
    dayIdx: d.getUTCDay(),
  };
}

/**
 * Pure helper: computes consecutive daily streak ending today or yesterday (UTC+5).
 */
export function computeDailyStreak(activeDateSet, nowSec = Math.floor(Date.now() / 1000)) {
  if (!activeDateSet || activeDateSet.size === 0) {
    return { days: 0, solvedToday: false };
  }
  const todayKey = toTashkentDayInfo(nowSec).dateKey;
  const yesterdayKey = toTashkentDayInfo(nowSec - 86400).dateKey;
  const solvedToday = activeDateSet.has(todayKey);

  if (!solvedToday && !activeDateSet.has(yesterdayKey)) {
    return { days: 0, solvedToday: false };
  }

  let cursorSec = solvedToday ? nowSec : nowSec - 86400;
  let days = 0;
  while (days < 365) {
    const key = toTashkentDayInfo(cursorSec).dateKey;
    if (!activeDateSet.has(key)) break;
    days += 1;
    cursorSec -= 86400;
  }

  return { days, solvedToday };
}

/**
 * Builds an empty 7-day UTC+5 Tashkent activity array (oldest -> newest).
 */
function buildEmptyWeeklyDays(nowSec) {
  const days = [];
  for (let i = 6; i >= 0; i--) {
    const info = toTashkentDayInfo(nowSec - i * 86400);
    days.push({
      day: DAY_NAMES_UZ[info.dayIdx],
      dayKey: DAY_KEYS[info.dayIdx],
      dateKey: info.dateKey,
      correct: 0,
    });
  }
  return days;
}

/**
 * Aggregates leaderboard stats across quiz_sessions, group_answers, and live_room_answers.
 * Returns sorted array descending by XP (no artificial 1000-row cap).
 */
export async function getLeaderboardXpStats({ thresholdSec = 0 } = {}) {
  if (CONFIG.TURSO?.ENABLED) {
    try {
      const userMap = new Map();
      const ensureUser = (uid) => {
        if (!userMap.has(uid)) {
          userMap.set(uid, {
            userId: uid,
            totalCorrect: 0,
            totalAnswered: 0,
            bonusXp: 0,
            quizzesCount: 0,
          });
        }
        return userMap.get(uid);
      };

      const sessSql = `
        SELECT
          user_id as userId,
          COALESCE(SUM(CASE WHEN (correct_count + wrong_count) > 0 THEN 1 ELSE 0 END), 0) as quizzesCount,
          COALESCE(SUM(correct_count), 0) as totalCorrect,
          COALESCE(SUM(wrong_count), 0) as totalWrong,
          COALESCE(SUM(
            CASE
              WHEN (correct_count + wrong_count) >= 3 AND wrong_count = 0 AND correct_count > 0 THEN 30
              WHEN (correct_count + wrong_count) >= 3 AND (correct_count * 100) >= ((correct_count + wrong_count) * 80) THEN 15
              ELSE 0
            END
          ), 0) as bonusXp
        FROM quiz_sessions
        WHERE is_active = 0 ${thresholdSec > 0 ? 'AND started_at >= ?' : ''}
        GROUP BY user_id
      `;
      const sessRows = await turso.all(sessSql, thresholdSec > 0 ? [thresholdSec] : []);
      for (const r of sessRows || []) {
        const uid = Number(r.userId);
        if (!uid) continue;
        const cur = ensureUser(uid);
        const c = Number(r.totalCorrect) || 0;
        const w = Number(r.totalWrong) || 0;
        cur.totalCorrect += c;
        cur.totalAnswered += c + w;
        cur.bonusXp += Number(r.bonusXp) || 0;
        cur.quizzesCount += Number(r.quizzesCount) || 0;
      }

      const aggAnswerTable = async (table, timeCol) => {
        try {
          const sqlStr = `
            SELECT
              user_id as userId,
              COUNT(*) as totalAnswered,
              COALESCE(SUM(CASE WHEN is_correct = 1 THEN 1 ELSE 0 END), 0) as totalCorrect
            FROM ${table}
            ${thresholdSec > 0 ? `WHERE ${timeCol} >= ?` : ''}
            GROUP BY user_id
          `;
          const rows = await turso.all(sqlStr, thresholdSec > 0 ? [thresholdSec] : []);
          for (const r of rows || []) {
            const uid = Number(r.userId);
            if (!uid) continue;
            const cur = ensureUser(uid);
            cur.totalCorrect += Number(r.totalCorrect) || 0;
            cur.totalAnswered += Number(r.totalAnswered) || 0;
          }
        } catch (err) {
          console.warn(`[xp_service] ${table} aggregation warn:`, err?.message);
        }
      };

      await Promise.all([
        aggAnswerTable('group_answers', 'answered_at'),
        aggAnswerTable('live_room_answers', 'answered_at'),
      ]);

      const sorted = Array.from(userMap.values()).map((s) => {
        const xp = s.totalCorrect * 10 + s.bonusXp;
        return {
          id: s.userId,
          xp,
          level: Math.floor(xp / 100) + 1,
          accuracy: s.totalAnswered > 0 ? Math.round((s.totalCorrect / s.totalAnswered) * 100) : 0,
          quizzesSolved: s.quizzesCount,
        };
      });

      sorted.sort((a, b) => b.xp - a.xp || b.accuracy - a.accuracy || a.id - b.id);
      return sorted;
    } catch (err) {
      console.warn('[xp_service] Turso getLeaderboardXpStats fallback:', err?.message);
    }
  }

  // Drizzle fallback
  const finished = thresholdSec > 0
    ? await db
        .select({
          userId: quizSessions.userId,
          correctCount: quizSessions.correctCount,
          wrongCount: quizSessions.wrongCount,
        })
        .from(quizSessions)
        .where(and(eq(quizSessions.isActive, false), sql`${quizSessions.startedAt} >= ${thresholdSec}`))
        .all()
    : await db
        .select({
          userId: quizSessions.userId,
          correctCount: quizSessions.correctCount,
          wrongCount: quizSessions.wrongCount,
        })
        .from(quizSessions)
        .where(eq(quizSessions.isActive, false))
        .all();

  const userMap = new Map();
  for (const s of finished || []) {
    const uid = Number(s.userId);
    if (!uid) continue;
    if (!userMap.has(uid)) {
      userMap.set(uid, { userId: uid, totalCorrect: 0, totalAnswered: 0, bonusXp: 0, quizzesCount: 0 });
    }
    const cur = userMap.get(uid);
    const c = Number(s.correctCount) || 0;
    const w = Number(s.wrongCount) || 0;
    cur.totalCorrect += c;
    cur.totalAnswered += c + w;
    cur.bonusXp += computeSessionBonusXp(c, w);
    if (c + w > 0) cur.quizzesCount += 1;
  }

  const sorted = Array.from(userMap.values()).map((s) => {
    const xp = s.totalCorrect * 10 + s.bonusXp;
    return {
      id: s.userId,
      xp,
      level: Math.floor(xp / 100) + 1,
      accuracy: s.totalAnswered > 0 ? Math.round((s.totalCorrect / s.totalAnswered) * 100) : 0,
      quizzesSolved: s.quizzesCount,
    };
  });
  sorted.sort((a, b) => b.xp - a.xp || b.accuracy - a.accuracy || a.id - b.id);
  return sorted;
}

/**
 * Computes complete XP, level, accuracy, globalRank, 7-day Tashkent activity, and daily streak for one user.
 */
export async function getUserXpSummary(userId) {
  const uid = Number(userId) || 0;
  const nowSec = Math.floor(Date.now() / 1000);
  const days = buildEmptyWeeklyDays(nowSec);
  const dayByKey = new Map(days.map((d) => [d.dateKey, d]));
  const activeDates = new Set();

  if (!uid) {
    return {
      xp: 0,
      level: 1,
      accuracy: 0,
      totalSolved: 0,
      totalCorrect: 0,
      bonusXp: 0,
      globalRank: '-',
      weeklyActivity: days.map((d) => ({ label: d.day, dayKey: d.dayKey, value: 0 })),
      streak: { days: 0, solvedToday: false },
    };
  }

  if (CONFIG.TURSO?.ENABLED) {
    try {
      const sixtyDaysAgo = nowSec - 60 * 86400;

      const [sessAgg, groupAgg, liveAgg, recentSess, recentGroup, recentLive, allRanked] = await Promise.all([
        turso.get(
          `SELECT
            COALESCE(SUM(CASE WHEN (correct_count + wrong_count) > 0 THEN 1 ELSE 0 END), 0) as quizzesCount,
            COALESCE(SUM(correct_count), 0) as totalCorrect,
            COALESCE(SUM(wrong_count), 0) as totalWrong,
            COALESCE(SUM(
              CASE
                WHEN (correct_count + wrong_count) >= 3 AND wrong_count = 0 AND correct_count > 0 THEN 30
                WHEN (correct_count + wrong_count) >= 3 AND (correct_count * 100) >= ((correct_count + wrong_count) * 80) THEN 15
                ELSE 0
              END
            ), 0) as bonusXp
          FROM quiz_sessions
          WHERE user_id = ? AND is_active = 0`,
          [uid]
        ),
        turso.get(
          'SELECT COUNT(*) as totalAnswered, COALESCE(SUM(CASE WHEN is_correct = 1 THEN 1 ELSE 0 END), 0) as totalCorrect FROM group_answers WHERE user_id = ?',
          [uid]
        ).catch(() => null),
        turso.get(
          'SELECT COUNT(*) as totalAnswered, COALESCE(SUM(CASE WHEN is_correct = 1 THEN 1 ELSE 0 END), 0) as totalCorrect FROM live_room_answers WHERE user_id = ?',
          [uid]
        ).catch(() => null),
        turso.all(
          'SELECT correct_count as correctCount, started_at as ts FROM quiz_sessions WHERE user_id = ? AND is_active = 0 AND (correct_count + wrong_count) > 0 AND started_at >= ?',
          [uid, sixtyDaysAgo]
        ).catch(() => []),
        turso.all(
          'SELECT is_correct as isCorrect, answered_at as ts FROM group_answers WHERE user_id = ? AND answered_at >= ?',
          [uid, sixtyDaysAgo]
        ).catch(() => []),
        turso.all(
          'SELECT is_correct as isCorrect, answered_at as ts FROM live_room_answers WHERE user_id = ? AND answered_at >= ?',
          [uid, sixtyDaysAgo]
        ).catch(() => []),
        getLeaderboardXpStats({ thresholdSec: 0 }),
      ]);

      const sessCorrect = Number(sessAgg?.totalCorrect) || 0;
      const sessWrong = Number(sessAgg?.totalWrong) || 0;
      const groupCorrect = Number(groupAgg?.totalCorrect) || 0;
      const groupTotal = Number(groupAgg?.totalAnswered) || 0;
      const liveCorrect = Number(liveAgg?.totalCorrect) || 0;
      const liveTotal = Number(liveAgg?.totalAnswered) || 0;

      const totalCorrect = sessCorrect + groupCorrect + liveCorrect;
      const totalAnswered = sessCorrect + sessWrong + groupTotal + liveTotal;
      const bonusXp = Number(sessAgg?.bonusXp) || 0;
      const xp = totalCorrect * 10 + bonusXp;
      const level = Math.floor(xp / 100) + 1;
      const accuracy = totalAnswered > 0 ? Math.round((totalCorrect / totalAnswered) * 100) : 0;
      const totalSolved = Number(sessAgg?.quizzesCount) || 0;

      for (const r of recentSess || []) {
        if (!r.ts) continue;
        const { dateKey } = toTashkentDayInfo(r.ts);
        activeDates.add(dateKey);
        const dayObj = dayByKey.get(dateKey);
        if (dayObj) dayObj.correct += Number(r.correctCount) || 0;
      }
      for (const r of [...(recentGroup || []), ...(recentLive || [])]) {
        if (!r.ts) continue;
        const { dateKey } = toTashkentDayInfo(r.ts);
        activeDates.add(dateKey);
        const dayObj = dayByKey.get(dateKey);
        if (dayObj && Number(r.isCorrect) === 1) dayObj.correct += 1;
      }

      const rankIdx = allRanked.findIndex((r) => r.id === uid);
      const globalRank = rankIdx !== -1 ? rankIdx + 1 : '-';
      const streak = computeDailyStreak(activeDates, nowSec);

      return {
        xp,
        level,
        accuracy,
        totalSolved,
        totalCorrect,
        bonusXp,
        globalRank,
        weeklyActivity: days.map((d) => ({ label: d.day, dayKey: d.dayKey, value: d.correct })),
        streak,
      };
    } catch (err) {
      console.warn('[xp_service] Turso getUserXpSummary fallback:', err?.message);
    }
  }

  // Drizzle fallback
  const finished = await db
    .select({
      correctCount: quizSessions.correctCount,
      wrongCount: quizSessions.wrongCount,
      startedAt: quizSessions.startedAt,
    })
    .from(quizSessions)
    .where(and(eq(quizSessions.userId, uid), eq(quizSessions.isActive, false)))
    .all();

  let totalCorrect = 0;
  let totalAnswered = 0;
  let bonusXp = 0;
  let totalSolved = 0;
  for (const s of finished || []) {
    const c = Number(s.correctCount) || 0;
    const w = Number(s.wrongCount) || 0;
    totalCorrect += c;
    totalAnswered += c + w;
    bonusXp += computeSessionBonusXp(c, w);
    if (c + w > 0) totalSolved += 1;
    if (s.startedAt && c + w > 0) {
      const { dateKey } = toTashkentDayInfo(s.startedAt);
      activeDates.add(dateKey);
      const dayObj = dayByKey.get(dateKey);
      if (dayObj) dayObj.correct += c;
    }
  }

  const xp = totalCorrect * 10 + bonusXp;
  const level = Math.floor(xp / 100) + 1;
  const accuracy = totalAnswered > 0 ? Math.round((totalCorrect / totalAnswered) * 100) : 0;
  const allRanked = await getLeaderboardXpStats({ thresholdSec: 0 });
  const rankIdx = allRanked.findIndex((r) => r.id === uid);

  return {
    xp,
    level,
    accuracy,
    totalSolved,
    totalCorrect,
    bonusXp,
    globalRank: rankIdx !== -1 ? rankIdx + 1 : '-',
    weeklyActivity: days.map((d) => ({ label: d.day, dayKey: d.dayKey, value: d.correct })),
    streak: computeDailyStreak(activeDates, nowSec),
  };
}

export default {
  computeSessionBonusXp,
  computeDailyStreak,
  toTashkentDayInfo,
  getLeaderboardXpStats,
  getUserXpSummary,
};

