// tgcloud/lib/services/admin_service.js
// Admin analytics, broadcast dispatcher, and user management

import { db } from 'sdk';
import { eq, desc, sql, and } from 'sdk/db';
import { users, quizzes, quizSessions, botSettings } from '../../schema.js';
import { getGroupsCount } from './group_service.js';
import { CONFIG } from '../constants/config.js';
import turso from '../turso_client.js';

export function isUserAdmin(userId) {
  if (!userId) return false;
  return CONFIG.ADMINS.includes(Number(userId));
}


export async function cleanupStaleSessions(timeoutSeconds = 300) {
  try {
    const cutoff = Math.floor(Date.now() / 1000) - timeoutSeconds;
    if (CONFIG.TURSO?.ENABLED) {
      try {
        await turso.run(
          'UPDATE quiz_sessions SET is_active = 0 WHERE is_active = 1 AND ((last_poll_sent_at IS NOT NULL AND last_poll_sent_at < ?) OR (last_poll_sent_at IS NULL AND started_at < ?))',
          [cutoff, cutoff]
        );
      } catch (err) {
        console.warn('[admin_service] Turso cleanupStaleSessions error:', err.message);
      }
    }
    await db
      .update(quizSessions)
      .set({ isActive: false })
      .where(
        and(
          eq(quizSessions.isActive, true),
          sql`(${quizSessions.lastPollSentAt} IS NOT NULL AND ${quizSessions.lastPollSentAt} < ${cutoff})`
        )
      )
      .run();
  } catch (err) {
    console.error('Error cleaning up stale sessions:', err);
  }
}

export async function getBotStatistics() {
  await cleanupStaleSessions(300);

  if (CONFIG.TURSO?.ENABLED) {
    try {
      const [
        usersRow,
        todayRow,
        activeGroups,
        quizzesRow,
        todayQuizzesRow,
        sessionsRow,
        botPrivateRow,
        botGroupRow,
        webappSoloRow,
        webappLiveRow,
      ] = await Promise.all([
        turso.get('SELECT count(*) as count FROM users'),
        turso.get("SELECT count(*) as count FROM users WHERE created_at >= unixepoch('now', '+5 hours', 'start of day', '-5 hours')"),
        getGroupsCount(),
        turso.get("SELECT count(*) as count FROM quizzes WHERE title NOT LIKE '[%/%:%] %'"),
        turso.get("SELECT count(*) as count FROM quizzes WHERE owner_id > 0 AND title NOT LIKE '[%/%:%] %' AND created_at >= unixepoch('now', '+5 hours', 'start of day', '-5 hours')"),
        turso.get('SELECT count(*) as count FROM quiz_sessions'),
        turso.get('SELECT count(*) as count FROM quiz_sessions WHERE is_active = 1 AND is_group = 0 AND chat_id > 0'),
        turso.get('SELECT count(*) as count FROM quiz_sessions WHERE is_active = 1 AND (is_group = 1 OR chat_id < 0)'),
        turso.get('SELECT count(*) as count FROM quiz_sessions WHERE is_active = 1 AND chat_id = 0'),
        turso.get("SELECT count(*) as count FROM live_rooms WHERE status = 'in_progress' AND created_at > unixepoch() - 7200"),
      ]);

      const botPrivate = Number(botPrivateRow?.count || 0);
      const botGroup = Number(botGroupRow?.count || 0);
      const webappSolo = Number(webappSoloRow?.count || 0);
      const webappLive = Number(webappLiveRow?.count || 0);
      const activeTotal = botPrivate + botGroup + webappSolo + webappLive;

      return {
        totalUsers: Number(usersRow?.count || 0),
        todayUsers: Number(todayRow?.count || 0),
        activeGroups: Number(activeGroups || 0),
        totalQuizzes: Number(quizzesRow?.count || 0),
        todayQuizzes: Number(todayQuizzesRow?.count || 0),
        totalSessions: Number(sessionsRow?.count || 0),
        activeTotalSessions: activeTotal,
        botPrivateSessions: botPrivate,
        botGroupSessions: botGroup,
        webappSoloSessions: webappSolo,
        webappLiveSessions: webappLive,
        activeGroupSessions: botGroup,
        activePrivateSessions: botPrivate,
      };
    } catch (err) {
      console.warn('[admin_service] Turso getBotStatistics fallback to local db:', err.message);
    }
  }

  const [
    totalUsers,
    todayUsers,
    activeGroups,
    totalQuizzes,
    todayQuizzes,
    totalSessions,
    botPrivateSessions,
    botGroupSessions,
    webappSoloSessions,
  ] = await Promise.all([
    db.$count(users),
    db.$count(users, sql`${users.createdAt} >= unixepoch('now', '+5 hours', 'start of day', '-5 hours')`),
    getGroupsCount(),
    db.$count(quizzes, sql`${quizzes.title} NOT LIKE '[%/%:%] %'`),
    db.$count(quizzes, sql`${quizzes.ownerId} > 0 AND ${quizzes.title} NOT LIKE '[%/%:%] %' AND ${quizzes.createdAt} >= unixepoch('now', '+5 hours', 'start of day', '-5 hours')`),
    db.$count(quizSessions),
    db.$count(quizSessions, and(eq(quizSessions.isActive, true), eq(quizSessions.isGroup, false), sql`${quizSessions.chatId} > 0`)),
    db.$count(quizSessions, and(eq(quizSessions.isActive, true), sql`(${quizSessions.isGroup} = 1 OR ${quizSessions.chatId} < 0)`)),
    db.$count(quizSessions, and(eq(quizSessions.isActive, true), eq(quizSessions.chatId, 0))),
  ]);

  const webappLiveSessions = 0;
  const activeTotalSessions = botPrivateSessions + botGroupSessions + webappSoloSessions + webappLiveSessions;

  return {
    totalUsers,
    todayUsers,
    activeGroups,
    totalQuizzes,
    todayQuizzes,
    totalSessions,
    activeTotalSessions,
    botPrivateSessions,
    botGroupSessions,
    webappSoloSessions,
    webappLiveSessions,
    activeGroupSessions: botGroupSessions,
    activePrivateSessions: botPrivateSessions,
  };
}

const USER_SEARCH_WHERE =
  "(LOWER(COALESCE(first_name, '')) LIKE ? OR LOWER(COALESCE(last_name, '')) LIKE ? OR LOWER(COALESCE(username, '')) LIKE ? OR CAST(telegram_id AS TEXT) LIKE ?)";

const TASHKENT_OFFSET_MS = 5 * 3600 * 1000;

function buildUserSearchQuery(search) {
  const trimmed = String(search || '').trim();
  if (!trimmed) return { trimmed: '', params: [] };
  const pattern = `%${trimmed.toLowerCase()}%`;
  return { trimmed, params: [pattern, pattern, pattern, pattern] };
}

function matchesUserSearch(user, trimmedSearch) {
  const needle = trimmedSearch.toLowerCase();
  return (
    (user.firstName || '').toLowerCase().includes(needle) ||
    (user.lastName || '').toLowerCase().includes(needle) ||
    (user.username || '').toLowerCase().includes(needle) ||
    String(user.telegramId ?? '').toLowerCase().includes(needle)
  );
}

function toTashkentDateParts(ms) {
  const d = new Date(ms + TASHKENT_OFFSET_MS);
  const year = d.getUTCFullYear();
  const monthIndex = d.getUTCMonth();
  const dayNum = d.getUTCDate();
  const m = String(monthIndex + 1).padStart(2, '0');
  const day = String(dayNum).padStart(2, '0');
  return {
    year,
    monthIndex,
    dayNum,
    dateKey: `${year}-${m}-${day}`,
    label: `${day}.${m}`,
  };
}

function toUnixSeconds(val) {
  if (val instanceof Date) return Math.floor(val.getTime() / 1000);
  const n = Number(val);
  return Number.isFinite(n) && n > 0 ? n : null;
}

/**
 * Returns daily newUsers & sessions counts for the last `days` days (oldest to newest, UTC+5).
 */
export async function getAdminWeeklyTrends(days = 7) {
  const safeDays = Math.max(1, Math.floor(Number(days) || 7));
  const nowParts = toTashkentDateParts(Date.now());
  const bucketMap = new Map();

  for (let i = safeDays - 1; i >= 0; i--) {
    const d = new Date(Date.UTC(nowParts.year, nowParts.monthIndex, nowParts.dayNum - i));
    const y = d.getUTCFullYear();
    const m = String(d.getUTCMonth() + 1).padStart(2, '0');
    const day = String(d.getUTCDate()).padStart(2, '0');
    const dateKey = `${y}-${m}-${day}`;
    bucketMap.set(dateKey, {
      dateKey,
      label: `${day}.${m}`,
      newUsers: 0,
      sessions: 0,
      quizzes: 0,
    });
  }

  const oldestTashkentMidnightUtcMs =
    Date.UTC(nowParts.year, nowParts.monthIndex, nowParts.dayNum - (safeDays - 1)) - TASHKENT_OFFSET_MS;
  const cutoffSec = Math.floor(oldestTashkentMidnightUtcMs / 1000);

  let userRows = [];
  let sessionRows = [];
  let quizRows = [];
  let fetchedFromTurso = false;

  if (CONFIG.TURSO?.ENABLED) {
    try {
      [userRows, sessionRows, quizRows] = await Promise.all([
        turso.all('SELECT created_at as createdAt FROM users WHERE created_at >= ?', [cutoffSec]),
        turso.all('SELECT started_at as startedAt FROM quiz_sessions WHERE started_at >= ?', [cutoffSec]),
        turso.all("SELECT created_at as createdAt FROM quizzes WHERE owner_id > 0 AND title NOT LIKE '[%/%:%] %' AND created_at >= ?", [cutoffSec]),
      ]);
      fetchedFromTurso = true;
    } catch (err) {
      console.warn('[admin_service] Turso getAdminWeeklyTrends fallback to local db:', err.message);
    }
  }

  if (!fetchedFromTurso) {
    [userRows, sessionRows, quizRows] = await Promise.all([
      db.select({ createdAt: users.createdAt }).from(users).where(sql`${users.createdAt} >= ${cutoffSec}`).all(),
      db.select({ startedAt: quizSessions.startedAt }).from(quizSessions).where(sql`${quizSessions.startedAt} >= ${cutoffSec}`).all(),
      db.select({ createdAt: quizzes.createdAt }).from(quizzes).where(sql`${quizzes.ownerId} > 0 AND ${quizzes.createdAt} >= ${cutoffSec}`).all(),
    ]);
  }

  for (const row of userRows || []) {
    const sec = toUnixSeconds(row?.createdAt);
    if (!sec) continue;
    const { dateKey } = toTashkentDateParts(sec * 1000);
    const bucket = bucketMap.get(dateKey);
    if (bucket) bucket.newUsers += 1;
  }

  for (const row of sessionRows || []) {
    const sec = toUnixSeconds(row?.startedAt);
    if (!sec) continue;
    const { dateKey } = toTashkentDateParts(sec * 1000);
    const bucket = bucketMap.get(dateKey);
    if (bucket) bucket.sessions += 1;
  }

  for (const row of quizRows || []) {
    const sec = toUnixSeconds(row?.createdAt);
    if (!sec) continue;
    const { dateKey } = toTashkentDateParts(sec * 1000);
    const bucket = bucketMap.get(dateKey);
    if (bucket) bucket.quizzes += 1;
  }

  return Array.from(bucketMap.values());
}

/**
 * Returns top quiz creators ranked by total quizzes created.
 */
export async function getTopQuizCreators(limit = 5) {
  const safeLimit = Math.max(1, Math.min(20, Number(limit) || 5));

  if (CONFIG.TURSO?.ENABLED) {
    try {
      const rows = await turso.all(
        `SELECT
          q.owner_id as telegramId,
          u.first_name as firstName,
          u.last_name as lastName,
          u.username as username,
          COUNT(q.id) as quizCount,
          MAX(q.created_at) as lastQuizAt
        FROM quizzes q
        LEFT JOIN users u ON u.telegram_id = q.owner_id
        WHERE q.owner_id > 0 AND q.title NOT LIKE '[%/%:%] %'
        GROUP BY q.owner_id
        ORDER BY quizCount DESC, lastQuizAt DESC
        LIMIT ?`,
        [safeLimit]
      );
      return (rows || []).map((r) => ({
        telegramId: Number(r.telegramId),
        firstName: r.firstName || null,
        lastName: r.lastName || null,
        username: r.username || null,
        quizCount: Number(r.quizCount || 0),
        lastQuizAt: r.lastQuizAt ? Number(r.lastQuizAt) : null,
      }));
    } catch (err) {
      console.warn('[admin_service] Turso getTopQuizCreators fallback to local db:', err.message);
    }
  }

  const allQuizzes = await db
    .select({ ownerId: quizzes.ownerId, createdAt: quizzes.createdAt })
    .from(quizzes)
    .all();
  const counts = new Map();
  for (const q of allQuizzes || []) {
    const oid = Number(q.ownerId);
    if (!Number.isFinite(oid) || oid <= 0) continue;
    const sec = toUnixSeconds(q.createdAt) || 0;
    const prev = counts.get(oid) || { quizCount: 0, lastQuizAt: 0 };
    counts.set(oid, {
      quizCount: prev.quizCount + 1,
      lastQuizAt: Math.max(prev.lastQuizAt, sec),
    });
  }
  const sorted = Array.from(counts.entries())
    .sort((a, b) => b[1].quizCount - a[1].quizCount || b[1].lastQuizAt - a[1].lastQuizAt)
    .slice(0, safeLimit);

  const allUsers = await db
    .select({
      telegramId: users.telegramId,
      firstName: users.firstName,
      lastName: users.lastName,
      username: users.username,
    })
    .from(users)
    .all();
  const userMap = new Map((allUsers || []).map((u) => [Number(u.telegramId), u]));

  return sorted.map(([telegramId, meta]) => {
    const u = userMap.get(telegramId);
    return {
      telegramId,
      firstName: u?.firstName || null,
      lastName: u?.lastName || null,
      username: u?.username || null,
      quizCount: meta.quizCount,
      lastQuizAt: meta.lastQuizAt || null,
    };
  });
}

/**
 * Returns quizzes created by a specific user for admin inspection.
 */
export async function getUserQuizzesForAdmin(userId, limit = 30) {
  const uid = Number(userId);
  if (!Number.isInteger(uid) || uid <= 0) return [];
  const safeLimit = Math.max(1, Math.min(100, Number(limit) || 30));

  if (CONFIG.TURSO?.ENABLED) {
    try {
      const rows = await turso.all(
        `SELECT
          q.id,
          q.title,
          q.time_limit as timeLimit,
          q.created_at as createdAt,
          (SELECT COUNT(*) FROM questions qst WHERE qst.quiz_id = q.id) as questionCount
        FROM quizzes q
        WHERE q.owner_id = ?
        ORDER BY q.id DESC
        LIMIT ?`,
        [uid, safeLimit]
      );
      return (rows || []).map((r) => ({
        id: Number(r.id),
        title: String(r.title || ''),
        timeLimit: Number(r.timeLimit || 30),
        questionCount: Number(r.questionCount || 0),
        createdAt: r.createdAt ? Number(r.createdAt) : null,
      }));
    } catch (err) {
      console.warn('[admin_service] Turso getUserQuizzesForAdmin fallback to local db:', err.message);
    }
  }

  const rows = await db
    .select({ id: quizzes.id, title: quizzes.title, createdAt: quizzes.createdAt })
    .from(quizzes)
    .where(eq(quizzes.ownerId, uid))
    .orderBy(desc(quizzes.id))
    .limit(safeLimit)
    .all();

  return (rows || []).map((r) => ({
    id: Number(r.id),
    title: String(r.title || ''),
    questionCount: 0,
    createdAt: toUnixSeconds(r.createdAt),
  }));
}

export async function getUserDetailForAdmin(userId) {
  const uid = Number(userId);
  if (!Number.isInteger(uid) || uid <= 0) return null;

  if (CONFIG.TURSO?.ENABLED) {
    try {
      const row = await turso.get(
        `SELECT
          u.telegram_id as telegramId,
          u.first_name as firstName,
          u.last_name as lastName,
          u.username,
          u.lang,
          u.xp,
          u.is_blocked as isBlocked,
          u.created_at as createdAt,
          (SELECT COUNT(*) FROM quizzes q WHERE q.owner_id = u.telegram_id) as quizCount,
          (SELECT COUNT(*) FROM quiz_sessions qs WHERE qs.user_id = u.telegram_id) as sessionsCount
        FROM users u
        WHERE u.telegram_id = ?`,
        [uid]
      );
      if (row) {
        return {
          telegramId: Number(row.telegramId),
          firstName: row.firstName || null,
          lastName: row.lastName || null,
          username: row.username || null,
          lang: String(row.lang || 'UZ').toUpperCase(),
          xp: Number(row.xp || 0),
          isBlocked: Boolean(Number(row.isBlocked)),
          createdAt: row.createdAt ? Number(row.createdAt) : null,
          quizCount: Number(row.quizCount || 0),
          sessionsCount: Number(row.sessionsCount || 0),
        };
      }
    } catch (err) {
      console.warn('[admin_service] getUserDetailForAdmin error:', err?.message || err);
    }
  }
  return null;
}

export async function listUsers(page = 0, pageSize = CONFIG.PAGINATION.USERS, search = '', sortBy = 'recent') {
  const safePage = Math.max(0, Number(page) || 0);
  const actualPageSize = pageSize > 0 ? pageSize : (CONFIG.PAGINATION.USERS || 20);
  const offset = safePage * actualPageSize;
  const { trimmed, params } = buildUserSearchQuery(search);
  const sortByQuizzes = sortBy === 'quizzes';

  if (CONFIG.TURSO?.ENABLED) {
    try {
      const whereClause = trimmed ? `WHERE ${USER_SEARCH_WHERE}` : '';
      const orderClause = sortByQuizzes
        ? 'ORDER BY quizCount DESC, u.created_at DESC, u.telegram_id DESC'
        : 'ORDER BY u.created_at DESC, u.telegram_id DESC';
      const list = await turso.all(
        `SELECT
          u.telegram_id as telegramId,
          u.first_name as firstName,
          u.last_name as lastName,
          u.username,
          u.is_blocked as isBlocked,
          u.created_at as createdAt,
          COALESCE(qc.cnt, 0) as quizCount
        FROM users u
        LEFT JOIN (SELECT owner_id, COUNT(*) as cnt FROM quizzes GROUP BY owner_id) qc
          ON qc.owner_id = u.telegram_id
        ${whereClause.replace(/\b(first_name|last_name|username|telegram_id)\b/g, 'u.$1')}
        ${orderClause}
        LIMIT ? OFFSET ?`,
        [...params, actualPageSize, offset]
      );
      return (list || []).map((u) => ({
        ...u,
        isBlocked: Boolean(u.isBlocked),
        quizCount: Number(u.quizCount || 0),
      }));
    } catch (err) {
      console.warn('[admin_service] Turso listUsers fallback to local db:', err.message);
    }
  }

  const [allUsers, allQuizzes] = await Promise.all([
    db
      .select({
        telegramId: users.telegramId,
        firstName: users.firstName,
        lastName: users.lastName,
        username: users.username,
        isBlocked: users.isBlocked,
        createdAt: users.createdAt,
      })
      .from(users)
      .orderBy(desc(users.createdAt), desc(users.telegramId))
      .all(),
    db.select({ ownerId: quizzes.ownerId }).from(quizzes).all(),
  ]);

  const quizCountMap = new Map();
  for (const q of allQuizzes || []) {
    const oid = Number(q.ownerId);
    if (!Number.isFinite(oid) || oid <= 0) continue;
    quizCountMap.set(oid, (quizCountMap.get(oid) || 0) + 1);
  }

  let rows = (allUsers || []).map((u) => ({
    ...u,
    quizCount: quizCountMap.get(Number(u.telegramId)) || 0,
  }));

  if (trimmed) {
    rows = rows.filter((u) => matchesUserSearch(u, trimmed));
  }

  if (sortByQuizzes) {
    rows.sort((a, b) => b.quizCount - a.quizCount);
  }

  return rows.slice(offset, offset + actualPageSize);
}

export async function getUsersCount(search = '') {
  const { trimmed, params } = buildUserSearchQuery(search);

  if (CONFIG.TURSO?.ENABLED) {
    try {
      const whereClause = trimmed ? `WHERE ${USER_SEARCH_WHERE}` : '';
      const row = await turso.get(`SELECT count(*) as count FROM users ${whereClause}`, params);
      return Number(row?.count || 0);
    } catch (err) {
      console.warn('[admin_service] Turso getUsersCount fallback to local db:', err.message);
    }
  }

  if (trimmed) {
    const allRows = await db
      .select({
        telegramId: users.telegramId,
        firstName: users.firstName,
        lastName: users.lastName,
        username: users.username,
      })
      .from(users)
      .all();
    return allRows.filter((u) => matchesUserSearch(u, trimmed)).length;
  }

  return await db.$count(users);
}

export async function setUserBlocked(userId, isBlocked = true) {
  const uid = Number(userId);

  if (CONFIG.TURSO?.ENABLED) {
    try {
      await turso.run('UPDATE users SET is_blocked = ? WHERE telegram_id = ?', [isBlocked ? 1 : 0, uid]);
      return;
    } catch (err) {
      console.warn('[admin_service] Turso setUserBlocked fallback to local db:', err.message);
    }
  }

  await db
    .update(users)
    .set({ isBlocked })
    .where(eq(users.telegramId, uid))
    .run();
}


export async function broadcastMessage(api, payload) {
  let allUsers = [];

  if (CONFIG.TURSO?.ENABLED) {
    try {
      allUsers = await turso.all('SELECT DISTINCT telegram_id as id FROM users WHERE is_blocked = 0 AND telegram_id > 1000');
    } catch (err) {
      console.warn('[admin_service] Turso broadcastMessage fallback to local db:', err.message);
      allUsers = [];
    }
  }

  if (!allUsers || allUsers.length === 0) {
    allUsers = await db
      .select({ id: users.telegramId })
      .from(users)
      .where(eq(users.isBlocked, false))
      .all();
  }

  let success = 0;
  let fail = 0;
  const isCopy = typeof payload === 'object' && payload.fromChatId && payload.messageId;

  // Process in concurrent batches of 10 for ultra-fast and reliable delivery within webhook timeout
  const BATCH_SIZE = 10;
  for (let i = 0; i < allUsers.length; i += BATCH_SIZE) {
    const chunk = allUsers.slice(i, i + BATCH_SIZE);
    const results = await Promise.allSettled(
      chunk.map(async (u) => {
        try {
          if (isCopy) {
            await api.copyMessage({
              chat_id: u.id,
              from_chat_id: payload.fromChatId,
              message_id: payload.messageId,
            });
          } else {
            await api.sendMessage({
              chat_id: u.id,
              text: String(payload),
              parse_mode: 'HTML',
            });
          }
          return { ok: true, id: u.id };
        } catch (err) {
          const errMsg = String(err?.message || err);
          if (err?.code === 403 || errMsg.includes('blocked') || errMsg.includes('deactivated')) {
            try {
              await setUserBlocked(u.id, true);
            } catch {}
          }
          return { ok: false, id: u.id, error: errMsg };
        }
      })
    );

    for (const res of results) {
      if (res.status === 'fulfilled' && res.value.ok) {
        success++;
      } else {
        fail++;
      }
    }
  }

  return { success, fail, total: allUsers.length };
}

export async function getMediaChannel() {
  if (CONFIG.TURSO?.ENABLED) {
    try {
      const idRow = await turso.get('SELECT value FROM bot_settings WHERE key = ?', ['media_channel_id']);
      const titleRow = await turso.get('SELECT value FROM bot_settings WHERE key = ?', ['media_channel_title']);
      if (!idRow || !idRow.value || idRow.value === '[object Object]') return null;
      return {
        channelId: idRow.value,
        title: titleRow && titleRow.value !== '[object Object]' ? titleRow.value : '',
      };
    } catch (err) {
      console.warn('[admin_service] Turso getMediaChannel fallback to local db:', err.message);
    }
  }

  try {
    const idRow = await db.select().from(botSettings).where(eq(botSettings.key, 'media_channel_id')).get();
    const titleRow = await db.select().from(botSettings).where(eq(botSettings.key, 'media_channel_title')).get();
    if (!idRow || !idRow.value || idRow.value === '[object Object]') return null;
    return {
      channelId: idRow.value,
      title: titleRow && titleRow.value !== '[object Object]' ? titleRow.value : '',
    };
  } catch (err) {
    console.error('Error fetching media channel setting:', err);
    return null;
  }
}

export async function setMediaChannel(channelIdOrObj, titleParam = '') {
  let channelId = channelIdOrObj;
  let title = titleParam;

  if (typeof channelIdOrObj === 'object' && channelIdOrObj !== null) {
    channelId = channelIdOrObj.channelId || channelIdOrObj.id;
    title = channelIdOrObj.title || '';
  }

  if (CONFIG.TURSO?.ENABLED) {
    try {
      await turso.run(
        'INSERT OR REPLACE INTO bot_settings (key, value, updated_at) VALUES (?, ?, unixepoch())',
        ['media_channel_id', String(channelId)]
      );
      await turso.run(
        'INSERT OR REPLACE INTO bot_settings (key, value, updated_at) VALUES (?, ?, unixepoch())',
        ['media_channel_title', String(title || '')]
      );
      return true;
    } catch (err) {
      console.warn('[admin_service] Turso setMediaChannel fallback to local db:', err.message);
    }
  }

  try {
    await db
      .insert(botSettings)
      .values({ key: 'media_channel_id', value: String(channelId) })
      .onConflictDoUpdate({
        target: botSettings.key,
        set: { value: String(channelId) },
      })
      .run();

    await db
      .insert(botSettings)
      .values({ key: 'media_channel_title', value: String(title || '') })
      .onConflictDoUpdate({
        target: botSettings.key,
        set: { value: String(title || '') },
      })
      .run();

    return true;
  } catch (err) {
    console.error('Error setting media channel setting:', err);
    return false;
  }
}

export async function removeMediaChannel() {
  if (CONFIG.TURSO?.ENABLED) {
    try {
      await turso.run('DELETE FROM bot_settings WHERE key = ?', ['media_channel_id']);
      await turso.run('DELETE FROM bot_settings WHERE key = ?', ['media_channel_title']);
      return true;
    } catch (err) {
      console.warn('[admin_service] Turso removeMediaChannel fallback to local db:', err.message);
    }
  }

  try {
    await db.delete(botSettings).where(eq(botSettings.key, 'media_channel_id')).run();
    await db.delete(botSettings).where(eq(botSettings.key, 'media_channel_title')).run();
    return true;
  } catch (err) {
    console.error('Error removing media channel setting:', err);
    return false;
  }
}

export async function getActiveSessionsByCategory(category = 'botGroup') {
  const cat = String(category || 'botGroup');
  if (!CONFIG.TURSO?.ENABLED) return [];

  await cleanupStaleSessions(300);

  const formatUserLabel = (r) => {
    const full = [r.firstName, r.lastName].filter(Boolean).join(' ').trim();
    if (full) return full;
    if (r.username) return `@${r.username}`;
    return r.userId ? `ID: ${r.userId}` : 'Foydalanuvchi';
  };

  try {
    if (cat === 'webappLive') {
      const rows = await turso.all(
        `SELECT lr.id, lr.room_code as roomCode, lr.host_id as userId, lr.created_at as startedAt,
                q.title as quizTitle, u.first_name as firstName, u.last_name as lastName, u.username,
                (SELECT count(*) FROM room_players rp WHERE rp.room_code = lr.room_code) as playersCount
         FROM live_rooms lr
         LEFT JOIN quizzes q ON q.id = lr.quiz_id
         LEFT JOIN users u ON u.telegram_id = lr.host_id
         WHERE lr.status = 'in_progress' AND lr.created_at > unixepoch() - 7200
         ORDER BY lr.id DESC
         LIMIT 50`
      );
      return (rows || []).map((r) => ({
        id: Number(r.id),
        title: r.quizTitle || `Xona #${r.roomCode}`,
        subtitle: `${formatUserLabel(r)} • ${Number(r.playersCount || 1)} ta o'yinchi`,
        username: r.username || null,
        userId: Number(r.userId || 0),
        startedAt: Number(r.startedAt || 0),
      }));
    }

    let whereClause = 'qs.is_active = 1 AND (qs.is_group = 1 OR qs.chat_id < 0)';
    if (cat === 'botPrivate') {
      whereClause = 'qs.is_active = 1 AND qs.is_group = 0 AND qs.chat_id > 0';
    } else if (cat === 'webappSolo') {
      whereClause = 'qs.is_active = 1 AND qs.chat_id = 0';
    }

    const rows = await turso.all(
      `SELECT qs.id, qs.chat_id as chatId, qs.user_id as userId, qs.started_at as startedAt,
              g.title as groupTitle, q.title as quizTitle,
              u.first_name as firstName, u.last_name as lastName, u.username
       FROM quiz_sessions qs
       LEFT JOIN [groups] g ON g.group_id = qs.chat_id
       LEFT JOIN quizzes q ON q.id = qs.quiz_id
       LEFT JOIN users u ON u.telegram_id = qs.user_id
       WHERE ${whereClause}
       ORDER BY qs.id DESC
       LIMIT 50`
    );

    return (rows || []).map((r) => {
      const isGroupRow = cat === 'botGroup';
      const userLabel = formatUserLabel(r);
      const quizName = r.quizTitle || 'Test';
      return {
        id: Number(r.id),
        title: isGroupRow ? (r.groupTitle || `Guruh ${r.chatId}`) : userLabel,
        subtitle: isGroupRow ? `${quizName} • ${userLabel}` : quizName,
        username: r.username || null,
        userId: Number(r.userId || 0),
        startedAt: Number(r.startedAt || 0),
      };
    });
  } catch (err) {
    console.warn('[admin_service] getActiveSessionsByCategory error:', err?.message || err);
    return [];
  }
}

export default {
  isUserAdmin,
  cleanupStaleSessions,
  getBotStatistics,
  getActiveSessionsByCategory,
  getAdminWeeklyTrends,
  listUsers,
  getUsersCount,
  setUserBlocked,
  broadcastMessage,
  getMediaChannel,
  setMediaChannel,
  removeMediaChannel,
};
