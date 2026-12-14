// tgcloud/tasks/broadcastBatch.js
// Background batch broadcaster using cursor pagination (25 users/run, 1s delay)
// to stay well under Telegram's ~30 msg/sec global limit and avoid webhook timeouts.
import { api, tasks } from 'sdk';
import { and, asc, eq, gt } from 'sdk/db';
import { users } from '../schema.js';
import { CONFIG } from '../lib/constants/config.js';
import { getMessage } from '../lib/constants/messages.js';
import { getMainKeyboard } from '../lib/keyboards/main_keyboard.js';
import { setUserBlocked } from '../lib/services/admin_service.js';
import turso from '../lib/turso_client.js';

const BATCH_SIZE = 25;

export default async function (input, _ctx) {
  const payload = input?.payload;
  const lastId = Number(input?.lastId ?? 1000);
  let success = Number(input?.success || 0);
  let fail = Number(input?.fail || 0);
  const adminChatId = input?.adminChatId;
  const lang = input?.lang || 'UZ';

  if (!payload) return;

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
    if (adminChatId) {
      try {
        await api.sendMessage({
          chat_id: adminChatId,
          text: getMessage('BROADCAST_FINISHED', lang, { success, fail }),
          parse_mode: 'HTML',
          reply_markup: getMainKeyboard(lang, true),
        });
      } catch {}
    }
    return;
  }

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

  if (batch.length === BATCH_SIZE) {
    await tasks.enqueue(
      'broadcastBatch',
      { payload, lastId: nextLastId, success, fail, adminChatId, lang },
      { delay: retryAfterSec > 0 ? retryAfterSec : 1 }
    );
  } else if (adminChatId) {
    try {
      await api.sendMessage({
        chat_id: adminChatId,
        text: getMessage('BROADCAST_FINISHED', lang, { success, fail }),
        parse_mode: 'HTML',
        reply_markup: getMainKeyboard(lang, true),
      });
    } catch {}
  }
}

