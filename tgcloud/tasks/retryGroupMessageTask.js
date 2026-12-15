// tgcloud/tasks/retryGroupMessageTask.js
// Delayed exponential-backoff retry task for Telegram 429 rate-limited group messages.
import { api, tasks } from 'sdk';

const MAX_ATTEMPTS = 3;
const BACKOFF_SECONDS = [10, 20, 35];

export default async function (input, _ctx) {
  const payload = input?.payload;
  const attempt = Number(input?.attempt || 1);
  if (!payload || !payload.chat_id || !payload.text) return;

  try {
    await api.sendMessage(payload);
  } catch (err) {
    const retryAfter = Number(err?.parameters?.retry_after || 0);
    const isRateLimit = err?.error_code === 429 || err?.message?.includes('429') || retryAfter > 0;
    if (isRateLimit && attempt < MAX_ATTEMPTS) {
      const baseDelay = BACKOFF_SECONDS[Math.min(attempt - 1, BACKOFF_SECONDS.length - 1)];
      const delay = Math.min(Math.max(baseDelay, retryAfter + 2), 45);
      await tasks.enqueue(
        'retryGroupMessageTask',
        { payload, attempt: attempt + 1 },
        { delay }
      ).catch(() => {});
    }
  }
}

