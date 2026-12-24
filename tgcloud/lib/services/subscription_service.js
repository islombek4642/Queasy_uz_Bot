// tgcloud/lib/services/subscription_service.js
// Unified Pro Subscription, Free Limits (3 initial + 1/day), AI Quota, Promo Codes & Dev/Prod Rollout Flag
import { CONFIG } from '../constants/config.js';
import turso from '../turso_client.js';
import { isUserAdmin } from './admin_service.js';

let _schemaEnsured = false;

export function getTashkentDateKey(nowMs = Date.now()) {
  return new Date(nowMs + 5 * 3600 * 1000).toISOString().slice(0, 10);
}

export async function ensureSubscriptionSchema() {
  if (_schemaEnsured || !CONFIG.TURSO?.ENABLED) return;

  const alterColumns = [
    'ALTER TABLE users ADD COLUMN subscription_started_at INTEGER DEFAULT 0',
    'ALTER TABLE users ADD COLUMN subscription_expires_at INTEGER DEFAULT 0',
    'ALTER TABLE users ADD COLUMN ai_quota_remaining INTEGER DEFAULT 0',
    `ALTER TABLE users ADD COLUMN free_quizzes_remaining INTEGER DEFAULT ${CONFIG.SUBSCRIPTION.FREE_INITIAL}`,
  ];
  for (const sql of alterColumns) {
    try {
      await turso.run(sql);
    } catch {
      // Column already exists
    }
  }

  await turso.run(`
    CREATE TABLE IF NOT EXISTS daily_free_usage (
      user_id INTEGER NOT NULL,
      date_key TEXT NOT NULL,
      used_count INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (user_id, date_key)
    )
  `);

  await turso.run(`
    CREATE TABLE IF NOT EXISTS payment_bills (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      tier_days INTEGER NOT NULL,
      ai_quota INTEGER NOT NULL,
      amount_minor INTEGER NOT NULL,
      external_reference TEXT NOT NULL UNIQUE,
      bill_id TEXT,
      payment_url TEXT,
      status TEXT NOT NULL DEFAULT 'pending',
      notified INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL DEFAULT (unixepoch()),
      paid_at INTEGER
    )
  `);
  await turso.run('CREATE INDEX IF NOT EXISTS idx_payment_bills_user ON payment_bills (user_id, created_at DESC)');
  await turso.run('CREATE INDEX IF NOT EXISTS idx_payment_bills_status ON payment_bills (status, created_at DESC)');

  await turso.run(`
    CREATE TABLE IF NOT EXISTS promo_codes (
      code TEXT PRIMARY KEY,
      days INTEGER NOT NULL,
      ai_quota INTEGER NOT NULL DEFAULT 1,
      max_uses INTEGER NOT NULL DEFAULT 1,
      used_count INTEGER NOT NULL DEFAULT 0,
      expires_at INTEGER,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at INTEGER NOT NULL DEFAULT (unixepoch())
    )
  `);

  await turso.run(`
    CREATE TABLE IF NOT EXISTS promo_redemptions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT NOT NULL,
      user_id INTEGER NOT NULL,
      redeemed_at INTEGER NOT NULL DEFAULT (unixepoch()),
      UNIQUE (code, user_id)
    )
  `);

  _schemaEnsured = true;
}

export async function getSettingValue(key, fallback = null) {
  if (!CONFIG.TURSO?.ENABLED) return fallback;
  try {
    const row = await turso.get('SELECT value FROM bot_settings WHERE key = ?', [key]);
    return row?.value !== undefined && row?.value !== null ? row.value : fallback;
  } catch {
    return fallback;
  }
}

let _rolloutCache = null; // { value, expiresAt }
let _tiersCache = null; // { value, expiresAt }
const _subStatusCache = new Map(); // uid -> { value, expiresAt }
const SUB_SETTINGS_CACHE_TTL_MS = 15000;
const SUB_STATUS_CACHE_TTL_MS = 20000;

export function invalidateSubscriptionCache(userId = null) {
  if (userId) {
    _subStatusCache.delete(Number(userId));
  } else {
    _subStatusCache.clear();
  }
}

export async function setSettingValue(key, value) {
  if (!CONFIG.TURSO?.ENABLED) return;
  await turso.run(
    'INSERT INTO bot_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
    [key, String(value)]
  );
  if (key === 'subscription_rollout_mode') {
    _rolloutCache = null;
    _subStatusCache.clear();
  }
  if (key.startsWith('sub_')) _tiersCache = null;
}

export async function getRolloutMode() {
  const now = Date.now();
  if (_rolloutCache && _rolloutCache.expiresAt > now) {
    return _rolloutCache.value;
  }
  const mode = await getSettingValue('subscription_rollout_mode', CONFIG.SUBSCRIPTION.DEFAULT_ROLLOUT_MODE);
  const clean = mode === 'public' ? 'public' : 'admin_only';
  _rolloutCache = { value: clean, expiresAt: now + SUB_SETTINGS_CACHE_TTL_MS };
  return clean;
}

export async function setRolloutMode(mode) {
  const clean = mode === 'public' ? 'public' : 'admin_only';
  _rolloutCache = { value: clean, expiresAt: Date.now() + SUB_SETTINGS_CACHE_TTL_MS };
  _subStatusCache.clear();
  await setSettingValue('subscription_rollout_mode', clean);
  _rolloutCache = { value: clean, expiresAt: Date.now() + SUB_SETTINGS_CACHE_TTL_MS };
  return clean;
}

export async function isSubscriptionEnforcedForUser(userId) {
  const uid = Number(userId || 0);
  if (!uid) return false;
  const mode = await getRolloutMode();
  if (mode === 'admin_only') {
    return isUserAdmin(uid);
  }
  return !isUserAdmin(uid);
}

export async function getSubscriptionTiers() {
  const now = Date.now();
  if (_tiersCache && _tiersCache.expiresAt > now) {
    return _tiersCache.value;
  }
  const tiers = { ...CONFIG.SUBSCRIPTION.TIERS };
  const map = {};
  if (CONFIG.TURSO?.ENABLED) {
    try {
      const rows = await turso.all(
        "SELECT key, value FROM bot_settings WHERE key IN ('sub_1d_price_uzs','sub_1d_ai_quota','sub_3d_price_uzs','sub_3d_ai_quota','sub_7d_price_uzs','sub_7d_ai_quota')"
      );
      for (const r of rows || []) {
        if (r?.key) map[r.key] = r.value;
      }
    } catch {}
  }
  for (const days of [1, 3, 7]) {
    const p = map[`sub_${days}d_price_uzs`] ?? null;
    const q = map[`sub_${days}d_ai_quota`] ?? null;
    tiers[days] = {
      ...tiers[days],
      priceUzs: p !== null && Number(p) >= 1000 ? Number(p) : tiers[days].priceUzs,
      aiQuota: q !== null && Number(q) >= 0 ? Number(q) : tiers[days].aiQuota,
    };
  }
  _tiersCache = { value: tiers, expiresAt: now + SUB_SETTINGS_CACHE_TTL_MS };
  return tiers;
}

export async function getSubscriptionStatus(userId) {
  const uid = Number(userId || 0);

  if (!uid || !CONFIG.TURSO?.ENABLED) {
    const rolloutMode = await getRolloutMode();
    const enforced = uid ? (rolloutMode === 'admin_only' ? isUserAdmin(uid) : !isUserAdmin(uid)) : false;
    return {
      enforced,
      rolloutMode,
      isActive: false,
      startedAt: 0,
      expiresAt: 0,
      remainingSeconds: 0,
      aiQuotaRemaining: 0,
      freeRemaining: CONFIG.SUBSCRIPTION.FREE_INITIAL,
      dailyRemaining: CONFIG.SUBSCRIPTION.FREE_DAILY,
      dailyUsed: 0,
      dailyLimit: CONFIG.SUBSCRIPTION.FREE_DAILY,
    };
  }

  const nowMs = Date.now();
  const cachedSub = _subStatusCache.get(uid);
  if (cachedSub && cachedSub.expiresAt > nowMs) {
    const base = cachedSub.value;
    const nowSec = Math.floor(nowMs / 1000);
    const isActive = base.expiresAt > nowSec;
    return {
      ...base,
      isActive,
      startedAt: isActive ? base.startedAt : 0,
      remainingSeconds: isActive ? Math.max(0, base.expiresAt - nowSec) : 0,
      aiQuotaRemaining: isActive ? base.aiQuotaRemaining : 0,
    };
  }

  const nowSec = Math.floor(nowMs / 1000);
  const dateKey = getTashkentDateKey();

  const fetchUserAndDaily = async () => {
    const [mode, batchRes] = await Promise.all([
      getRolloutMode(),
      turso.batch([
        {
          sql: 'SELECT subscription_started_at as startedAt, subscription_expires_at as exp, ai_quota_remaining as aiq, free_quizzes_remaining as freeRem FROM users WHERE telegram_id = ?',
          params: [uid],
        },
        {
          sql: 'SELECT used_count as cnt FROM daily_free_usage WHERE user_id = ? AND date_key = ?',
          params: [uid, dateKey],
        },
      ]),
    ]);
    return [
      mode,
      batchRes?.[0]?.rows?.[0] || null,
      batchRes?.[1]?.rows?.[0] || null,
    ];
  };

  let rolloutMode, row, dailyRow;
  try {
    [rolloutMode, row, dailyRow] = await fetchUserAndDaily();
  } catch (err) {
    if (/no such (column|table)/i.test(String(err?.message || ''))) {
      await ensureSubscriptionSchema();
      [rolloutMode, row, dailyRow] = await fetchUserAndDaily();
    } else {
      throw err;
    }
  }

  const enforced = rolloutMode === 'admin_only' ? isUserAdmin(uid) : !isUserAdmin(uid);
  const startedAt = Number(row?.startedAt || 0);
  const expiresAt = Number(row?.exp || 0);
  const isActive = expiresAt > nowSec;
  const remainingSeconds = isActive ? Math.max(0, expiresAt - nowSec) : 0;
  const aiQuotaRemaining = isActive ? Math.max(0, Number(row?.aiq || 0)) : 0;
  const freeRemaining = row?.freeRem !== null && row?.freeRem !== undefined
    ? Math.max(0, Number(row.freeRem))
    : CONFIG.SUBSCRIPTION.FREE_INITIAL;

  const dailyUsed = Math.max(0, Number(dailyRow?.cnt || 0));
  const dailyLimit = CONFIG.SUBSCRIPTION.FREE_DAILY;
  const dailyRemaining = Math.max(0, dailyLimit - dailyUsed);

  const result = {
    enforced,
    rolloutMode,
    isActive,
    startedAt: isActive ? startedAt : 0,
    expiresAt,
    remainingSeconds,
    aiQuotaRemaining,
    freeRemaining,
    dailyRemaining,
    dailyUsed,
    dailyLimit,
  };
  _subStatusCache.set(uid, { value: result, expiresAt: Date.now() + SUB_STATUS_CACHE_TTL_MS });
  return result;
}

/**
 * Checks whether user can start/solve a quiz. Does NOT consume free quota yet unless consume=true.
 */
export async function checkQuizAccess(userId, { consume = false } = {}) {
  const status = await getSubscriptionStatus(userId);
  if (!status.enforced) {
    return { allowed: true, reason: 'not_enforced', status };
  }
  if (status.isActive) {
    return { allowed: true, reason: 'subscription', status };
  }
  if (status.freeRemaining > 0) {
    if (consume && CONFIG.TURSO?.ENABLED) {
      await turso.run(
        'UPDATE users SET free_quizzes_remaining = MAX(0, COALESCE(free_quizzes_remaining, ?) - 1) WHERE telegram_id = ?',
        [CONFIG.SUBSCRIPTION.FREE_INITIAL, Number(userId)]
      );
      _subStatusCache.delete(Number(userId));
      status.freeRemaining = Math.max(0, status.freeRemaining - 1);
    }
    return { allowed: true, reason: 'free_initial', status };
  }
  if (status.dailyRemaining > 0) {
    if (consume && CONFIG.TURSO?.ENABLED) {
      const dateKey = getTashkentDateKey();
      await turso.run(
        `INSERT INTO daily_free_usage (user_id, date_key, used_count) VALUES (?, ?, 1)
         ON CONFLICT(user_id, date_key) DO UPDATE SET used_count = used_count + 1`,
        [Number(userId), dateKey]
      );
      _subStatusCache.delete(Number(userId));
      status.dailyUsed += 1;
      status.dailyRemaining = Math.max(0, status.dailyLimit - status.dailyUsed);
    }
    return { allowed: true, reason: 'free_daily', status };
  }
  return { allowed: false, reason: 'need_sub', status };
}

export async function grantSubscription(userId, days, aiQuota = 0) {
  const uid = Number(userId);
  if (!uid || !CONFIG.TURSO?.ENABLED) return null;
  await ensureSubscriptionSchema();

  const nowSec = Math.floor(Date.now() / 1000);
  const row = await turso.get(
    'SELECT subscription_started_at as startedAt, subscription_expires_at as exp, ai_quota_remaining as aiq FROM users WHERE telegram_id = ?',
    [uid]
  );

  const prevExp = Number(row?.exp || 0);
  const prevStart = Number(row?.startedAt || 0);
  const isCurrentlyActive = prevExp > nowSec;
  const newStart = isCurrentlyActive && prevStart > 0 ? prevStart : nowSec;
  const newExp = (isCurrentlyActive ? prevExp : nowSec) + Number(days) * 86400;
  const newAiQuota = (isCurrentlyActive ? Math.max(0, Number(row?.aiq || 0)) : 0) + Math.max(0, Number(aiQuota || 0));

  await turso.run(
    'UPDATE users SET subscription_started_at = ?, subscription_expires_at = ?, ai_quota_remaining = ? WHERE telegram_id = ?',
    [newStart, newExp, newAiQuota, uid]
  );
  _subStatusCache.delete(uid);

  return { startedAt: newStart, expiresAt: newExp, aiQuotaRemaining: newAiQuota };
}

export async function revokeSubscription(userId) {
  const uid = Number(userId);
  if (!uid || !CONFIG.TURSO?.ENABLED) return false;
  await ensureSubscriptionSchema();
  await turso.run(
    'UPDATE users SET subscription_started_at = 0, subscription_expires_at = 0, ai_quota_remaining = 0 WHERE telegram_id = ?',
    [uid]
  );
  _subStatusCache.delete(uid);
  return true;
}

export async function togglePromoCode(code, isActive) {
  await ensureSubscriptionSchema();
  const cleanCode = String(code || '').trim().toUpperCase();
  await turso.run('UPDATE promo_codes SET is_active = ? WHERE code = ?', [isActive ? 1 : 0, cleanCode]);
  return true;
}

export async function deletePromoCode(code) {
  await ensureSubscriptionSchema();
  const cleanCode = String(code || '').trim().toUpperCase();
  if (!cleanCode) return false;
  await turso.run('DELETE FROM promo_redemptions WHERE code = ?', [cleanCode]);
  await turso.run('DELETE FROM promo_codes WHERE code = ?', [cleanCode]);
  return true;
}

export async function updatePromoCode(code, { newCode, days, aiQuota, maxUses, expiresInDays } = {}) {
  await ensureSubscriptionSchema();
  const cleanCode = String(code || '').trim().toUpperCase();
  if (!cleanCode) return null;

  const existing = await turso.get('SELECT * FROM promo_codes WHERE code = ?', [cleanCode]);
  if (!existing) return null;

  const targetCode = newCode ? String(newCode).trim().toUpperCase() : cleanCode;
  if (!targetCode) return null;
  if (targetCode !== cleanCode) {
    const clash = await turso.get('SELECT code FROM promo_codes WHERE code = ?', [targetCode]);
    if (clash) return null;
  }

  const nextDays = Math.max(1, Number(days ?? existing.days) || 1);
  const nextAi = Math.max(0, Number(aiQuota ?? existing.ai_quota) || 0);
  const nextMax = Math.max(1, Number(maxUses ?? existing.max_uses) || 1);

  let nextExpiresAt = existing.expires_at ?? null;
  if (expiresInDays !== undefined && expiresInDays !== null && expiresInDays !== '') {
    const expDaysNum = Number(expiresInDays);
    if (Number.isFinite(expDaysNum)) {
      nextExpiresAt = expDaysNum > 0 ? Math.floor(Date.now() / 1000) + Math.round(expDaysNum * 86400) : null;
    }
  }

  if (targetCode !== cleanCode) {
    await turso.run(
      'INSERT INTO promo_codes (code, days, ai_quota, max_uses, used_count, expires_at, is_active, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      [targetCode, nextDays, nextAi, nextMax, Number(existing.used_count || 0), nextExpiresAt, Number(existing.is_active ?? 1), Number(existing.created_at || Math.floor(Date.now() / 1000))]
    );
    await turso.run('UPDATE promo_redemptions SET code = ? WHERE code = ?', [targetCode, cleanCode]);
    await turso.run('DELETE FROM promo_codes WHERE code = ?', [cleanCode]);
  } else {
    await turso.run(
      'UPDATE promo_codes SET days = ?, ai_quota = ?, max_uses = ?, expires_at = ? WHERE code = ?',
      [nextDays, nextAi, nextMax, nextExpiresAt, cleanCode]
    );
  }

  return await turso.get(
    'SELECT code, days, ai_quota as aiQuota, max_uses as maxUses, used_count as usedCount, expires_at as expiresAt, is_active as isActive, created_at as createdAt FROM promo_codes WHERE code = ?',
    [targetCode]
  );
}

export async function getAdminSubscriptionOverview({ prosPage = 0, billsPage = 0, pageSize = 20, prosFilter = 'all' } = {}) {
  if (!CONFIG.TURSO?.ENABLED) {
    return { activeProCount: 0, filteredProCount: 0, totalPaidCount: 0, totalBillsCount: 0, totalRevenueUzs: 0, activeSubscribers: [], recentBills: [] };
  }
  await ensureSubscriptionSchema();
  const nowSec = Math.floor(Date.now() / 1000);
  const safeSize = Math.max(1, Math.min(50, Number(pageSize) || 20));
  const safeProsOffset = Math.max(0, parseInt(prosPage, 10) || 0) * safeSize;
  const safeBillsOffset = Math.max(0, parseInt(billsPage, 10) || 0) * safeSize;
  const cleanFilter = ['paid', 'promo', 'manual'].includes(String(prosFilter || '').toLowerCase())
    ? String(prosFilter).toLowerCase()
    : 'all';

  const sourceExpr = `CASE
    WHEN COALESCE((SELECT MAX(pb.paid_at) FROM payment_bills pb WHERE pb.user_id = users.telegram_id AND pb.status = 'paid'), 0) > 0
         AND COALESCE((SELECT MAX(pb.paid_at) FROM payment_bills pb WHERE pb.user_id = users.telegram_id AND pb.status = 'paid'), 0) >= COALESCE((SELECT MAX(pr.redeemed_at) FROM promo_redemptions pr WHERE pr.user_id = users.telegram_id), 0)
      THEN 'paid'
    WHEN COALESCE((SELECT MAX(pr.redeemed_at) FROM promo_redemptions pr WHERE pr.user_id = users.telegram_id), 0) > 0
      THEN 'promo'
    ELSE 'manual'
  END`;

  const filterWhere = cleanFilter === 'all' ? '' : `WHERE sub.source = '${cleanFilter}'`;

  const [proRow, filteredProRow, paidRow, totalBillsRow, activeSubscribers, recentBills] = await Promise.all([
    turso.get('SELECT COUNT(*) as c FROM users WHERE subscription_expires_at > ?', [nowSec]),
    cleanFilter === 'all'
      ? Promise.resolve(null)
      : turso.get(
          `SELECT COUNT(*) as c FROM (
             SELECT ${sourceExpr} as source
             FROM users
             WHERE subscription_expires_at > ?
           ) sub ${filterWhere}`,
          [nowSec]
        ),
    turso.get("SELECT COUNT(*) as c, COALESCE(SUM(amount_minor), 0) as total FROM payment_bills WHERE status = 'paid'"),
    turso.get('SELECT COUNT(*) as c FROM payment_bills'),
    turso.all(
      `SELECT * FROM (
         SELECT telegram_id as telegramId, first_name as firstName, last_name as lastName, username,
                subscription_started_at as startedAt, subscription_expires_at as expiresAt, ai_quota_remaining as aiQuotaRemaining,
                ${sourceExpr} as source
         FROM users
         WHERE subscription_expires_at > ?
       ) sub
       ${filterWhere}
       ORDER BY sub.startedAt DESC, sub.expiresAt DESC
       LIMIT ? OFFSET ?`,
      [nowSec, safeSize, safeProsOffset]
    ),
    turso.all(
      `SELECT b.id, b.user_id as userId, b.tier_days as tierDays, b.ai_quota as aiQuota,
              b.amount_minor as amountMinor, b.status, b.created_at as createdAt, b.paid_at as paidAt,
              u.first_name as firstName, u.last_name as lastName, u.username
       FROM payment_bills b
       LEFT JOIN users u ON u.telegram_id = b.user_id
       ORDER BY b.created_at DESC
       LIMIT ? OFFSET ?`,
      [safeSize, safeBillsOffset]
    ),
  ]);

  const activeProCount = Number(proRow?.c || 0);
  return {
    activeProCount,
    filteredProCount: cleanFilter === 'all' ? activeProCount : Number(filteredProRow?.c || 0),
    totalPaidCount: Number(paidRow?.c || 0),
    totalBillsCount: Number(totalBillsRow?.c || 0),
    totalRevenueUzs: Math.round(Number(paidRow?.total || 0) / 100),
    activeSubscribers: (activeSubscribers || []).map((s) => ({
      telegramId: Number(s.telegramId),
      firstName: s.firstName || '',
      lastName: s.lastName || '',
      username: s.username || '',
      startedAt: Number(s.startedAt || 0),
      expiresAt: Number(s.expiresAt || 0),
      remainingSeconds: Math.max(0, Number(s.expiresAt || 0) - nowSec),
      aiQuotaRemaining: Number(s.aiQuotaRemaining || 0),
      source: String(s.source || 'manual'),
    })),
    recentBills: (recentBills || []).map((b) => ({
      id: Number(b.id),
      userId: Number(b.userId),
      firstName: b.firstName || '',
      lastName: b.lastName || '',
      username: b.username || '',
      tierDays: Number(b.tierDays || 0),
      aiQuota: Number(b.aiQuota || 0),
      amountUzs: Math.round(Number(b.amountMinor || 0) / 100),
      status: String(b.status || 'pending'),
      createdAt: Number(b.createdAt || 0),
      paidAt: Number(b.paidAt || 0),
    })),
  };
}

export async function findUsersForSubscriptionAdmin(rawQuery) {
  const q = String(rawQuery || '').trim();
  if (!q || !CONFIG.TURSO?.ENABLED) return [];
  await ensureSubscriptionSchema();
  const nowSec = Math.floor(Date.now() / 1000);
  const cleanUser = q.replace(/^@/, '');
  const numericId = /^\d+$/.test(q) ? Number(q) : 0;

  let rows = [];
  if (numericId > 0) {
    rows = await turso.all(
      `SELECT telegram_id as telegramId, first_name as firstName, last_name as lastName, username,
              subscription_started_at as startedAt, subscription_expires_at as expiresAt,
              ai_quota_remaining as aiQuotaRemaining, free_quizzes_remaining as freeRem
       FROM users
       WHERE telegram_id = ?
       LIMIT 5`,
      [numericId]
    );
  } else {
    rows = await turso.all(
      `SELECT telegram_id as telegramId, first_name as firstName, last_name as lastName, username,
              subscription_started_at as startedAt, subscription_expires_at as expiresAt,
              ai_quota_remaining as aiQuotaRemaining, free_quizzes_remaining as freeRem
       FROM users
       WHERE LOWER(COALESCE(username, '')) = LOWER(?)
          OR LOWER(COALESCE(username, '')) LIKE LOWER(?)
          OR LOWER(COALESCE(first_name, '')) LIKE LOWER(?)
       ORDER BY last_active_at DESC
       LIMIT 8`,
      [cleanUser, `%${cleanUser}%`, `%${cleanUser}%`]
    );
  }

  return (rows || []).map((r) => {
    const exp = Number(r.expiresAt || 0);
    const isActive = exp > nowSec;
    return {
      telegramId: Number(r.telegramId),
      firstName: r.firstName || '',
      lastName: r.lastName || '',
      username: r.username || '',
      isActive,
      startedAt: isActive ? Number(r.startedAt || 0) : 0,
      expiresAt: exp,
      remainingSeconds: isActive ? Math.max(0, exp - nowSec) : 0,
      aiQuotaRemaining: isActive ? Math.max(0, Number(r.aiQuotaRemaining || 0)) : 0,
      freeRemaining: r.freeRem !== null && r.freeRem !== undefined ? Number(r.freeRem) : CONFIG.SUBSCRIPTION.FREE_INITIAL,
    };
  });
}

export async function checkAiQuota(userId) {
  const status = await getSubscriptionStatus(userId);
  if (!status.enforced) {
    if (status.rolloutMode === 'admin_only' && !isUserAdmin(userId)) {
      return { allowed: false, reason: 'admin_only_dev', remaining: 0, status };
    }
    return { allowed: true, reason: 'not_enforced', remaining: 999, status };
  }
  if (!status.isActive) {
    return { allowed: false, reason: 'need_sub', remaining: 0, status };
  }
  if (status.aiQuotaRemaining <= 0) {
    return { allowed: false, reason: 'ai_quota_exhausted', remaining: 0, status };
  }
  return { allowed: true, reason: 'subscription', remaining: status.aiQuotaRemaining, status };
}

export async function consumeAiQuota(userId) {
  const uid = Number(userId || 0);
  if (!uid || !CONFIG.TURSO?.ENABLED) return false;
  const enforced = await isSubscriptionEnforcedForUser(uid);
  if (!enforced) return true;
  await ensureSubscriptionSchema();
  const res = await turso.run(
    'UPDATE users SET ai_quota_remaining = MAX(0, ai_quota_remaining - 1) WHERE telegram_id = ? AND ai_quota_remaining > 0',
    [uid]
  );
  _subStatusCache.delete(uid);
  return Number(res?.rowsAffected || 0) > 0;
}

export async function createPromoCode({ code, days, aiQuota = 1, maxUses = 1, expiresInDays = 30 }) {
  await ensureSubscriptionSchema();
  const cleanCode = String(code || '').trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
  if (!cleanCode) throw new Error('Invalid promo code');
  const expiresAt = expiresInDays > 0 ? Math.floor(Date.now() / 1000) + Number(expiresInDays) * 86400 : null;
  await turso.run(
    `INSERT INTO promo_codes (code, days, ai_quota, max_uses, used_count, expires_at, is_active, created_at)
     VALUES (?, ?, ?, ?, 0, ?, 1, unixepoch())
     ON CONFLICT(code) DO UPDATE SET days = excluded.days, ai_quota = excluded.ai_quota, max_uses = excluded.max_uses, expires_at = excluded.expires_at, is_active = 1`,
    [cleanCode, Number(days), Number(aiQuota), Number(maxUses), expiresAt]
  );
  return { code: cleanCode, days: Number(days), aiQuota: Number(aiQuota), maxUses: Number(maxUses), expiresAt };
}

export async function listPromoCodes() {
  await ensureSubscriptionSchema();
  return (await turso.all(
    'SELECT code, days, ai_quota as aiQuota, max_uses as maxUses, used_count as usedCount, expires_at as expiresAt, is_active as isActive, created_at as createdAt FROM promo_codes ORDER BY created_at DESC LIMIT 50'
  )) || [];
}

export async function deactivatePromoCode(code) {
  await ensureSubscriptionSchema();
  const cleanCode = String(code || '').trim().toUpperCase();
  await turso.run('UPDATE promo_codes SET is_active = 0 WHERE code = ?', [cleanCode]);
  return true;
}

export function formatSubscriptionTimeVars({ startedAt = 0, expiresAt = 0, aiQuotaRemaining = 0 } = {}, lang = 'UZ') {
  const fmt = (unixSec) => {
    if (!unixSec) return '-';
    const d = new Date((Number(unixSec) + 5 * 3600) * 1000);
    const pad = (n) => String(n).padStart(2, '0');
    return `${pad(d.getUTCDate())}.${pad(d.getUTCMonth() + 1)}.${d.getUTCFullYear()} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
  };
  const nowSec = Math.floor(Date.now() / 1000);
  const remSec = Math.max(0, Number(expiresAt || 0) - nowSec);
  const remDays = Math.floor(remSec / 86400);
  const remHours = Math.floor((remSec % 86400) / 3600);
  const remMins = Math.floor((remSec % 3600) / 60);
  const l = String(lang || 'UZ').toUpperCase();
  const unitD = l === 'RU' ? 'дн.' : l === 'EN' ? 'd' : 'kun';
  const unitH = l === 'RU' ? 'ч' : l === 'EN' ? 'h' : 'soat';
  const unitM = l === 'RU' ? 'мин' : l === 'EN' ? 'm' : 'daqiqa';
  const parts = [];
  if (remDays > 0) parts.push(`${remDays} ${unitD}`);
  if (remHours > 0) parts.push(`${remHours} ${unitH}`);
  if (remDays === 0 && remMins > 0) parts.push(`${remMins} ${unitM}`);
  return {
    started: fmt(startedAt || nowSec),
    expires: fmt(expiresAt),
    remaining: parts.join(' ') || `< 1 ${unitM}`,
    totalAi: Math.max(0, Number(aiQuotaRemaining || 0)),
  };
}

export async function redeemPromoCode(userId, rawCode) {
  const uid = Number(userId || 0);
  const code = String(rawCode || '').trim().toUpperCase();
  if (!uid || !code || !CONFIG.TURSO?.ENABLED) {
    return { success: false, reason: 'invalid' };
  }
  await ensureSubscriptionSchema();

  const promo = await turso.get('SELECT * FROM promo_codes WHERE code = ?', [code]);
  if (!promo || !Number(promo.is_active)) {
    return { success: false, reason: 'not_found' };
  }
  const nowSec = Math.floor(Date.now() / 1000);
  if (promo.expires_at && Number(promo.expires_at) < nowSec) {
    return { success: false, reason: 'expired' };
  }
  if (Number(promo.used_count) >= Number(promo.max_uses)) {
    return { success: false, reason: 'limit_reached' };
  }

  const already = await turso.get(
    'SELECT id FROM promo_redemptions WHERE code = ? AND user_id = ?',
    [code, uid]
  );
  if (already) {
    return { success: false, reason: 'already_used' };
  }

  const upd = await turso.run(
    'UPDATE promo_codes SET used_count = used_count + 1 WHERE code = ? AND used_count < max_uses AND is_active = 1',
    [code]
  );
  if (!upd || Number(upd.rowsAffected || 0) === 0) {
    return { success: false, reason: 'limit_reached' };
  }

  await turso.run('INSERT INTO promo_redemptions (code, user_id, redeemed_at) VALUES (?, ?, unixepoch())', [code, uid]);
  const granted = await grantSubscription(uid, Number(promo.days), Number(promo.ai_quota || 0));
  return {
    success: true,
    days: Number(promo.days),
    aiQuota: Number(promo.ai_quota || 0),
    startedAt: granted?.startedAt || 0,
    expiresAt: granted?.expiresAt || 0,
    remainingSeconds: granted?.expiresAt ? Math.max(0, granted.expiresAt - Math.floor(Date.now() / 1000)) : 0,
    aiQuotaRemaining: granted?.aiQuotaRemaining || 0,
  };
}

