// tgcloud/tasks/retryGroupPollTask.js
// Delayed retry task when sendPoll in a group hits Telegram 429 Too Many Requests.
import { api } from 'sdk';
import { getSessionById, sendNextQuestionPoll } from '../lib/services/session_service.js';

export default async function (input, _ctx) {
  const sessionId = Number(input?.sessionId);
  const expectedIndex = input?.expectedIndex;
  const timeLimit = Number(input?.timeLimit) || 30;

  if (!sessionId || expectedIndex === undefined || expectedIndex === null) return;

  const session = await getSessionById(sessionId);

  if (!session || !session.isActive || Number(session.currentIndex) !== Number(expectedIndex)) return;

  await sendNextQuestionPoll(api, sessionId, timeLimit);
}

