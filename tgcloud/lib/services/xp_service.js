// tgcloud/lib/services/xp_service.js
// Unified Progressive XP, Reputation, Anti-Farming, Streak Saver, Weekly Activity, and Leaderboard

import { db } from 'sdk';
import { eq, and, sql } from 'sdk/db';
import { quizSessions } from '../../schema.js';
import { CONFIG } from '../constants/config.js';
import turso from '../turso_client.js';

const TASHKENT_OFFSET_SEC = 5 * 3600;
const DAY_NAMES_UZ = ['Yak', 'Du', 'Se', 'Chor', 'Pay', 'Jum', 'Shan'];
const DAY_KEYS = ['DAY_SUN', 'DAY_MON', 'DAY_TUE', 'DAY_WED', 'DAY_THU', 'DAY_FRI', 'DAY_SAT'];
const DAILY_QUIZ_XP_CAP = 2; // Max full-XP attempts per quiz_id per day

/**
 * Progressive level from XP: cumulative XP for level L = 50 * L * (L - 1)
 */
export function calculateLevelFromXp(xp = 0) {
  const safeXp = Math.max(0, Number(xp) || 0);
  return Math.max(1, Math.floor((1 + Math.sqrt(1 + (8 * safeXp) / 100)) / 2));
}

/**
 * Quality & volume-based session XP & Reputation calculator.
 */
export function computeSessionXpAndRep(correctCount = 0, wrongCount = 0, mode = 'full') {
  const correct = Math.max(0, Number(correctCount) || 0);
  const wrong = Math.max(0, Number(wrongCount) || 0);
  const total = correct + wrong;

  if (total === 0 || correct <= 0) {
    return { baseXp: 0, bonusXp: 0, totalXp: 0, reputation: 0 };
  }

  if (mode === 'mistakes' || mode === 'mode_mistakes') {
    return {
      baseXp: correct * 3,
      bonusXp: 0,
      totalXp: correct * 3,
      reputation: correct >= 1 ? 2 : 0,
    };
  }

  if (correct * 100 < total * 50) {
    const baseXp = Math.floor(correct * 2.5);
    return { baseXp, bonusXp: 0, totalXp: baseXp, reputation: 0 };
  }

  const baseXp = correct * 5;
  let bonusXp = 0;
  let reputation = 0;
  const isPerfect = wrong === 0;
  const isHigh = correct * 100 >= total * 80;

  if (total >= 50) {
    if (isPerfect) { bonusXp = 120; reputation = 35; }
    else if (isHigh) { bonusXp = 80; reputation = 25; }
    else { reputation = 10; }
  } else if (total >= 25) {
    if (isPerfect) { bonusXp = 60; reputation = 25; }
    else if (isHigh) { bonusXp = 40; reputation = 18; }
    else { reputation = 5; }
  } else if (total >= 10) {
    if (isPerfect) { bonusXp = 25; reputation = 12; }
    else if (isHigh) { bonusXp = 15; reputation = 8; }
  }

  return {
    baseXp,
    bonusXp,
    totalXp: baseXp + bonusXp,
    reputation,
  };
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
 * Returns Unix timestamp (seconds) for Monday 00:00:00 UTC+5 of the current calendar week.
 */
export function getTashkentWeekStartSec(nowSec = Math.floor(Date.now() / 1000)) {
  const localMs = (Number(nowSec) + TASHKENT_OFFSET_SEC) * 1000;
  const d = new Date(localMs);
  const day = d.getUTCDay(); // 0=Sun, 1=Mon, ...
  const diffToMon = day === 0 ? 6 : day - 1;
  d.setUTCDate(d.getUTCDate() - diffToMon);
  d.setUTCHours(0, 0, 0, 0);
  return Math.floor(d.getTime() / 1000) - TASHKENT_OFFSET_SEC;
}

/**
 * Computes consecutive daily streak with a built-in Streak Saver (1 free rest day per 7 days).
 */
export function computeDailyStreak(activeDateSet, nowSec = Math.floor(Date.now() / 1000)) {
  if (!activeDateSet || activeDateSet.size === 0) {
    return { days: 0, solvedToday: false, savedByGrace: false };
  }

  const todayKey = toTashkentDayInfo(nowSec).dateKey;
  const yesterdayKey = toTashkentDayInfo(nowSec - 86400).dateKey;
  const solvedToday = activeDateSet.has(todayKey);

  if (!solvedToday && !activeDateSet.has(yesterdayKey)) {
    return { days: 0, solvedToday: false, savedByGrace: false };
  }

  let cursorSec = solvedToday ? nowSec : nowSec - 86400;
  let days = 0;
  let savedByGrace = false;
  let daysSinceLastGrace = 7; // Allows 1 rest day per 7-day window

  for (let i = 0; i < 365; i++) {
    const key = toTashkentDayInfo(cursorSec).dateKey;
    if (activeDateSet.has(key)) {
      days += 1;
      daysSinceLastGrace += 1;
    } else if (daysSinceLastGrace >= 7 && activeDateSet.has(toTashkentDayInfo(cursorSec - 86400).dateKey)) {
      // Streak Saver: 1 missed day bridged without breaking streak
      savedByGrace = true;
      daysSinceLastGrace = 0;
    } else {
      break;
    }
    cursorSec -= 86400;
  }

  return { days, solvedToday, savedByGrace };
}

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
 * Aggregates quiz_sessions with daily per-quiz anti-farm cap (top 2 attempts per quiz_id per day).
 */
export function aggregateSessionsWithAntiFarm(sessions = []) {
  const userMap = new Map();
  const dailyQuizMap = new Map(); // `${uid}:${quizId}:${dateKey}` -> array of { totalXp, rep, correct, wrong }

  const ensureUser = (uid) => {
    if (!userMap.has(uid)) {
      userMap.set(uid, {
        userId: uid,
        xp: 0,
        reputation: 0,
        totalCorrect: 0,
        totalAnswered: 0,
        quizzesCount: 0,
      });
    }
    return userMap.get(uid);
  };

  for (const s of sessions) {
    const uid = Number(s.userId);
    if (!uid) continue;
    const c = Math.max(0, Number(s.correctCount) || 0);
    const w = Math.max(0, Number(s.wrongCount) || 0);
    if (c + w === 0) continue;

    const cur = ensureUser(uid);
    cur.totalCorrect += c;
    cur.totalAnswered += c + w;
    cur.quizzesCount += 1;

    const { totalXp, reputation } = computeSessionXpAndRep(c, w, s.mode || 'full');
    const qid = Number(s.quizId) || 0;
    const dateKey = s.startedAt ? toTashkentDayInfo(s.startedAt).dateKey : 'unknown';

    if (qid === 0 || s.mode === 'mistakes' || s.mode === 'mode_mistakes') {
      cur.xp += totalXp;
      cur.reputation += reputation;
    } else {
      const bucketKey = `${uid}:${qid}:${dateKey}`;
      if (!dailyQuizMap.has(bucketKey)) dailyQuizMap.set(bucketKey, []);
      dailyQuizMap.get(bucketKey).push({ totalXp, reputation });
    }
  }

  for (const [bucketKey, attempts] of dailyQuizMap.entries()) {
    const uid = Number(bucketKey.split(':')[0]);
    const cur = ensureUser(uid);
    attempts.sort((a, b) => b.totalXp - a.totalXp);
    const counted = attempts.slice(0, DAILY_QUIZ_XP_CAP);
    for (const a of counted) {
      cur.xp += a.totalXp;
      cur.reputation += a.reputation;
    }
  }

  return userMap;
}

/**
 * Aggregates leaderboard stats across quiz_sessions (with anti-farm), group_answers, and live_room_answers.
 */
export async function getLeaderboardXpStats({ thresholdSec = 0 } = {}) {
  if (CONFIG.TURSO?.ENABLED) {
    try {
      const sessSql = `
        SELECT
          user_id as userId,
          quiz_id as quizId,
          mode,
          correct_count as correctCount,
          wrong_count as wrongCount,
          started_at as startedAt
        FROM quiz_sessions
        WHERE is_active = 0 AND (correct_count + wrong_count) > 0
        ${thresholdSec > 0 ? 'AND started_at >= ?' : ''}
      `;
      const sessRows = await turso.all(sessSql, thresholdSec > 0 ? [thresholdSec] : []);
      const userMap = aggregateSessionsWithAntiFarm(sessRows || []);

      const ensureUser = (uid) => {
        if (!userMap.has(uid)) {
          userMap.set(uid, { userId: uid, xp: 0, reputation: 0, totalCorrect: 0, totalAnswered: 0, quizzesCount: 0 });
        }
        return userMap.get(uid);
      };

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
            const c = Number(r.totalCorrect) || 0;
            const tot = Number(r.totalAnswered) || 0;
            cur.totalCorrect += c;
            cur.totalAnswered += tot;
            cur.xp += c * 5;
            cur.reputation += c * 2;
          }
        } catch (err) {
          console.warn(`[xp_service] ${table} aggregation warn:`, err?.message);
        }
      };

      await Promise.all([
        aggAnswerTable('group_answers', 'answered_at'),
        aggAnswerTable('live_room_answers', 'answered_at'),
      ]);

      const sorted = Array.from(userMap.values()).map((s) => ({
        id: s.userId,
        xp: s.xp,
        reputation: s.reputation,
        level: calculateLevelFromXp(s.xp),
        accuracy: s.totalAnswered > 0 ? Math.round((s.totalCorrect / s.totalAnswered) * 100) : 0,
        quizzesSolved: s.quizzesCount,
      }));

      sorted.sort((a, b) => b.xp - a.xp || b.reputation - a.reputation || b.accuracy - a.accuracy || a.id - b.id);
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
          quizId: quizSessions.quizId,
          mode: quizSessions.mode,
          correctCount: quizSessions.correctCount,
          wrongCount: quizSessions.wrongCount,
          startedAt: quizSessions.startedAt,
        })
        .from(quizSessions)
        .where(and(eq(quizSessions.isActive, false), sql`${quizSessions.startedAt} >= ${thresholdSec}`))
        .all()
    : await db
        .select({
          userId: quizSessions.userId,
          quizId: quizSessions.quizId,
          mode: quizSessions.mode,
          correctCount: quizSessions.correctCount,
          wrongCount: quizSessions.wrongCount,
          startedAt: quizSessions.startedAt,
        })
        .from(quizSessions)
        .where(eq(quizSessions.isActive, false))
        .all();

  const userMap = aggregateSessionsWithAntiFarm(finished || []);
  const sorted = Array.from(userMap.values()).map((s) => ({
    id: s.userId,
    xp: s.xp,
    reputation: s.reputation,
    level: calculateLevelFromXp(s.xp),
    accuracy: s.totalAnswered > 0 ? Math.round((s.totalCorrect / s.totalAnswered) * 100) : 0,
    quizzesSolved: s.quizzesCount,
  }));
  sorted.sort((a, b) => b.xp - a.xp || b.reputation - a.reputation || b.accuracy - a.accuracy || a.id - b.id);
  return sorted;
}

/**
 * Computes complete XP, Reputation, Level, Accuracy, globalRank, 7-day Tashkent activity, and Streak for one user.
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
      reputation: 0,
      level: 1,
      accuracy: 0,
      totalSolved: 0,
      totalCorrect: 0,
      globalRank: '-',
      weeklyActivity: days.map((d) => ({ label: d.day, dayKey: d.dayKey, value: 0 })),
      streak: { days: 0, solvedToday: false, savedByGrace: false },
    };
  }

  if (CONFIG.TURSO?.ENABLED) {
    try {
      const sixtyDaysAgo = nowSec - 60 * 86400;

      const [userSessions, groupAgg, liveAgg, recentGroup, recentLive] = await Promise.all([
        turso.all(
          'SELECT quiz_id as quizId, mode, correct_count as correctCount, wrong_count as wrongCount, started_at as startedAt FROM quiz_sessions WHERE user_id = ? AND is_active = 0 AND (correct_count + wrong_count) > 0',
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
          'SELECT is_correct as isCorrect, answered_at as ts FROM group_answers WHERE user_id = ? AND answered_at >= ?',
          [uid, sixtyDaysAgo]
        ).catch(() => []),
        turso.all(
          'SELECT is_correct as isCorrect, answered_at as ts FROM live_room_answers WHERE user_id = ? AND answered_at >= ?',
          [uid, sixtyDaysAgo]
        ).catch(() => []),
      ]);

      const userMap = aggregateSessionsWithAntiFarm((userSessions || []).map((s) => ({ ...s, userId: uid })));
      const sessStats = userMap.get(uid) || { xp: 0, reputation: 0, totalCorrect: 0, totalAnswered: 0, quizzesCount: 0 };

      const groupCorrect = Number(groupAgg?.totalCorrect) || 0;
      const groupTotal = Number(groupAgg?.totalAnswered) || 0;
      const liveCorrect = Number(liveAgg?.totalCorrect) || 0;
      const liveTotal = Number(liveAgg?.totalAnswered) || 0;

      const totalCorrect = sessStats.totalCorrect + groupCorrect + liveCorrect;
      const totalAnswered = sessStats.totalAnswered + groupTotal + liveTotal;
      const xp = sessStats.xp + groupCorrect * 5 + liveCorrect * 5;
      const reputation = sessStats.reputation + groupCorrect * 2 + liveCorrect * 2;
      const level = calculateLevelFromXp(xp);
      const accuracy = totalAnswered > 0 ? Math.round((totalCorrect / totalAnswered) * 100) : 0;

      for (const r of userSessions || []) {
        if (!r.startedAt || r.startedAt < sixtyDaysAgo) continue;
        const { dateKey } = toTashkentDayInfo(r.startedAt);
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

      let globalRank = '-';
      if (totalCorrect > 0) {
        try {
          const rankRow = await turso.get(
            'SELECT COUNT(*) as higher FROM (SELECT user_id, SUM(correct_count) as tc FROM quiz_sessions WHERE is_active = 0 GROUP BY user_id HAVING tc > ?)',
            [sessStats.totalCorrect]
          );
          globalRank = (Number(rankRow?.higher) || 0) + 1;
        } catch {
          globalRank = '-';
        }
      }
      const streak = computeDailyStreak(activeDates, nowSec);

      return {
        xp,
        reputation,
        level,
        accuracy,
        totalSolved: sessStats.quizzesCount,
        totalCorrect,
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
      quizId: quizSessions.quizId,
      mode: quizSessions.mode,
      correctCount: quizSessions.correctCount,
      wrongCount: quizSessions.wrongCount,
      startedAt: quizSessions.startedAt,
    })
    .from(quizSessions)
    .where(and(eq(quizSessions.userId, uid), eq(quizSessions.isActive, false)))
    .all();

  const userMap = aggregateSessionsWithAntiFarm((finished || []).map((s) => ({ ...s, userId: uid })));
  const sessStats = userMap.get(uid) || { xp: 0, reputation: 0, totalCorrect: 0, totalAnswered: 0, quizzesCount: 0 };

  for (const s of finished || []) {
    const c = Number(s.correctCount) || 0;
    const w = Number(s.wrongCount) || 0;
    if (s.startedAt && c + w > 0) {
      const { dateKey } = toTashkentDayInfo(s.startedAt);
      activeDates.add(dateKey);
      const dayObj = dayByKey.get(dateKey);
      if (dayObj) dayObj.correct += c;
    }
  }

  const allRanked = await getLeaderboardXpStats({ thresholdSec: 0 });
  const rankIdx = allRanked.findIndex((r) => r.id === uid);

  return {
    xp: sessStats.xp,
    reputation: sessStats.reputation,
    level: calculateLevelFromXp(sessStats.xp),
    accuracy: sessStats.totalAnswered > 0 ? Math.round((sessStats.totalCorrect / sessStats.totalAnswered) * 100) : 0,
    totalSolved: sessStats.quizzesCount,
    totalCorrect: sessStats.totalCorrect,
    globalRank: rankIdx !== -1 ? rankIdx + 1 : '-',
    weeklyActivity: days.map((d) => ({ label: d.day, dayKey: d.dayKey, value: d.correct })),
    streak: computeDailyStreak(activeDates, nowSec),
  };
}

export default {
  calculateLevelFromXp,
  computeSessionXpAndRep,
  computeDailyStreak,
  getTashkentWeekStartSec,
  toTashkentDayInfo,
  aggregateSessionsWithAntiFarm,
  getLeaderboardXpStats,
  getUserXpSummary,
};
