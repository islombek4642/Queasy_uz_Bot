// tgcloud/tasks/retryGroupPollTask.js
// Delayed retry task when sendPoll in a group hits Telegram 429 Too Many Requests.
import { api, db } from 'sdk';
import { and, eq } from 'sdk/db';
import { quizSessions } from '../schema.js';
import { sendNextQuestionPoll } from '../lib/services/session_service.js';

export default async function (input, _ctx) {
  const sessionId = Number(input?.sessionId);
  const expectedIndex = input?.expectedIndex;
  const timeLimit = Number(input?.timeLimit) || 30;

  if (!sessionId || expectedIndex === undefined || expectedIndex === null) return;

  const session = await db
    .select()
    .from(quizSessions)
    .where(and(eq(quizSessions.id, sessionId), eq(quizSessions.isActive, true)))
    .get();

  if (!session || Number(session.currentIndex) !== Number(expectedIndex)) return;

  await sendNextQuestionPoll(api, sessionId, timeLimit);
}

