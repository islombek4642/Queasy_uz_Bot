// tgcloud/endpoints/get_initial_data.js
import * as sdkModule from 'sdk';
import { db } from 'sdk';
const api = sdkModule.api || sdkModule.default?.api;
import { eq, desc, and, sql } from 'sdk/db';
import { users, quizzes, questions, quizSessions } from '../schema.js';
import { CONFIG } from '../lib/constants/config.js';
import turso from '../lib/turso_client.js';
import { isUserAdmin } from '../lib/services/admin_service.js';
import { getUserXpSummary } from '../lib/services/xp_service.js';
import { checkUserSubscribed } from '../lib/services/channel_service.js';
import { getSubscriptionStatus } from '../lib/services/subscription_service.js';

export default async function (input, ctx) {
  const tgUser = ctx?.initData?.user;
  const userId = tgUser?.id ? Number(tgUser.id) : 0;

  if (!userId) {
    return {
      success: false,
      isAdmin: false,
      user: { id: 0, name: 'Guest', level: 1, xp: 0 },
      myQuizzes: [],
      stats: { totalSolved: 0, accuracy: 0, globalRank: '-' },
    };
  }

  if (CONFIG.TURSO?.ENABLED) {
    try {
      const isAdmin = isUserAdmin(userId);
      const subPromise = (!isAdmin && api && typeof api.getChatMember === 'function')
        ? Promise.race([
            checkUserSubscribed(api, userId).catch((subErr) => {
              console.warn('[get_initial_data] checkUserSubscribed skipped:', subErr.message);
              return { isSubscribed: true, missingChannels: [] };
            }),
            new Promise((resolve) => setTimeout(() => resolve({ isSubscribed: true, missingChannels: [] }), 2500)),
          ])
        : Promise.resolve({ isSubscribed: true, missingChannels: [] });

      const [initialUserRow, rawQuizzes, xpSummary, subCheck, proSub] = await Promise.all([
        turso.get('SELECT * FROM users WHERE telegram_id = ?', [userId]),
        turso.all(`
          SELECT q.id, q.title, q.description, q.time_limit, q.shuffle_options,
                 (SELECT count(*) FROM questions qst WHERE qst.quiz_id = q.id) as question_count
          FROM quizzes q
          WHERE q.owner_id = ?
          ORDER BY q.id DESC
          LIMIT 200
        `, [userId]),
        getUserXpSummary(userId).catch((xpErr) => {
          console.warn('[get_initial_data] getUserXpSummary fallback:', xpErr?.message || xpErr);
          return { xp: 0, reputation: 0, level: 1, accuracy: 0, totalSolved: 0, globalRank: '-', weeklyActivity: [], streak: null };
        }),
        subPromise.catch(() => ({ isSubscribed: true, missingChannels: [] })),
        getSubscriptionStatus(userId).catch((subErr) => {
          console.warn('[get_initial_data] getSubscriptionStatus fallback:', subErr?.message || subErr);
          return null;
        }),
      ]);

      let userRow = initialUserRow;
      if (!userRow) {
        await turso.run(
          'INSERT INTO users (telegram_id, first_name, last_name, username, lang, is_blocked, created_at, last_active_at) VALUES (?, ?, ?, ?, ?, 0, unixepoch(), unixepoch())',
          [userId, tgUser.first_name || 'Foydalanuvchi', tgUser.last_name || null, tgUser.username || null, tgUser.language_code?.toUpperCase()?.includes('RU') ? 'RU' : 'UZ']
        );
        userRow = await turso.get('SELECT * FROM users WHERE telegram_id = ?', [userId]);
      }

      const myQuizzes = (rawQuizzes || []).map(q => ({
        id: q.id,
        title: q.title,
        description: q.description || '',
        timeLimit: q.time_limit || 30,
        questionCount: Number(q.question_count || 0),
        shuffleOptions: Boolean(q.shuffle_options),
      }));

      const fullName = [userRow?.first_name, userRow?.last_name].filter(Boolean).join(' ') || tgUser?.first_name || 'Foydalanuvchi';
      const subscriptionRequired = (!subCheck?.isSubscribed && subCheck?.missingChannels?.length > 0)
        ? { missingChannels: subCheck.missingChannels }
        : null;

      return {
        isAdmin,
        subscriptionRequired,
        subscription: proSub,
        user: {
          id: userId,
          name: fullName,
          username: userRow?.username || tgUser.username,
          photo_url: tgUser?.photo_url || (userRow?.username ? `https://t.me/i/userpic/320/${userRow.username}.jpg` : null),
          level: xpSummary.level,
          xp: xpSummary.xp,
          reputation: xpSummary.reputation,
          lang: userRow?.lang || 'UZ',
          isAdmin,
        },
        myQuizzes,
        stats: {
          totalSolved: xpSummary.totalSolved,
          accuracy: xpSummary.accuracy,
          reputation: xpSummary.reputation,
          globalRank: xpSummary.globalRank,
          weeklyActivity: xpSummary.weeklyActivity,
          streak: xpSummary.streak,
        },
      };
    } catch (err) {
      console.error('[get_initial_data] Turso error (not falling back to empty local db):', err.message);
      return {
        success: false,
        error: err?.message || 'Database temporarily unavailable',
      };
    }
  }

  // 1. Fetch or ensure user
  let userRow = await db.select().from(users).where(eq(users.telegramId, userId)).get();

  if (!userRow) {
    await db.insert(users).values({
      telegramId: userId,
      firstName: tgUser.first_name || 'Foydalanuvchi',
      lastName: tgUser.last_name || null,
      username: tgUser.username || null,
      lang: tgUser.language_code?.toUpperCase()?.includes('RU') ? 'RU' : 'UZ',
    }).run();
    userRow = await db.select().from(users).where(eq(users.telegramId, userId)).get();
  }

  // 2. Fetch user quizzes
  const rawQuizzes = await db
    .select()
    .from(quizzes)
    .where(eq(quizzes.ownerId, userId))
    .orderBy(desc(quizzes.id))
    .limit(200)
    .all();

  // Parallelize user quizzes question count lookups
  const myQuizzes = await Promise.all(
    (rawQuizzes || []).map(async (q) => {
      const qCount = await db.$count(questions, eq(questions.quizId, q.id));
      return {
        id: q.id,
        title: q.title,
        description: q.description || '',
        timeLimit: q.timeLimit || 30,
        questionCount: qCount,
        shuffleOptions: Boolean(q.shuffleOptions),
      };
    })
  );

  // 3. User Statistics
  let finishedSessions = [];
  try {
    const rawSessions = await db
      .select({
        id: quizSessions.id,
        correctCount: quizSessions.correctCount,
        wrongCount: quizSessions.wrongCount,
      })
      .from(quizSessions)
      .where(and(eq(quizSessions.userId, userId), eq(quizSessions.isActive, false)))
      .limit(100)
      .all();
    finishedSessions = rawSessions || [];
  } catch (sErr) {
    console.error('[get_initial_data] session query err:', sErr?.message);
  }

  let totalCorrect = 0;
  let totalAnswered = 0;
  finishedSessions.forEach((s) => {
    totalCorrect += s.correctCount || 0;
    totalAnswered += (s.correctCount || 0) + (s.wrongCount || 0);
  });

  const accuracy = totalAnswered > 0 ? Math.round((totalCorrect / totalAnswered) * 100) : 0;
  const xp = totalCorrect * 10;
  const level = Math.floor(xp / 100) + 1;
  const fullName = [userRow?.firstName, userRow?.lastName].filter(Boolean).join(' ') || tgUser?.first_name || 'Foydalanuvchi';
  let globalRank = '-';
  if (finishedSessions.length > 0) {
    try {
      const rankRow = await db.get(
        sql`SELECT COUNT(*) as higher_count FROM (SELECT user_id, SUM(correct_count) as tc FROM quiz_sessions WHERE is_active = 0 GROUP BY user_id HAVING tc > ${totalCorrect})`
      );
      globalRank = (Number(rankRow?.higher_count) || 0) + 1;
    } catch {
      globalRank = '-';
    }
  }

  const isAdmin = isUserAdmin(userId);
  let subscriptionRequired = null;
  if (!isAdmin && api && typeof api.getChatMember === 'function') {
    try {
      const subCheck = await checkUserSubscribed(api, userId);
      if (!subCheck.isSubscribed && subCheck.missingChannels.length > 0) {
        subscriptionRequired = { missingChannels: subCheck.missingChannels };
      }
    } catch (subErr) {
      console.warn('[get_initial_data] checkUserSubscribed skipped:', subErr.message);
    }
  }

  const proSub = await getSubscriptionStatus(userId).catch(() => null);

  return {
    isAdmin,
    subscriptionRequired,
    subscription: proSub,
    user: {
      id: userId,
      name: fullName,
      username: userRow?.username || tgUser.username,
      photo_url: tgUser?.photo_url || (userRow?.username ? `https://t.me/i/userpic/320/${userRow.username}.jpg` : null),
      level,
      xp,
      lang: userRow?.lang || 'UZ',
      isAdmin,
    },
    myQuizzes,
    stats: {
      totalSolved: finishedSessions.length,
      accuracy,
      globalRank,
      weeklyActivity: [],
    },
  };
}
