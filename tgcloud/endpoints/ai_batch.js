// tgcloud/endpoints/ai_batch.js
// Admin-only AI Batch Answer Resolver endpoint (list, get, start, sync, export_txt)

import * as sdkModule from 'sdk';
import { EndpointError } from 'sdk';
const api = sdkModule.api || sdkModule.default?.api;
const InputFile = sdkModule.InputFile || sdkModule.default?.InputFile;
import { isUserAdmin } from '../lib/services/admin_service.js';
import { checkAiQuota, isSubscriptionEnforcedForUser } from '../lib/services/subscription_service.js';
import {
  listBatchJobs,
  countBatchJobs,
  getBatchJob,
  startBatchJob,
  syncBatchJob,
  exportBatchMarkedTxt,
  exportBatchMarkedDocx,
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
  let nextJob = job;

  // Convert numeric-keyed flaggedMap objects ({ "0": ..., "1": ... }) into a dense Array.
  // TgCloud's V8->Rust serializer throws "Cannot convert: v8::Object key is not a string"
  // when a plain JS Object has integer-indexable keys.
  if (
    nextJob.resultMeta &&
    typeof nextJob.resultMeta === 'object' &&
    nextJob.resultMeta.flaggedMap &&
    !Array.isArray(nextJob.resultMeta.flaggedMap)
  ) {
    const fm = nextJob.resultMeta.flaggedMap;
    const keys = Object.keys(fm);
    const maxIdx = keys.reduce((m, k) => {
      const n = Number(k);
      return Number.isInteger(n) && n > m ? n : m;
    }, -1);
    const arr = maxIdx >= 0 ? new Array(maxIdx + 1).fill(null) : [];
    for (const k of keys) {
      const n = Number(k);
      if (Number.isInteger(n) && n >= 0) arr[n] = fm[k];
    }
    nextJob = {
      ...nextJob,
      resultMeta: {
        ...nextJob.resultMeta,
        flaggedMap: arr,
      },
    };
  }

  // In-progress, finalizing, and ended views do not render the raw questions array
  // (QuizDetailView loads quiz questions separately). Omitting it avoids TgCloud RPC payload limits.
  if (nextJob.status === 'in_progress' || nextJob.status === 'finalizing' || nextJob.status === 'ended') {
    return { ...nextJob, questions: [] };
  }
  return nextJob;
}

export default async function (input, ctx) {
  const callerId = ctx?.initData?.user?.id ? Number(ctx.initData.user.id) : 0;
  const callerIsAdmin = isUserAdmin(callerId);
  const enforced = callerId ? await isSubscriptionEnforcedForUser(callerId) : false;
  const action = input?.action;
  const isUserOwnList = action === 'list' && Boolean(input?.mineOnly) && callerId > 0;
  if (!callerIsAdmin && !enforced && !isUserOwnList) {
    throw new EndpointError('Access denied', { code: 'FORBIDDEN' });
  }

  switch (action) {
    case 'list': {
      try {
        const onlyOwner = !callerIsAdmin || Boolean(input?.mineOnly);
        const pageSize = Math.max(1, Math.min(100, Number(input?.limit) || 20));
        const page = Math.max(0, parseInt(input?.page, 10) || 0);
        const [jobs, total] = await Promise.all([
          listBatchJobs(callerId, pageSize, { onlyOwner, page }),
          countBatchJobs(callerId, { onlyOwner }),
        ]);
        return { jobs, total, page, pageSize };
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
        if (!callerIsAdmin && Number(job.ownerId) !== callerId) {
          throw new EndpointError('Access denied', { code: 'FORBIDDEN' });
        }
        return { job: sanitizeJobResponse(job) };
      } catch (err) {
        throw wrapServiceError(err, 'Failed to load batch job');
      }
    }

    case 'start': {
      const jobId = parseValidJobId(input?.jobId ?? input?.id);
      try {
        const existing = await getBatchJob(jobId, { lightweight: true });
        if (!existing) {
          throw new EndpointError('Batch job not found', { code: 'NOT_FOUND' });
        }
        if (!callerIsAdmin && Number(existing.ownerId) !== callerId) {
          throw new EndpointError('Access denied', { code: 'FORBIDDEN' });
        }
        const aiCheck = await checkAiQuota(callerId);
        if (!aiCheck.allowed) {
          return {
            success: false,
            code: 'SUBSCRIPTION_REQUIRED',
            error: 'Subscription or AI quota required',
          };
        }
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
        const existing = await getBatchJob(jobId, { lightweight: true });
        if (!existing) {
          throw new EndpointError('Batch job not found', { code: 'NOT_FOUND' });
        }
        if (!callerIsAdmin && Number(existing.ownerId) !== callerId) {
          throw new EndpointError('Access denied', { code: 'FORBIDDEN' });
        }
        const job = await syncBatchJob(jobId, lang);
        return { job: sanitizeJobResponse(job) };
      } catch (err) {
        throw wrapServiceError(err, 'Failed to sync batch job');
      }
    }

    case 'export_txt': {
      const jobId = parseValidJobId(input?.jobId ?? input?.id);
      try {
        const existing = await getBatchJob(jobId, { lightweight: true });
        if (!existing) {
          throw new EndpointError('Batch job not found', { code: 'NOT_FOUND' });
        }
        if (!callerIsAdmin && Number(existing.ownerId) !== callerId) {
          throw new EndpointError('Access denied', { code: 'FORBIDDEN' });
        }
        const { filename, bytes } = await exportBatchMarkedDocx(jobId);
        if (input?.sendToChat) {
          if (!api || typeof api.sendDocument !== 'function' || typeof InputFile !== 'function') {
            throw new EndpointError('Bot file delivery unavailable', { code: 'UNAVAILABLE' });
          }
          await api.sendDocument({
            chat_id: callerId,
            document: new InputFile(bytes, filename, {
              type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
            }),
            caption: `📄 <b>${filename}</b>`,
            parse_mode: 'HTML',
          });
          return { sent: true, filename };
        }
        const txt = await exportBatchMarkedTxt(jobId);
        return { filename: txt.filename, content: txt.content };
      } catch (err) {
        throw wrapServiceError(err, 'Failed to export docx');
      }
    }

    case 'delete': {
      const jobId = parseValidJobId(input?.jobId ?? input?.id);
      try {
        const existing = await getBatchJob(jobId, { lightweight: true });
        if (!existing) {
          throw new EndpointError('Batch job not found', { code: 'NOT_FOUND' });
        }
        if (!callerIsAdmin && Number(existing.ownerId) !== callerId) {
          throw new EndpointError('Access denied', { code: 'FORBIDDEN' });
        }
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

