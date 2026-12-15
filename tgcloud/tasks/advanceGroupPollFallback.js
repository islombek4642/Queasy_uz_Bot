// tgcloud/tasks/advanceGroupPollFallback.js
// Delayed fallback task (open_period + 3s) for group/chat quiz polls.
// Advances the session only if it is still active and still on expectedIndex.
import { api, cache } from 'sdk';
import { advanceGroupRound } from '../lib/services/session_service.js';

export default async function (input, _ctx) {
  const sessionId = Number(input?.sessionId);
  const expectedIndex = input?.expectedIndex;
  const timeLimit = Number(input?.timeLimit) || 30;

  if (!sessionId || expectedIndex === undefined || expectedIndex === null) {
    return;
  }

  // Fast-path: if poll webhook already advanced this question, skip DB completely
  try {
    const done = await cache.get(`poll_done:${sessionId}:${Number(expectedIndex)}`);
    if (done) return;
  } catch {}

  await advanceGroupRound(api, sessionId, timeLimit, Number(expectedIndex), true);
}

