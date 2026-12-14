// tgcloud/tasks/broadcastBatch.js
// Background batch broadcaster with kv job lock, durable checkpoint, live progress,
// admin cancel support, and broadcast history logging.
import { api, kv, tasks } from 'sdk';
import { and, asc, eq, gt } from 'sdk/db';
import { users } from '../schema.js';
import { CONFIG } from '../lib/constants/config.js';
import { ACTIONS } from '../lib/constants/actions.js';
import { getMessage } from '../lib/constants/messages.js';
import { getMainKeyboard } from '../lib/keyboards/main_keyboard.js';
import { setUserBlocked } from '../lib/services/admin_service.js';
import turso from '../lib/turso_client.js';

const BATCH_SIZE = 25;
const HISTORY_LIMIT = 20;

async function recordBroadcastHistory(job, finalStatus) {
  try {
    const existing = (await kv.get('broadcast:history')) || [];
    const list = Array.isArray(existing) ? existing : [];
    const entry = {
      jobId: job.jobId,
      adminId: job.adminChatId,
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

export default async function (input, _ctx) {
  const jobId = input?.jobId ? String(input.jobId) : null;
  const batchNum = Number(input?.batchNum || 1);
  if (!jobId) return;

  const jobKey = `broadcast:job:${jobId}`;
  const job = await kv.get(jobKey);
  if (!job || !job.payload) {
    try { await kv.delete('broadcast:active'); } catch {}
    return;
  }

  const lang = job.lang || 'UZ';

  // Stop immediately if cancelled by admin
  if (job.status === 'cancelled') {
    try { await kv.delete('broadcast:active'); } catch {}
    await recordBroadcastHistory(job, 'cancelled');
    await updateAdminStatus(
      job,
      getMessage('BROADCAST_CANCELLED', lang, { success: job.success || 0, fail: job.fail || 0 })
    );
    return;
  }

  const lastId = Number(job.lastId ?? 1000);
  let success = Number(job.success || 0);
  let fail = Number(job.fail || 0);

  let batch = [];
  if (CONFIG.TURSO?.ENABLED) {
    try {
      batch = await turso.all(
        'SELECT DISTINCT telegram_id as id FROM users WHERE is_blocked = 0 AND telegram_id > ? ORDER BY telegram_id ASC LIMIT ?',
        [lastId, BATCH_SIZE]
      );
    } catch (err) {
      console.warn('[broadcastBatch] Turso fetch fallback:', err?.message || err);
      batch = [];
    }
  }

  if (!batch || batch.length === 0) {
    batch = await db
      .select({ id: users.telegramId })
      .from(users)
      .where(and(eq(users.isBlocked, false), gt(users.telegramId, lastId)))
      .orderBy(asc(users.telegramId))
      .limit(BATCH_SIZE)
      .all();
  }

  if (!batch || batch.length === 0) {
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
  let retryAfterSec = 0;

  const results = await Promise.allSettled(
    batch.map(async (u) => {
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
        return { ok: true };
      } catch (err) {
        const errMsg = String(err?.message || err);
        if (err?.code === 429 && err?.parameters?.retry_after) {
          retryAfterSec = Math.max(retryAfterSec, Number(err.parameters.retry_after) || 2);
        }
        if (err?.code === 403 || errMsg.includes('blocked') || errMsg.includes('deactivated')) {
          try {
            await setUserBlocked(u.id, true);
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

  const nextLastId = Number(batch[batch.length - 1].id);
  const nowSec = Math.floor(Date.now() / 1000);

  // Re-check cancellation before saving checkpoint / scheduling next batch
  const latestJob = await kv.get(jobKey);
  if (latestJob?.status === 'cancelled') {
    const cancelledJob = { ...latestJob, lastId: nextLastId, success, fail, updatedAt: nowSec };
    try { await kv.set(jobKey, cancelledJob, { ttl: 86400 }); } catch {}
    try { await kv.delete('broadcast:active'); } catch {}
    await recordBroadcastHistory(cancelledJob, 'cancelled');
    await updateAdminStatus(
      cancelledJob,
      getMessage('BROADCAST_CANCELLED', lang, { success, fail })
    );
    return;
  }

  if (batch.length === BATCH_SIZE) {
    const updatedJob = { ...job, lastId: nextLastId, success, fail, updatedAt: nowSec };
    try { await kv.set(jobKey, updatedJob, { ttl: 86400 }); } catch {}
    try { await kv.set('broadcast:active', jobId, { ttl: 1800 }); } catch {}

    // Update live progress every 4 batches (~100 users)
    if (batchNum % 4 === 0 && updatedJob.statusMessageId) {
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
      { jobId, batchNum: batchNum + 1 },
      { delay: retryAfterSec > 0 ? retryAfterSec : 1 }
    );
  } else {
    const doneJob = { ...job, status: 'done', lastId: nextLastId, success, fail, updatedAt: nowSec };
    try { await kv.set(jobKey, doneJob, { ttl: 86400 }); } catch {}
    try { await kv.delete('broadcast:active'); } catch {}
    await recordBroadcastHistory(doneJob, 'done');
    await updateAdminStatus(
      doneJob,
      getMessage('BROADCAST_FINISHED', lang, { success, fail })
    );
  }
}
