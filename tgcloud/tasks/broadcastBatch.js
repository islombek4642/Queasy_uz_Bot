// tgcloud/tasks/broadcastBatch.js
// Background batch broadcaster with target filtering (users, groups, both, today),
// optional inline buttons, kv job lock, durable checkpoint, live progress, cancel, and history.
import { api, kv, tasks } from 'sdk';
import { and, asc, desc, eq, gt, gte, lt } from 'sdk/db';
import { users, groups } from '../schema.js';
import { CONFIG } from '../lib/constants/config.js';
import { ACTIONS } from '../lib/constants/actions.js';
import { getMessage } from '../lib/constants/messages.js';
import { setUserBlocked } from '../lib/services/admin_service.js';
import { deactivateGroup } from '../lib/services/group_service.js';
import turso from '../lib/turso_client.js';

const BATCH_SIZE = 25;
const HISTORY_LIMIT = 20;

async function recordBroadcastHistory(job, finalStatus) {
  try {
    const existing = (await kv.get('broadcast:history', { consistent: true })) || [];
    const list = Array.isArray(existing) ? existing : [];
    const entry = {
      jobId: job.jobId,
      adminId: job.adminChatId,
      target: job.target || 'users',
      preview: String(job.preview || '').slice(0, 60),
      success: Number(job.success || 0),
      fail: Number(job.fail || 0),
      totalTarget: Number(job.totalTarget || 0),
      status: finalStatus,
      startedAt: job.startedAt,
      finishedAt: Math.floor(Date.now() / 1000),
    };
    const next = [entry, ...list.filter((h) => h.jobId !== job.jobId)].slice(0, HISTORY_LIMIT);
    await kv.set('broadcast:history', next);
  } catch (err) {
    console.warn('[broadcastBatch] history save warning:', err?.message || err);
  }
}

async function updateAdminStatus(job, text, replyMarkup = undefined) {
  if (!job?.adminChatId) return;
  if (job.statusMessageId) {
    try {
      await api.editMessageText({
        chat_id: job.adminChatId,
        message_id: job.statusMessageId,
        text,
        parse_mode: 'HTML',
        ...(replyMarkup ? { reply_markup: replyMarkup } : {}),
      });
      return;
    } catch {}
  }
  try {
    await api.sendMessage({
      chat_id: job.adminChatId,
      text,
      parse_mode: 'HTML',
      ...(replyMarkup ? { reply_markup: replyMarkup } : {}),
    });
  } catch {}
}

async function fetchBatch(job) {
  const phase = job.phase || (job.target === 'groups' ? 'groups' : 'users');

  if (phase === 'groups') {
    const lastGroupId = Number(job.lastGroupId ?? 0);
    if (CONFIG.TURSO?.ENABLED) {
      try {
        const rows = await turso.all(
          'SELECT DISTINCT group_id as id FROM "groups" WHERE is_active = 1 AND group_id < ? ORDER BY group_id DESC LIMIT ?',
          [lastGroupId, BATCH_SIZE]
        );
        if (rows && rows.length > 0) return { phase: 'groups', rows };
      } catch (err) {
        console.warn('[broadcastBatch] Turso groups fallback:', err?.message || err);
      }
    }
    const rows = await db
      .select({ id: groups.groupId })
      .from(groups)
      .where(and(eq(groups.isActive, true), lt(groups.groupId, lastGroupId)))
      .orderBy(desc(groups.groupId))
      .limit(BATCH_SIZE)
      .all();
    return { phase: 'groups', rows: rows || [] };
  }

  const lastId = Number(job.lastId ?? 1000);
  const isToday = job.target === 'today' && Number(job.todayStartSec) > 0;
  const todayStartSec = Number(job.todayStartSec || 0);

  if (CONFIG.TURSO?.ENABLED) {
    try {
      const rows = isToday
        ? await turso.all(
            'SELECT DISTINCT telegram_id as id FROM users WHERE is_blocked = 0 AND telegram_id > ? AND created_at >= ? ORDER BY telegram_id ASC LIMIT ?',
            [lastId, todayStartSec, BATCH_SIZE]
          )
        : await turso.all(
            'SELECT DISTINCT telegram_id as id FROM users WHERE is_blocked = 0 AND telegram_id > ? ORDER BY telegram_id ASC LIMIT ?',
            [lastId, BATCH_SIZE]
          );
      if (rows && rows.length > 0) return { phase: 'users', rows };
    } catch (err) {
      console.warn('[broadcastBatch] Turso users fallback:', err?.message || err);
    }
  }

  const cond = isToday
    ? and(eq(users.isBlocked, false), gt(users.telegramId, lastId), gte(users.createdAt, new Date(todayStartSec * 1000)))
    : and(eq(users.isBlocked, false), gt(users.telegramId, lastId));

  const rows = await db
    .select({ id: users.telegramId })
    .from(users)
    .where(cond)
    .orderBy(asc(users.telegramId))
    .limit(BATCH_SIZE)
    .all();

  return { phase: 'users', rows: rows || [] };
}

export default async function (input, _ctx) {
  const jobId = input?.jobId ? String(input.jobId) : null;
  const batchNum = Number(input?.batchNum || 1);
  if (!jobId) return;

  const jobKey = `broadcast:job:${jobId}`;
  let job = null;
  try {
    job = await kv.get(jobKey);
  } catch (err) {
    console.warn('[broadcastBatch] kv.get warning:', err?.message || err);
  }

  // Fallback to inline state passed in task input if kv read lagged or errored
  if (!job && input?.fallbackJob) {
    job = input.fallbackJob;
  }

  if (!job || !job.payload) {
    try { await kv.delete('broadcast:active'); } catch {}
    return;
  }

  const lang = job.lang || 'UZ';

  let isCancelled = job.status === 'cancelled';
  if (!isCancelled) {
    try {
      if (await kv.get(`broadcast:cancel:${jobId}`)) isCancelled = true;
    } catch {}
  }

  if (isCancelled) {
    try { await kv.delete('broadcast:active'); } catch {}
    await recordBroadcastHistory(job, 'cancelled');
    await updateAdminStatus(
      job,
      getMessage('BROADCAST_CANCELLED', lang, { success: job.success || 0, fail: job.fail || 0 })
    );
    return;
  }

  let success = Number(job.success || 0);
  let fail = Number(job.fail || 0);
  const { phase, rows: batch } = await fetchBatch(job);

  if (batch.length === 0) {
    // If users phase had 0 rows and target is 'both', transition to groups phase
    if (phase === 'users' && job.target === 'both') {
      const nextPhaseJob = { ...job, phase: 'groups', lastGroupId: 0, updatedAt: Math.floor(Date.now() / 1000) };
      try { await kv.set(jobKey, nextPhaseJob, { ttl: 86400 }); } catch {}
      await tasks.enqueue('broadcastBatch', { jobId, batchNum: batchNum + 1 }, { delay: 1 });
      return;
    }

    const doneJob = { ...job, status: 'done', success, fail, updatedAt: Math.floor(Date.now() / 1000) };
    try { await kv.set(jobKey, doneJob, { ttl: 86400 }); } catch {}
    try { await kv.delete('broadcast:active'); } catch {}
    await recordBroadcastHistory(doneJob, 'done');
    await updateAdminStatus(
      doneJob,
      getMessage('BROADCAST_FINISHED', lang, { success, fail })
    );
    return;
  }

  const payload = job.payload;
  const isCopy = typeof payload === 'object' && payload.fromChatId && payload.messageId;
  const replyMarkup = Array.isArray(job.buttons) && job.buttons.length > 0
    ? { inline_keyboard: job.buttons }
    : undefined;
  let retryAfterSec = 0;

  const results = await Promise.allSettled(
    batch.map(async (u) => {
      try {
        if (isCopy) {
          await api.copyMessage({
            chat_id: u.id,
            from_chat_id: payload.fromChatId,
            message_id: payload.messageId,
            ...(replyMarkup ? { reply_markup: replyMarkup } : {}),
          });
        } else {
          await api.sendMessage({
            chat_id: u.id,
            text: String(payload),
            parse_mode: 'HTML',
            ...(replyMarkup ? { reply_markup: replyMarkup } : {}),
          });
        }
        return { ok: true };
      } catch (err) {
        const errMsg = String(err?.message || err);
        if (err?.code === 429 && err?.parameters?.retry_after) {
          retryAfterSec = Math.max(retryAfterSec, Number(err.parameters.retry_after) || 2);
        }
        if (err?.code === 403 || errMsg.includes('blocked') || errMsg.includes('deactivated') || errMsg.includes('kicked') || errMsg.includes('chat not found')) {
          try {
            if (Number(u.id) < 0) {
              await deactivateGroup(u.id);
            } else {
              await setUserBlocked(u.id, true);
            }
          } catch {}
        }
        return { ok: false };
      }
    })
  );

  for (const r of results) {
    if (r.status === 'fulfilled' && r.value.ok) success++;
    else fail++;
  }

  const lastRowId = Number(batch[batch.length - 1].id);
  const nowSec = Math.floor(Date.now() / 1000);

  let cancelFlag = false;
  try {
    if (await kv.get(`broadcast:cancel:${jobId}`)) {
      cancelFlag = true;
    } else {
      const latestJob = await kv.get(jobKey);
      if (latestJob?.status === 'cancelled') cancelFlag = true;
    }
  } catch {}

  if (cancelFlag) {
    const cancelledJob = {
      ...job,
      status: 'cancelled',
      ...(phase === 'groups' ? { lastGroupId: lastRowId } : { lastId: lastRowId }),
      success,
      fail,
      updatedAt: nowSec,
    };
    try { await kv.set(jobKey, cancelledJob, { ttl: 86400 }); } catch {}
    try { await kv.delete('broadcast:active'); } catch {}
    await recordBroadcastHistory(cancelledJob, 'cancelled');
    await updateAdminStatus(
      cancelledJob,
      getMessage('BROADCAST_CANCELLED', lang, { success, fail })
    );
    return;
  }

  const hasMoreInPhase = batch.length === BATCH_SIZE;
  const shouldSwitchToGroups = !hasMoreInPhase && phase === 'users' && job.target === 'both';

  if (hasMoreInPhase || shouldSwitchToGroups) {
    const updatedJob = {
      ...job,
      ...(phase === 'groups' ? { lastGroupId: lastRowId } : { lastId: lastRowId }),
      ...(shouldSwitchToGroups ? { phase: 'groups', lastGroupId: 0 } : {}),
      success,
      fail,
      updatedAt: nowSec,
    };
    try { await kv.set(jobKey, updatedJob, { ttl: 86400 }); } catch {}
    try { await kv.set('broadcast:active', jobId, { ttl: 1800 }); } catch {}

    if ((batchNum === 1 || batchNum % 2 === 0) && updatedJob.statusMessageId) {
      await updateAdminStatus(
        updatedJob,
        getMessage('BROADCAST_PROGRESS', lang, {
          sent: success + fail,
          total: updatedJob.totalTarget || (success + fail),
          success,
          fail,
        }),
        {
          inline_keyboard: [
            [{ text: getMessage('BTN_BROADCAST_STOP', lang), callback_data: `${ACTIONS.ADMIN_BROADCAST_CANCEL_PREFIX}${jobId}` }],
          ],
        }
      );
    }

    await tasks.enqueue(
      'broadcastBatch',
      { jobId, batchNum: batchNum + 1, fallbackJob: updatedJob },
      { delay: retryAfterSec > 0 ? retryAfterSec : 1 }
    );
  } else {
    const doneJob = {
      ...job,
      status: 'done',
      ...(phase === 'groups' ? { lastGroupId: lastRowId } : { lastId: lastRowId }),
      success,
      fail,
      updatedAt: nowSec,
    };
    try { await kv.set(jobKey, doneJob, { ttl: 86400 }); } catch {}
    try { await kv.delete('broadcast:active'); } catch {}
    await recordBroadcastHistory(doneJob, 'done');
    await updateAdminStatus(
      doneJob,
      getMessage('BROADCAST_FINISHED', lang, { success, fail })
    );
  }
}
