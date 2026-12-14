// tgcloud/tasks/advanceGroupPollFallback.js
// Delayed fallback task (open_period + 3s) for group/chat quiz polls.
// Advances the session only if it is still active and still on expectedIndex.
import { api } from 'sdk';
import { advanceGroupRound } from '../lib/services/session_service.js';

export default async function (input, _ctx) {
  const sessionId = Number(input?.sessionId);
  const expectedIndex = input?.expectedIndex;
  const timeLimit = Number(input?.timeLimit) || 30;

  if (!sessionId || expectedIndex === undefined || expectedIndex === null) {
    return;
  }

  await advanceGroupRound(api, sessionId, timeLimit, Number(expectedIndex), true);
}

