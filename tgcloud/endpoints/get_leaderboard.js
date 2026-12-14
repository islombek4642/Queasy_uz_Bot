// tgcloud/endpoints/get_leaderboard.js
import { db } from 'sdk';
import { eq, and, sql, desc, inArray } from 'sdk/db';
import { users, quizSessions } from '../schema.js';
import { CONFIG } from '../lib/constants/config.js';
import { getLeaderboardXpStats, getTashkentWeekStartSec } from '../lib/services/xp_service.js';
import turso from '../lib/turso_client.js';

export default async function (input, ctx) {
  try {
    const currentUserId = ctx?.initData?.user?.id ? Number(ctx.initData.user.id) : 0;
    const timeframe = input?.timeframe || 'all';

    // 1. Calculate timeframe cutoff timestamp
    const nowSec = Math.floor(Date.now() / 1000);
    let thresholdSec = 0;
    if (timeframe === 'today' || timeframe === 'daily') {
      thresholdSec = nowSec - 86400;
    } else if (timeframe === 'week' || timeframe === 'weekly') {
      thresholdSec = getTashkentWeekStartSec(nowSec);
    } else if (timeframe === 'month' || timeframe === 'monthly') {
      thresholdSec = nowSec - 30 * 86400;
    }

    if (CONFIG.TURSO?.ENABLED) {
      const CACHE_TTL_SEC = 120; // 2 minutes cache in bot_settings
      const normKey =
        timeframe === 'today' || timeframe === 'daily'
          ? 'daily'
          : timeframe === 'week' || timeframe === 'weekly'
          ? 'weekly'
          : timeframe === 'month' || timeframe === 'monthly'
          ? 'monthly'
          : 'all';
      const cacheKey = `leaderboard_cache:${normKey}`;

      let sortedStats = null;
      let totalUsersCount = null;

      try {
        const cachedRow = await turso.get('SELECT value FROM bot_settings WHERE key = ?', [cacheKey]);
        if (cachedRow?.value) {
          const parsed = JSON.parse(cachedRow.value);
          if (parsed && typeof parsed.ts === 'number' && (nowSec - parsed.ts) < CACHE_TTL_SEC && Array.isArray(parsed.sortedStats)) {
            sortedStats = parsed.sortedStats;
            totalUsersCount = typeof parsed.totalUsers === 'number' ? parsed.totalUsers : null;
          }
        }
      } catch (cacheErr) {
        console.warn('[get_leaderboard] cache read fallback:', cacheErr.message);
      }

      if (!sortedStats) {
        sortedStats = await getLeaderboardXpStats({ thresholdSec });

        // If weekly/monthly has no data yet, gracefully fallback to all-time so leaderboard is never blank
        if (sortedStats.length === 0 && thresholdSec > 0) {
          sortedStats = await getLeaderboardXpStats({ thresholdSec: 0 });
        }

        const totalUsersRow = await turso.get('SELECT count(*) as count FROM users');
        totalUsersCount = Math.max(Number(totalUsersRow?.count || 0), sortedStats.length);

        try {
          await turso.run(
            'INSERT INTO bot_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
            [cacheKey, JSON.stringify({ ts: nowSec, sortedStats, totalUsers: totalUsersCount })]
          );
        } catch (cacheWriteErr) {
          console.warn('[get_leaderboard] cache write fallback:', cacheWriteErr.message);
        }
      }

      const top10Stats = sortedStats.slice(0, 10);
      const neededUserIds = new Set(top10Stats.map((s) => s.id));
      if (currentUserId) neededUserIds.add(currentUserId);

      const userProfileMap = new Map();
      if (neededUserIds.size > 0) {
        try {
          const placeholders = Array.from(neededUserIds).map(() => '?').join(', ');
          const userRows = await turso.all(
            `SELECT telegram_id as telegramId, first_name as firstName, last_name as lastName, username FROM users WHERE telegram_id IN (${placeholders})`,
            Array.from(neededUserIds)
          );
          for (const u of userRows || []) {
            userProfileMap.set(Number(u.telegramId), u);
          }
        } catch (uErr) {
          console.error('[get_leaderboard] turso user profiles lookup error:', uErr);
        }
      }

      const topUsers = top10Stats.map((stat, idx) => {
        const profile = userProfileMap.get(stat.id);
        const rawName = [profile?.firstName, profile?.lastName].filter(Boolean).join(' ') || profile?.username || `Foydalanuvchi #${stat.id}`;

        return {
          rank: idx + 1,
          id: stat.id,
          name: rawName,
          username: profile?.username || '',
          xp: stat.xp,
          reputation: stat.reputation || 0,
          level: stat.level,
          accuracy: stat.accuracy,
          quizzesSolved: stat.quizzesSolved,
          isCurrentUser: currentUserId ? stat.id === currentUserId : false,
          photo_url: profile?.username ? `https://t.me/i/userpic/320/${profile.username}.jpg` : null,
        };
      });

      let currentUserRank = topUsers.find((u) => u.isCurrentUser);
      if (!currentUserRank) {
        const userIndex = sortedStats.findIndex((s) => s.id === currentUserId);
        const profile = userProfileMap.get(currentUserId);
        const rawName = [profile?.firstName, profile?.lastName].filter(Boolean).join(' ') || profile?.username || ctx?.initData?.user?.first_name || 'Siz';

        if (userIndex !== -1) {
          const stat = sortedStats[userIndex];
          currentUserRank = {
            rank: userIndex + 1,
            id: currentUserId,
            name: rawName,
            username: profile?.username || ctx?.initData?.user?.username || '',
            xp: stat.xp,
            reputation: stat.reputation || 0,
            level: stat.level,
            accuracy: stat.accuracy,
            quizzesSolved: stat.quizzesSolved,
            isCurrentUser: true,
            photo_url: profile?.username ? `https://t.me/i/userpic/320/${profile.username}.jpg` : null,
          };
        } else {
          currentUserRank = {
            rank: sortedStats.length + 1,
            id: currentUserId,
            name: rawName,
            username: profile?.username || ctx?.initData?.user?.username || '',
            xp: 0,
            level: 1,
            accuracy: 0,
            quizzesSolved: 0,
            isCurrentUser: true,
            photo_url: profile?.username ? `https://t.me/i/userpic/320/${profile.username}.jpg` : null,
          };
        }
      }

      return {
        timeframe,
        topUsers,
        currentUserRank,
        totalUsers: Math.max(Number(totalUsersCount || 0), sortedStats.length),
      };
    }


    // 2. Query finished sessions
    const sessionsQuery = thresholdSec > 0
      ? db
          .select({
            userId: quizSessions.userId,
            correctCount: quizSessions.correctCount,
            wrongCount: quizSessions.wrongCount,
          })
          .from(quizSessions)
          .where(
            and(
              eq(quizSessions.isActive, false),
              sql`${quizSessions.startedAt} >= ${thresholdSec}`
            )
          )
          .limit(500)
      : db
          .select({
            userId: quizSessions.userId,
            correctCount: quizSessions.correctCount,
            wrongCount: quizSessions.wrongCount,
          })
          .from(quizSessions)
          .where(eq(quizSessions.isActive, false))
          .limit(1000);

    const finishedSessions = (await sessionsQuery.all()) || [];

    // 3. Aggregate user performance
    const userStatsMap = new Map();
    for (const s of finishedSessions) {
      const uid = Number(s.userId);
      if (!uid) continue;

      if (!userStatsMap.has(uid)) {
        userStatsMap.set(uid, {
          userId: uid,
          totalCorrect: 0,
          totalAnswered: 0,
          quizzesCount: 0,
        });
      }
      const cur = userStatsMap.get(uid);
      const correct = Number(s.correctCount) || 0;
      const wrong = Number(s.wrongCount) || 0;
      cur.totalCorrect += correct;
      cur.totalAnswered += correct + wrong;
      cur.quizzesCount += 1;
    }

    // 4. Sort users descending by XP (correct answers * 10)
    const sortedStats = Array.from(userStatsMap.values()).map((s) => ({
      id: s.userId,
      xp: s.totalCorrect * 10,
      level: Math.floor((s.totalCorrect * 10) / 100) + 1,
      accuracy: s.totalAnswered > 0 ? Math.round((s.totalCorrect / s.totalAnswered) * 100) : 0,
      quizzesSolved: s.quizzesCount,
    }));

    sortedStats.sort((a, b) => b.xp - a.xp);

    // 5. Fetch profile info for top 10 users + current user
    const top10Stats = sortedStats.slice(0, 10);
    const neededUserIds = new Set(top10Stats.map((s) => s.id));
    if (currentUserId) neededUserIds.add(currentUserId);

    const userProfileMap = new Map();
    if (neededUserIds.size > 0) {
      try {
        const userRows = await db
          .select({
            telegramId: users.telegramId,
            firstName: users.firstName,
            lastName: users.lastName,
            username: users.username,
          })
          .from(users)
          .where(inArray(users.telegramId, Array.from(neededUserIds)))
          .all();

        for (const u of userRows || []) {
          userProfileMap.set(Number(u.telegramId), u);
        }
      } catch (uErr) {
        console.error('[get_leaderboard] user profiles lookup error:', uErr);
      }
    }

    // 6. Format top 10
    const topUsers = top10Stats.map((stat, idx) => {
      const profile = userProfileMap.get(stat.id);
      const rawName = [profile?.firstName, profile?.lastName].filter(Boolean).join(' ') || profile?.username || `Foydalanuvchi #${stat.id}`;

      return {
        rank: idx + 1,
        id: stat.id,
        name: rawName,
        username: profile?.username || '',
        xp: stat.xp,
        level: stat.level,
        accuracy: stat.accuracy,
        quizzesSolved: stat.quizzesSolved,
        isCurrentUser: currentUserId ? stat.id === currentUserId : false,
        photo_url: profile?.username ? `https://t.me/i/userpic/320/${profile.username}.jpg` : null,
      };
    });

    // 7. Determine current user rank
    let currentUserRank = topUsers.find((u) => u.isCurrentUser);
    if (!currentUserRank) {
      const userIndex = sortedStats.findIndex((s) => s.id === currentUserId);
      const profile = userProfileMap.get(currentUserId);
      const rawName = [profile?.firstName, profile?.lastName].filter(Boolean).join(' ') || profile?.username || ctx?.initData?.user?.first_name || 'Siz';

      if (userIndex !== -1) {
        const stat = sortedStats[userIndex];
        currentUserRank = {
          rank: userIndex + 1,
          id: currentUserId,
          name: rawName,
          username: profile?.username || ctx?.initData?.user?.username || '',
          xp: stat.xp,
          reputation: stat.reputation || 0,
          level: stat.level,
          accuracy: stat.accuracy,
          quizzesSolved: stat.quizzesSolved,
          isCurrentUser: true,
          photo_url: profile?.username ? `https://t.me/i/userpic/320/${profile.username}.jpg` : null,
        };
      } else {
        currentUserRank = {
          rank: sortedStats.length + 1,
          id: currentUserId,
          name: rawName,
          username: profile?.username || ctx?.initData?.user?.username || '',
          xp: 0,
          level: 1,
          accuracy: 0,
          quizzesSolved: 0,
          isCurrentUser: true,
          photo_url: profile?.username ? `https://t.me/i/userpic/320/${profile.username}.jpg` : null,
        };
      }
    }

    let totalUsersCount = 0;
    try {
      totalUsersCount = await db.$count(users);
    } catch {}

    return {
      timeframe,
      topUsers,
      currentUserRank,
      totalUsers: Math.max(totalUsersCount || 0, sortedStats.length),
    };
  } catch (error) {
    console.error('Fatal get_leaderboard error:', error);
    return {
      timeframe: input?.timeframe || 'all',
      topUsers: [],
      currentUserRank: null,
      totalUsers: 0,
      error: error.message,
    };
  }
}
