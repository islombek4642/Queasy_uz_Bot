// tgcloud/tasks/broadcastBatch.js
// Background batch broadcaster with target filtering (users, groups, both, today),
// optional inline buttons, Turso bot_settings checkpoint/lock/history, live progress, and cancel.
import { api, tasks } from 'sdk';
import { and, asc, desc, eq, gt, gte, lt } from 'sdk/db';
import { users, groups, botSettings } from '../schema.js';
import { CONFIG } from '../lib/constants/config.js';
import { ACTIONS } from '../lib/constants/actions.js';
import { getMessage } from '../lib/constants/messages.js';
import { setUserBlocked } from '../lib/services/admin_service.js';
import { deactivateGroup } from '../lib/services/group_service.js';
import { logAppError } from '../lib/services/session_service.js';
import turso from '../lib/turso_client.js';

const BATCH_SIZE = 25;
const HISTORY_LIMIT = 20;

async function getSettingJson(key) {
  if (CONFIG.TURSO?.ENABLED) {
    try {
      const row = await turso.get('SELECT value FROM bot_settings WHERE key = ?', [key]);
      if (row?.value) return JSON.parse(row.value);
      return null;
    } catch {}
  }
  try {
    const row = await db.select({ value: botSettings.value }).from(botSettings).where(eq(botSettings.key, key)).get();
    return row?.value ? JSON.parse(row.value) : null;
  } catch {
    return null;
  }
}

async function setSettingJson(key, val) {
  const str = JSON.stringify(val);
  if (CONFIG.TURSO?.ENABLED) {
    try {
      await turso.run(
        'INSERT INTO bot_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
        [key, str]
      );
      return;
    } catch {}
  }
  try {
    const { db } = await import('sdk');
    await db
      .insert(botSettings)
      .values({ key, value: str })
      .onConflictDoUpdate({ target: botSettings.key, set: { value: str } })
      .run();
  } catch {}
}

async function deleteSetting(key) {
  if (CONFIG.TURSO?.ENABLED) {
    try {
      await turso.run('DELETE FROM bot_settings WHERE key = ?', [key]);
      return;
    } catch {}
  }
  try {
    const { db } = await import('sdk');
    await db.delete(botSettings).where(eq(botSettings.key, key)).run();
  } catch {}
}

async function recordBroadcastHistory(job, finalStatus) {
  try {
    const existing = (await getSettingJson('broadcast_history')) || [];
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
    await setSettingJson('broadcast_history', next);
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
    const { db } = await import('sdk');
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

  const { db } = await import('sdk');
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

  const jobKey = `broadcast_job:${jobId}`;
  let job = await getSettingJson(jobKey);
  if (!job && input?.fallbackJob) {
    job = input.fallbackJob;
  }

  if (!job || !job.payload) {
    await deleteSetting('broadcast_active');
    return;
  }

  const lang = job.lang || 'UZ';

  try {
    if (job.status === 'cancelled') {
      await deleteSetting('broadcast_active');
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
      if (phase === 'users' && job.target === 'both') {
        const nextPhaseJob = { ...job, phase: 'groups', lastGroupId: 0, updatedAt: Math.floor(Date.now() / 1000) };
        await setSettingJson(jobKey, nextPhaseJob);
        await tasks.enqueue('broadcastBatch', { jobId, batchNum: batchNum + 1, fallbackJob: nextPhaseJob }, { delay: 1 });
        return;
      }

      const doneJob = { ...job, status: 'done', success, fail, updatedAt: Math.floor(Date.now() / 1000) };
      await setSettingJson(jobKey, doneJob);
      await deleteSetting('broadcast_active');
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

    const latestJob = await getSettingJson(jobKey);
    if (latestJob?.status === 'cancelled') {
      const cancelledJob = {
        ...latestJob,
        ...(phase === 'groups' ? { lastGroupId: lastRowId } : { lastId: lastRowId }),
        success,
        fail,
        updatedAt: nowSec,
      };
      await setSettingJson(jobKey, cancelledJob);
      await deleteSetting('broadcast_active');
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
      await setSettingJson(jobKey, updatedJob);
      await setSettingJson('broadcast_active', { jobId, updatedAt: nowSec });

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
      await setSettingJson(jobKey, doneJob);
      await deleteSetting('broadcast_active');
      await recordBroadcastHistory(doneJob, 'done');
      await updateAdminStatus(
        doneJob,
        getMessage('BROADCAST_FINISHED', lang, { success, fail })
      );
    }
  } catch (fatalErr) {
    console.error('[broadcastBatch] Fatal error:', fatalErr);
    await logAppError('broadcastBatch:FATAL', fatalErr?.message || String(fatalErr), { jobId, batchNum });
    await deleteSetting('broadcast_active');
    await updateAdminStatus(
      job,
      `⚠️ Broadcast to'xtadi (${fatalErr?.message || 'Xatolik'}).\n✅ Yuborildi: ${job.success || 0}\n❌ Xatolik: ${job.fail || 0}`
    );
  }
}
