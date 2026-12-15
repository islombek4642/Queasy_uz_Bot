// tgcloud/tasks/syncAiBatchTask.js
// Background delayed task that automatically checks Anthropic batch progress,
// creates the quiz when finished, and sends the ready Quiz Card to the admin.
import { api, tasks } from 'sdk';
import { syncBatchJob } from '../lib/services/ai_batch_service.js';

const MAX_ATTEMPTS = 45;

export default async function (input, _ctx) {
  const jobId = Number(input?.jobId);
  const attempt = Number(input?.attempt || 1);

  if (!Number.isInteger(jobId) || jobId <= 0) return;

  try {
    const job = await syncBatchJob(jobId, null, { api });
    if (!job) return;

    if (job.status === 'in_progress' && attempt < MAX_ATTEMPTS) {
      const delay = attempt < 5 ? 30 : attempt < 15 ? 45 : 60;
      await tasks.enqueue(
        'syncAiBatchTask',
        { jobId, attempt: attempt + 1 },
        { delay }
      );
    }
  } catch (err) {
    console.warn('[syncAiBatchTask] Sync attempt failed:', jobId, attempt, err?.message || err);
    if (attempt < MAX_ATTEMPTS) {
      await tasks.enqueue(
        'syncAiBatchTask',
        { jobId, attempt: attempt + 1 },
        { delay: 45 }
      ).catch(() => {});
    }
  }
}

