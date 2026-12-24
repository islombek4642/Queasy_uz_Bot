// tgcloud/tasks/expireBillMessageTask.js
// Automatically deletes an unpaid TezCheck bill message after 15 minutes (900s).
import { api } from 'sdk';
import turso from '../lib/turso_client.js';
import { CONFIG } from '../lib/constants/config.js';

export default async function (input) {
  const chatId = Number(input?.chatId || 0);
  const messageId = Number(input?.messageId || 0);
  const billId = String(input?.billId || '').trim();
  if (!chatId || !messageId) return { ok: false, reason: 'missing_ids' };

  if (CONFIG.TURSO?.ENABLED && billId) {
    try {
      const row = await turso.get('SELECT status FROM payment_bills WHERE bill_id = ? LIMIT 1', [billId]);
      if (row?.status === 'paid') {
        return { ok: true, skipped: 'already_paid' };
      }
    } catch {}
  }

  try {
    await api.deleteMessage({ chat_id: chatId, message_id: messageId });
    return { ok: true, deleted: true };
  } catch (err) {
    return { ok: false, error: err?.message || String(err) };
  }
}

