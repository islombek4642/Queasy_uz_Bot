// tgcloud/endpoints/ai_batch.js
// Admin-only AI Batch Answer Resolver endpoint (list, get, start, sync, export_txt)

import { EndpointError } from 'sdk';
import { isUserAdmin } from '../lib/services/admin_service.js';
import {
  listBatchJobs,
  getBatchJob,
  startBatchJob,
  syncBatchJob,
  exportBatchMarkedTxt,
  deleteBatchJob,
} from '../lib/services/ai_batch_service.js';

function parseValidJobId(rawId) {
  const id = Number(rawId);
  if (!Number.isInteger(id) || id <= 0) {
    throw new EndpointError('Invalid jobId', { code: 'BAD_REQUEST' });
  }
  return id;
}

function wrapServiceError(err, fallbackMessage) {
  if (err instanceof EndpointError) return err;
  const msg = String(err?.message || err || fallbackMessage);
  const code = msg === 'Batch job not found' ? 'NOT_FOUND' : 'BAD_REQUEST';
  return new EndpointError(msg, { code });
}

function sanitizeJobResponse(job) {
  if (!job || typeof job !== 'object') return job;
  // In-progress, finalizing, and ended views do not render the raw questions array
  // (QuizDetailView loads quiz questions separately). Omitting it avoids TgCloud RPC payload limits.
  if (job.status === 'in_progress' || job.status === 'finalizing' || job.status === 'ended') {
    return { ...job, questions: [] };
  }
  return job;
}

export default async function (input, ctx) {
  const callerId = ctx?.initData?.user?.id ? Number(ctx.initData.user.id) : 0;
  if (!isUserAdmin(callerId)) {
    throw new EndpointError('Access denied', { code: 'FORBIDDEN' });
  }

  const action = input?.action;

  switch (action) {
    case 'list': {
      try {
        return {
          jobs: await listBatchJobs(callerId, input?.limit || 20),
        };
      } catch (err) {
        throw wrapServiceError(err, 'Failed to list batch jobs');
      }
    }

    case 'get': {
      const jobId = parseValidJobId(input?.jobId ?? input?.id);
      try {
        const job = await getBatchJob(jobId, { lightweight: true });
        if (!job) {
          throw new EndpointError('Batch job not found', { code: 'NOT_FOUND' });
        }
        return { job: sanitizeJobResponse(job) };
      } catch (err) {
        throw wrapServiceError(err, 'Failed to load batch job');
      }
    }

    case 'start': {
      const jobId = parseValidJobId(input?.jobId ?? input?.id);
      try {
        const job = await startBatchJob(jobId);
        return { job: sanitizeJobResponse(job) };
      } catch (err) {
        throw wrapServiceError(err, 'Failed to start batch job');
      }
    }

    case 'sync': {
      const jobId = parseValidJobId(input?.jobId ?? input?.id);
      const lang =
        typeof input?.lang === 'string' && input.lang.trim()
          ? input.lang.trim()
          : undefined;
      try {
        const job = await syncBatchJob(jobId, lang);
        return { job: sanitizeJobResponse(job) };
      } catch (err) {
        throw wrapServiceError(err, 'Failed to sync batch job');
      }
    }

    case 'export_txt': {
      const jobId = parseValidJobId(input?.jobId ?? input?.id);
      try {
        const { filename, content } = await exportBatchMarkedTxt(jobId);
        return { filename, content };
      } catch (err) {
        throw wrapServiceError(err, 'Failed to export marked txt');
      }
    }

    case 'delete': {
      const jobId = parseValidJobId(input?.jobId ?? input?.id);
      try {
        return await deleteBatchJob(jobId);
      } catch (err) {
        throw wrapServiceError(err, 'Failed to delete batch job');
      }
    }

    default: {
      throw new EndpointError('Invalid action', { code: 'BAD_REQUEST' });
    }
  }
}

