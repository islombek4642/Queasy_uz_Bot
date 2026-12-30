// tgcloud/lib/services/ai_batch_service.js
// Admin-only AI Batch Answer Resolver persistence & orchestration (Turso HTTP + local Drizzle SQLite)

import * as sdkModule from 'sdk';
import { db } from 'sdk';
import { eq, and, or, desc, inArray, sql } from 'sdk/db';
import { aiBatchJobs } from '../../schema.js';
import { CONFIG } from '../constants/config.js';
import { getMessage } from '../constants/messages.js';
import turso, { TursoClient } from '../turso_client.js';
import { createQuiz, getQuizById } from './quiz_service.js';
import { buildDocxFromLines, buildDocxFromQuestions } from '../utils/docx_builder.js';
import { checkAiQuota, consumeAiQuota } from './subscription_service.js';
import { getUser } from './user_service.js';
import { getQuizCardKeyboard } from '../keyboards/quiz_keyboard.js';
import { isUserAdmin } from './admin_service.js';
import { sanitizeQuestionText, sanitizeOptionsList } from '../parsers/sanitizer.js';
import {
  chunkQuestionsForBatch,
  buildBatchRequests,
  createAnthropicBatch,
  retrieveAnthropicBatch,
  fetchAnthropicBatchResults,
  mergeBatchResults,
  formatMarkedQuestionsTxt,
  formatMarkedQuestionsLegacyLines,
} from '../ai/claude_batch.js';

export const STALE_LOCK_SECONDS = 120;

const TURSO_AI_BATCH_DDL = [
  `CREATE TABLE IF NOT EXISTS ai_batch_jobs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    owner_id INTEGER NOT NULL,
    batch_id TEXT,
    title TEXT NOT NULL,
    model TEXT NOT NULL DEFAULT 'claude-opus-5-5',
    status TEXT NOT NULL DEFAULT 'draft',
    total_questions INTEGER NOT NULL,
    total_chunks INTEGER NOT NULL DEFAULT 0,
    succeeded_chunks INTEGER NOT NULL DEFAULT 0,
    questions_json TEXT NOT NULL,
    result_meta_json TEXT,
    quiz_id INTEGER,
    error_message TEXT,
    created_at INTEGER DEFAULT (unixepoch()),
    updated_at INTEGER DEFAULT (unixepoch())
  )`,
  `CREATE INDEX IF NOT EXISTS idx_ai_batch_jobs_owner_id ON ai_batch_jobs (owner_id)`,
  `CREATE INDEX IF NOT EXISTS idx_ai_batch_jobs_status ON ai_batch_jobs (status)`,
];

let _tursoTableReady = false;
let _tursoTablePromise = null;

let _localTableReady = false;
let _localTablePromise = null;

/**
 * Lazily creates `ai_batch_jobs` and its indexes in Turso once per V8 isolate.
 */
export async function ensureTursoAiBatchTable() {
  if (_tursoTableReady) return;
  if (_tursoTablePromise) return await _tursoTablePromise;

  _tursoTablePromise = (async () => {
    try {
      if (
        typeof turso.batch === 'function' &&
        turso.run === TursoClient.prototype.run
      ) {
        await turso.batch(TURSO_AI_BATCH_DDL);
      } else {
        for (const ddl of TURSO_AI_BATCH_DDL) {
          await turso.run(ddl);
        }
      }
      _tursoTableReady = true;
    } catch (err) {
      _tursoTablePromise = null;
      throw err;
    }
  })();

  return await _tursoTablePromise;
}

async function ensureLocalAiBatchTable() {
  if (_localTableReady) return;
  if (_localTablePromise) return await _localTablePromise;

  _localTablePromise = (async () => {
    try {
      await db.run(sql`CREATE TABLE IF NOT EXISTS ai_batch_jobs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        owner_id INTEGER NOT NULL,
        batch_id TEXT,
        title TEXT NOT NULL,
        model TEXT NOT NULL DEFAULT 'claude-opus-5-5',
        status TEXT NOT NULL DEFAULT 'draft',
        total_questions INTEGER NOT NULL,
        total_chunks INTEGER NOT NULL DEFAULT 0,
        succeeded_chunks INTEGER NOT NULL DEFAULT 0,
        questions_json TEXT NOT NULL,
        result_meta_json TEXT,
        quiz_id INTEGER,
        error_message TEXT,
        created_at INTEGER DEFAULT (unixepoch()),
        updated_at INTEGER DEFAULT (unixepoch())
      )`);
      await db.run(sql`CREATE INDEX IF NOT EXISTS idx_ai_batch_jobs_owner_id ON ai_batch_jobs (owner_id)`);
      await db.run(sql`CREATE INDEX IF NOT EXISTS idx_ai_batch_jobs_status ON ai_batch_jobs (status)`);
      _localTableReady = true;
    } catch {
      // Ignore on mocked db in unit tests or read-only local adapters
      _localTablePromise = null;
    }
  })();

  return await _localTablePromise;
}

/**
 * Resets lazy DDL cache flags (primarily for isolated unit test runs).
 */
export function resetAiBatchTableInitState() {
  _tursoTableReady = false;
  _tursoTablePromise = null;
  _localTableReady = false;
  _localTablePromise = null;
}

function getAffectedRows(res) {
  if (!res || typeof res !== 'object') return 0;
  if (typeof res.rowsAffected === 'number') return res.rowsAffected;
  if (typeof res.changes === 'number') return res.changes;
  if (typeof res.meta?.changes === 'number') return res.meta.changes;
  return 0;
}

function normalizeTimestamp(val) {
  if (val === null || val === undefined) return null;
  if (val instanceof Date) return Math.floor(val.getTime() / 1000);
  const num = Number(val);
  return Number.isFinite(num) ? num : null;
}

function safeParseJson(raw, fallback = null) {
  if (raw === null || raw === undefined || raw === '') return fallback;
  if (typeof raw === 'object') return raw;
  try {
    return JSON.parse(String(raw));
  } catch {
    return fallback;
  }
}

function mapJobSummary(row) {
  if (!row) return null;
  const rawQuizId = row.quiz_id !== undefined ? row.quiz_id : row.quizId;
  const quizId =
    rawQuizId !== null && rawQuizId !== undefined ? Number(rawQuizId) : null;
  const resultMeta = safeParseJson(
    row.result_meta_json !== undefined ? row.result_meta_json : row.resultMetaJson,
    null
  );

  return {
    id: Number(row.id),
    ownerId: Number(row.owner_id !== undefined ? row.owner_id : row.ownerId || 0),
    batchId: (row.batch_id !== undefined ? row.batch_id : row.batchId) || null,
    title: String(row.title || ''),
    model: String(row.model || CONFIG.AI?.MODEL || 'claude-opus-5-5'),
    status: String(row.status || 'draft'),
    totalQuestions: Number(
      row.total_questions !== undefined ? row.total_questions : row.totalQuestions || 0
    ),
    totalChunks: Number(
      row.total_chunks !== undefined ? row.total_chunks : row.totalChunks || 0
    ),
    succeededChunks: Number(
      row.succeeded_chunks !== undefined ? row.succeeded_chunks : row.succeededChunks || 0
    ),
    quizId,
    resultMeta,
    dominantOptionCount: resultMeta?.dominantOptionCount ?? null,
    anomalousOptionItems: Array.isArray(resultMeta?.anomalousOptionItems)
      ? resultMeta.anomalousOptionItems
      : [],
    errorMessage:
      (row.error_message !== undefined ? row.error_message : row.errorMessage) ?? null,
    createdAt: normalizeTimestamp(
      row.created_at !== undefined ? row.created_at : row.createdAt
    ),
    updatedAt: normalizeTimestamp(
      row.updated_at !== undefined ? row.updated_at : row.updatedAt
    ),
  };
}

function mapJobDetail(row) {
  if (!row) return null;
  const summary = mapJobSummary(row);
  const rawQuestions =
    row.questions_json !== undefined ? row.questions_json : row.questionsJson;
  const parsedQuestions = safeParseJson(rawQuestions, []);

  return {
    ...summary,
    questions: Array.isArray(parsedQuestions) ? parsedQuestions : [],
  };
}

function escapeTelegramHtmlText(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function isStaleSubmittingLock(job, nowSec = Math.floor(Date.now() / 1000)) {
  if (!job || job.status !== 'submitting' || job.batchId) return false;
  if (job.updatedAt === null || job.updatedAt === undefined) return true;
  return nowSec - job.updatedAt >= STALE_LOCK_SECONDS;
}

function isStaleFinalizingLock(job, nowSec = Math.floor(Date.now() / 1000)) {
  if (!job || job.status !== 'finalizing' || job.quizId) return false;
  if (job.updatedAt === null || job.updatedAt === undefined) return true;
  return nowSec - job.updatedAt >= STALE_LOCK_SECONDS;
}

async function updateJobFields(jobId, updates, onlyIfStatus = null) {
  const id = Number(jobId);
  const statusGuardList = Array.isArray(onlyIfStatus)
    ? onlyIfStatus
    : onlyIfStatus
      ? [onlyIfStatus]
      : null;

  if (CONFIG.TURSO?.ENABLED) {
    try {
      await ensureTursoAiBatchTable();
      const setClauses = ['updated_at = unixepoch()'];
      const params = [];

      if (updates.batchId !== undefined) {
        setClauses.push('batch_id = ?');
        params.push(updates.batchId);
      }
      if (updates.status !== undefined) {
        setClauses.push('status = ?');
        params.push(updates.status);
      }
      if (updates.totalChunks !== undefined) {
        setClauses.push('total_chunks = ?');
        params.push(updates.totalChunks);
      }
      if (updates.succeededChunks !== undefined) {
        setClauses.push('succeeded_chunks = ?');
        params.push(updates.succeededChunks);
      }
      if (updates.questionsJson !== undefined) {
        setClauses.push('questions_json = ?');
        params.push(updates.questionsJson);
      }
      if (updates.resultMetaJson !== undefined) {
        setClauses.push('result_meta_json = ?');
        params.push(updates.resultMetaJson);
      }
      if (updates.quizId !== undefined) {
        setClauses.push('quiz_id = ?');
        params.push(updates.quizId);
      }
      if (updates.errorMessage !== undefined) {
        setClauses.push('error_message = ?');
        params.push(updates.errorMessage);
      }

      let whereSql = 'WHERE id = ?';
      params.push(id);
      if (statusGuardList && statusGuardList.length === 1) {
        whereSql += ' AND status = ?';
        params.push(statusGuardList[0]);
      } else if (statusGuardList && statusGuardList.length > 1) {
        whereSql += ` AND status IN (${statusGuardList.map(() => '?').join(', ')})`;
        params.push(...statusGuardList);
      }

      await turso.run(
        `UPDATE ai_batch_jobs SET ${setClauses.join(', ')} ${whereSql}`,
        params
      );
      return;
    } catch (err) {
      console.warn('[ai_batch_service] Turso updateJobFields fallback to local db:', err.message);
    }
  }

  await ensureLocalAiBatchTable();
  const data = { updatedAt: new Date() };
  if (updates.batchId !== undefined) data.batchId = updates.batchId;
  if (updates.status !== undefined) data.status = updates.status;
  if (updates.totalChunks !== undefined) data.totalChunks = updates.totalChunks;
  if (updates.succeededChunks !== undefined) data.succeededChunks = updates.succeededChunks;
  if (updates.questionsJson !== undefined) data.questionsJson = updates.questionsJson;
  if (updates.resultMetaJson !== undefined) data.resultMetaJson = updates.resultMetaJson;
  if (updates.quizId !== undefined) data.quizId = updates.quizId;
  if (updates.errorMessage !== undefined) data.errorMessage = updates.errorMessage;

  let condition = eq(aiBatchJobs.id, id);
  if (statusGuardList && statusGuardList.length === 1) {
    condition = and(condition, eq(aiBatchJobs.status, statusGuardList[0]));
  } else if (statusGuardList && statusGuardList.length > 1) {
    condition = and(condition, inArray(aiBatchJobs.status, statusGuardList));
  }

  await db.update(aiBatchJobs).set(data).where(condition).run();
}

async function acquireSubmittingLock(jobId) {
  const id = Number(jobId);
  const staleCutoff = Math.floor(Date.now() / 1000) - STALE_LOCK_SECONDS;

  if (CONFIG.TURSO?.ENABLED) {
    try {
      await ensureTursoAiBatchTable();
      const res = await turso.run(
        `UPDATE ai_batch_jobs SET status = 'submitting', error_message = NULL, updated_at = unixepoch() WHERE id = ? AND (status IN ('draft', 'failed') OR (status = 'submitting' AND batch_id IS NULL AND (updated_at IS NULL OR updated_at <= ?)))`,
        [id, staleCutoff]
      );
      return getAffectedRows(res) > 0;
    } catch (err) {
      console.warn('[ai_batch_service] Turso acquireSubmittingLock fallback to local db:', err.message);
    }
  }

  await ensureLocalAiBatchTable();
  const res = await db
    .update(aiBatchJobs)
    .set({ status: 'submitting', errorMessage: null, updatedAt: new Date() })
    .where(
      and(
        eq(aiBatchJobs.id, id),
        or(
          inArray(aiBatchJobs.status, ['draft', 'failed']),
          and(
            eq(aiBatchJobs.status, 'submitting'),
            sql`batch_id IS NULL`,
            sql`(updated_at IS NULL OR updated_at <= ${staleCutoff})`
          )
        )
      )
    )
    .run();

  return getAffectedRows(res) > 0;
}

async function acquireFinalizingLock(jobId) {
  const id = Number(jobId);
  const staleCutoff = Math.floor(Date.now() / 1000) - STALE_LOCK_SECONDS;

  if (CONFIG.TURSO?.ENABLED) {
    try {
      await ensureTursoAiBatchTable();
      const res = await turso.run(
        `UPDATE ai_batch_jobs SET status = 'finalizing', updated_at = unixepoch() WHERE id = ? AND quiz_id IS NULL AND (status = 'in_progress' OR (status = 'finalizing' AND (updated_at IS NULL OR updated_at <= ?)))`,
        [id, staleCutoff]
      );
      return getAffectedRows(res) > 0;
    } catch (err) {
      console.warn('[ai_batch_service] Turso acquireFinalizingLock fallback to local db:', err.message);
    }
  }

  await ensureLocalAiBatchTable();
  const res = await db
    .update(aiBatchJobs)
    .set({ status: 'finalizing', updatedAt: new Date() })
    .where(
      and(
        eq(aiBatchJobs.id, id),
        sql`quiz_id IS NULL`,
        or(
          eq(aiBatchJobs.status, 'in_progress'),
          and(
            eq(aiBatchJobs.status, 'finalizing'),
            sql`(updated_at IS NULL OR updated_at <= ${staleCutoff})`
          )
        )
      )
    )
    .run();

  return getAffectedRows(res) > 0;
}

/**
 * Saves an answerless quiz draft in `ai_batch_jobs` with `status: 'draft'`.
 */
export async function createBatchDraft(
  ownerId,
  {
    title,
    questions,
    dominantOptionCount = null,
    anomalousOptionItems = [],
    mode = 'resolve',
  } = {}
) {
  if (!Array.isArray(questions) || questions.length === 0) {
    throw new Error('Questions array cannot be empty');
  }

  const resolvedMode = mode === 'generate' ? 'generate' : 'resolve';
  const minOptions = resolvedMode === 'generate' ? 0 : (CONFIG.POLL?.MIN_OPTIONS || 2);
  const maxOptions = CONFIG.POLL?.MAX_OPTIONS || 12;
  const sanitizedQuestions = [];

  for (let i = 0; i < questions.length; i++) {
    const q = questions[i];
    if (!q) continue;

    const rawQText = String(q.questionText || '');
    const imgMatch = rawQText.match(/<img[^>]*src=["']([^"']+)["'][^>]*>/i);
    const resolvedPhoto = q.photoFileId || q.imageUrl || (imgMatch ? imgMatch[1] : null);
    const cleanQ = sanitizeQuestionText(rawQText).trim();
    const rawOpts = Array.isArray(q.options) ? q.options : [];
    const cleanOpts = resolvedMode === 'generate' && rawOpts.length === 0
      ? []
      : sanitizeOptionsList(rawOpts)
          .map((opt) =>
            opt && typeof opt === 'object'
              ? String(opt.text || '').trim()
              : String(opt || '').trim()
          )
          .filter(Boolean)
          .slice(0, maxOptions);

    if ((!cleanQ && !resolvedPhoto) || cleanOpts.length < minOptions) {
      continue;
    }

    const sanitizedItem = {
      questionText: cleanQ || '🖼️',
      options: cleanOpts,
      correctOptionId: -1,
      orderIndex: sanitizedQuestions.length,
    };
    if (q.explanation) sanitizedItem.explanation = q.explanation;
    if (resolvedPhoto) sanitizedItem.photoFileId = resolvedPhoto;
    if (q.photoCaption) sanitizedItem.photoCaption = q.photoCaption;

    sanitizedQuestions.push(sanitizedItem);
  }

  if (sanitizedQuestions.length === 0) {
    throw new Error('No valid questions after sanitization');
  }

  const maxAiQ = CONFIG.AI?.MAX_QUESTIONS_PER_BATCH || 500;
  let truncatedCount = 0;
  if (sanitizedQuestions.length > maxAiQ) {
    truncatedCount = sanitizedQuestions.length - maxAiQ;
    sanitizedQuestions.length = maxAiQ;
  }

  let resolvedDominant = dominantOptionCount ?? null;
  let resolvedAnomalous = Array.isArray(anomalousOptionItems) ? anomalousOptionItems : [];

  if (sanitizedQuestions.length >= 5) {
    resolvedDominant = null;
    resolvedAnomalous = [];
    const freq = new Map();
    for (const q of sanitizedQuestions) {
      const c = q.options.length;
      freq.set(c, (freq.get(c) || 0) + 1);
    }
    let bestCount = null;
    let bestFreq = 0;
    for (const [optCount, count] of freq.entries()) {
      if (count > bestFreq) {
        bestFreq = count;
        bestCount = optCount;
      }
    }
    if (bestCount !== null && bestFreq / sanitizedQuestions.length >= 0.7) {
      resolvedDominant = bestCount;
      resolvedAnomalous = sanitizedQuestions
        .filter((q) => q.options.length !== bestCount)
        .map((q) => ({ index: q.orderIndex + 1, count: q.options.length }));
    }
  }

  const uid = Number(ownerId) || 0;
  const cleanTitle = String(title || 'Quiz').trim().slice(0, 200) || 'Quiz';
  const model = CONFIG.AI?.MODEL || 'claude-opus-5-5';
  const totalQuestions = sanitizedQuestions.length;
  const questionsJson = JSON.stringify(sanitizedQuestions);
  const resultMeta = {
    mode: resolvedMode,
    truncatedCount,
    dominantOptionCount: resolvedDominant,
    anomalousOptionItems: resolvedAnomalous,
  };
  const resultMetaJson = JSON.stringify(resultMeta);
  const nowSec = Math.floor(Date.now() / 1000);

  if (CONFIG.TURSO?.ENABLED) {
    try {
      await ensureTursoAiBatchTable();
      const ins = await turso.run(
        `INSERT INTO ai_batch_jobs (
          owner_id, batch_id, title, model, status, total_questions,
          total_chunks, succeeded_chunks, questions_json, result_meta_json,
          quiz_id, error_message, created_at, updated_at
        ) VALUES (?, NULL, ?, ?, 'draft', ?, 0, 0, ?, ?, NULL, NULL, unixepoch(), unixepoch())`,
        [uid, cleanTitle, model, totalQuestions, questionsJson, resultMetaJson]
      );

      const insertedId = Number(ins?.lastInsertRowid || 0);
      if (!insertedId) {
        throw new Error('Failed to insert ai_batch_jobs draft into Turso');
      }

      const row = await turso.get('SELECT * FROM ai_batch_jobs WHERE id = ?', [insertedId]);
      if (row) return mapJobDetail(row);

      return mapJobDetail({
        id: insertedId,
        owner_id: uid,
        batch_id: null,
        title: cleanTitle,
        model,
        status: 'draft',
        total_questions: totalQuestions,
        total_chunks: 0,
        succeeded_chunks: 0,
        questions_json: questionsJson,
        result_meta_json: resultMetaJson,
        quiz_id: null,
        error_message: null,
        created_at: nowSec,
        updated_at: nowSec,
      });
    } catch (err) {
      console.warn('[ai_batch_service] Turso createBatchDraft fallback to local db:', err.message);
    }
  }

  await ensureLocalAiBatchTable();
  const now = new Date();
  const inserted = await db
    .insert(aiBatchJobs)
    .values({
      ownerId: uid,
      batchId: null,
      title: cleanTitle,
      model,
      status: 'draft',
      totalQuestions,
      totalChunks: 0,
      succeededChunks: 0,
      questionsJson,
      resultMetaJson,
      quizId: null,
      errorMessage: null,
      createdAt: now,
      updatedAt: now,
    })
    .returning();

  let insertedRow = inserted && inserted[0] ? inserted[0] : null;
  if (!insertedRow && inserted?.lastInsertRowid) {
    const rowId = Number(inserted.lastInsertRowid);
    insertedRow = await db
      .select()
      .from(aiBatchJobs)
      .where(eq(aiBatchJobs.id, rowId))
      .get();
  }

  if (!insertedRow) {
    throw new Error('Failed to create AI batch draft');
  }

  return mapJobDetail(insertedRow);
}

let _lastDraftPruneAt = 0;

/**
 * Deletes AI batch jobs stuck in 'draft' ("Tasdiqlash kutilmoqda") older than maxAgeSeconds (default 24h)
 * from both the database (Mini App) and the bot chat message.
 */
export async function pruneExpiredDraftBatchJobs(maxAgeSeconds = 24 * 3600) {
  const cutoff = Math.floor(Date.now() / 1000) - Math.max(60, Number(maxAgeSeconds) || 24 * 3600);
  const tgApi = sdkModule.api || sdkModule.default?.api;
  let expiredRows = [];

  if (CONFIG.TURSO?.ENABLED) {
    try {
      await ensureTursoAiBatchTable();
      expiredRows = (await turso.all(
        `SELECT id, owner_id as ownerId, result_meta_json as resultMetaJson
         FROM ai_batch_jobs
         WHERE status = 'draft' AND created_at < ?
         LIMIT 50`,
        [cutoff]
      )) || [];
    } catch (err) {
      console.warn('[ai_batch_service] pruneExpiredDraftBatchJobs query failed:', err?.message || err);
      return 0;
    }
  } else {
    try {
      await ensureLocalAiBatchTable();
      expiredRows = await db
        .select({ id: aiBatchJobs.id, ownerId: aiBatchJobs.ownerId, resultMetaJson: aiBatchJobs.resultMetaJson })
        .from(aiBatchJobs)
        .where(and(eq(aiBatchJobs.status, 'draft'), sql`${aiBatchJobs.createdAt} < ${cutoff}`))
        .limit(50)
        .all();
    } catch (err) {
      console.warn('[ai_batch_service] local pruneExpiredDraftBatchJobs query failed:', err?.message || err);
      return 0;
    }
  }

  if (!expiredRows.length) return 0;

  for (const row of expiredRows) {
    try {
      const meta = row.resultMetaJson ? JSON.parse(row.resultMetaJson) : {};
      const msgId = Number(meta?.sourceMessageId);
      const ownerId = Number(row.ownerId);
      if (ownerId > 0 && Number.isInteger(msgId) && msgId > 0 && tgApi) {
        let deletedMsg = false;
        if (typeof tgApi.deleteMessage === 'function') {
          try {
            await tgApi.deleteMessage({ chat_id: ownerId, message_id: msgId });
            deletedMsg = true;
          } catch {}
        }
        if (!deletedMsg) {
          await editSourceInlineReplyMarkup({ ownerId, resultMeta: meta }, { inline_keyboard: [] }, tgApi);
        }
      }
    } catch {}
  }

  const ids = expiredRows.map((r) => Number(r.id)).filter((n) => Number.isInteger(n) && n > 0);
  if (ids.length === 0) return 0;

  if (CONFIG.TURSO?.ENABLED) {
    const placeholders = ids.map(() => '?').join(',');
    await turso.run(`DELETE FROM ai_batch_jobs WHERE id IN (${placeholders}) AND status = 'draft'`, ids);
  } else {
    await db.delete(aiBatchJobs).where(and(inArray(aiBatchJobs.id, ids), eq(aiBatchJobs.status, 'draft')));
  }
  return ids.length;
}

async function maybePruneExpiredDrafts() {
  const now = Date.now();
  if (now - _lastDraftPruneAt < 15 * 60 * 1000) return;
  _lastDraftPruneAt = now;
  try {
    await pruneExpiredDraftBatchJobs(24 * 3600);
  } catch {}
}

/**
 * Lists recent AI batch jobs across the shared Admin Panel (without heavy `questions` payload).
 */
export async function listBatchJobs(ownerId = null, limit = 20, { onlyOwner = false, page = 0 } = {}) {
  await maybePruneExpiredDrafts();
  const requestedLimit =
    ownerId && typeof ownerId === 'object' && ownerId.limit !== undefined
      ? ownerId.limit
      : limit;
  const safeLimit = Math.max(1, Math.min(100, Number(requestedLimit) || 20));
  const safePage = Math.max(0, parseInt(page, 10) || 0);
  const offset = safePage * safeLimit;
  const filterUid = onlyOwner && Number(ownerId) > 0 ? Number(ownerId) : 0;

  if (CONFIG.TURSO?.ENABLED) {
    let lastErr = null;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        await ensureTursoAiBatchTable();
        const rows = filterUid
          ? await turso.all(
              `SELECT
                id, owner_id, batch_id, title, model, status,
                total_questions, total_chunks, succeeded_chunks,
                result_meta_json, quiz_id, error_message, created_at, updated_at
              FROM ai_batch_jobs
              WHERE owner_id = ?
              ORDER BY id DESC
              LIMIT ? OFFSET ?`,
              [filterUid, safeLimit, offset]
            )
          : await turso.all(
              `SELECT
                id, owner_id, batch_id, title, model, status,
                total_questions, total_chunks, succeeded_chunks,
                result_meta_json, quiz_id, error_message, created_at, updated_at
              FROM ai_batch_jobs
              ORDER BY id DESC
              LIMIT ? OFFSET ?`,
              [safeLimit, offset]
            );
        return rows.map((row) => {
          const summary = mapJobSummary(row);
          if (summary?.resultMeta?.flaggedMap) {
            const { flaggedMap: _omit, ...restMeta } = summary.resultMeta;
            summary.resultMeta = restMeta;
          }
          return summary;
        });
      } catch (err) {
        lastErr = err;
        console.warn(`[ai_batch_service] Turso listBatchJobs attempt ${attempt + 1} failed:`, err.message);
      }
    }
    throw lastErr;
  }

  await ensureLocalAiBatchTable();
  const baseQuery = db
    .select({
      id: aiBatchJobs.id,
      ownerId: aiBatchJobs.ownerId,
      batchId: aiBatchJobs.batchId,
      title: aiBatchJobs.title,
      model: aiBatchJobs.model,
      status: aiBatchJobs.status,
      totalQuestions: aiBatchJobs.totalQuestions,
      totalChunks: aiBatchJobs.totalChunks,
      succeededChunks: aiBatchJobs.succeededChunks,
      resultMetaJson: aiBatchJobs.resultMetaJson,
      quizId: aiBatchJobs.quizId,
      errorMessage: aiBatchJobs.errorMessage,
      createdAt: aiBatchJobs.createdAt,
      updatedAt: aiBatchJobs.updatedAt,
    })
    .from(aiBatchJobs);
  const rows = await (filterUid ? baseQuery.where(eq(aiBatchJobs.ownerId, filterUid)) : baseQuery)
    .orderBy(desc(aiBatchJobs.id))
    .limit(safeLimit)
    .offset(offset)
    .all();
  return rows.map((row) => mapJobSummary(row));
}

export async function countBatchJobs(ownerId = null, { onlyOwner = false } = {}) {
  const filterUid = onlyOwner && Number(ownerId) > 0 ? Number(ownerId) : 0;
  if (CONFIG.TURSO?.ENABLED) {
    await ensureTursoAiBatchTable();
    const row = filterUid
      ? await turso.get('SELECT COUNT(*) as c FROM ai_batch_jobs WHERE owner_id = ?', [filterUid])
      : await turso.get('SELECT COUNT(*) as c FROM ai_batch_jobs');
    return Number(row?.c || 0);
  }
  await ensureLocalAiBatchTable();
  const rows = await (filterUid
    ? db.select({ id: aiBatchJobs.id }).from(aiBatchJobs).where(eq(aiBatchJobs.ownerId, filterUid))
    : db.select({ id: aiBatchJobs.id }).from(aiBatchJobs)
  ).all();
  return rows.length;
}

/**
 * Loads a single AI batch job with parsed `questions` and `resultMeta`.
 * Does not restrict by `ownerId` so all configured Admins share visibility in Admin Panel.
 */
export async function getBatchJob(jobId, opts = null) {
  const id = Number(jobId);
  if (!Number.isInteger(id) || id <= 0) return null;

  const lightweight = Boolean(opts && typeof opts === 'object' && opts.lightweight);

  if (CONFIG.TURSO?.ENABLED) {
    let lastErr = null;
    const sqlQuery = lightweight
      ? `SELECT
          id, owner_id, batch_id, title, model, status,
          total_questions, total_chunks, succeeded_chunks,
          CASE WHEN status IN ('draft', 'failed', 'submitting') THEN questions_json ELSE '[]' END AS questions_json,
          result_meta_json, quiz_id, error_message, created_at, updated_at
        FROM ai_batch_jobs WHERE id = ?`
      : 'SELECT * FROM ai_batch_jobs WHERE id = ?';

    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        await ensureTursoAiBatchTable();
        const row = await turso.get(sqlQuery, [id]);
        return row ? mapJobDetail(row) : null;
      } catch (err) {
        lastErr = err;
        console.warn(`[ai_batch_service] Turso getBatchJob attempt ${attempt + 1} failed:`, err.message);
      }
    }
    throw lastErr;
  }

  await ensureLocalAiBatchTable();
  const row = await db
    .select()
    .from(aiBatchJobs)
    .where(eq(aiBatchJobs.id, id))
    .get();

  return row ? mapJobDetail(row) : null;
}

/**
 * Atomically transitions a draft/failed job to `submitting` and creates an Anthropic Message Batch.
 */
export async function startBatchJob(jobId, _ownerId = null) {
  const apiKey = String(CONFIG.AI?.ANTHROPIC_API_KEY || '').trim();
  if (!apiKey) {
    throw new Error('ANTHROPIC_API_KEY is not configured');
  }

  const id = Number(jobId);
  if (!Number.isInteger(id) || id <= 0) {
    throw new Error('Invalid batch job ID');
  }

  const job = await getBatchJob(id);
  if (!job) {
    throw new Error('Batch job not found');
  }

  const canStart =
    job.status === 'draft' ||
    job.status === 'failed' ||
    isStaleSubmittingLock(job);
  if (!canStart) {
    return job;
  }

  if (!Array.isArray(job.questions) || job.questions.length === 0) {
    throw new Error('Batch job contains no questions');
  }

  const locked = await acquireSubmittingLock(id);
  if (!locked) {
    const current = await getBatchJob(id);
    if (!current) throw new Error('Batch job not found');
    return current;
  }

  let submittedBatchId = null;
  let submittedChunksCount = 0;

  try {
    const mode = job.resultMeta?.mode === 'generate' ? 'generate' : 'resolve';
    const chunkSize = mode === 'generate' ? 12 : (CONFIG.AI?.CHUNK_SIZE || 25);
    const chunks = chunkQuestionsForBatch(job.questions, chunkSize);
    const model = job.model || CONFIG.AI?.MODEL || 'claude-opus-5-5';
    const requests = buildBatchRequests(chunks, model, { mode });
    const batch = await createAnthropicBatch(apiKey, requests);

    if (!batch || !batch.id) {
      throw new Error('Anthropic Batch API did not return a batch id');
    }

    submittedBatchId = batch.id;
    submittedChunksCount = chunks.length;
    const submittedAt = Math.floor(Date.now() / 1000);
    const existingStartMeta =
      job.resultMeta && typeof job.resultMeta === 'object' ? job.resultMeta : {};
    const nextStartMeta = {
      ...existingStartMeta,
      mode,
      submittedAt,
    };

    await updateJobFields(id, {
      batchId: submittedBatchId,
      status: 'in_progress',
      totalChunks: submittedChunksCount,
      succeededChunks: 0,
      resultMetaJson: JSON.stringify(nextStartMeta),
      errorMessage: null,
    });

    await updateSourceInlineButtonToCheck({
      ...job,
      resultMeta: nextStartMeta,
    });

    // Schedule automatic background sync so quiz is created & sent even without manual "Check" click
    try {
      const sdkTasks = sdkModule.tasks || sdkModule.default?.tasks;
      if (sdkTasks && typeof sdkTasks.enqueue === 'function') {
        await sdkTasks.enqueue('syncAiBatchTask', { jobId: id, attempt: 1 }, { delay: 30 });
      }
    } catch (taskErr) {
      console.warn('[ai_batch_service] Failed to enqueue syncAiBatchTask:', taskErr?.message || taskErr);
    }
  } catch (err) {
    const errorMessage = String(err?.message || err || 'Failed to submit Anthropic batch').slice(0, 1000);
    await updateJobFields(
      id,
      {
        status: 'failed',
        errorMessage,
      },
      'submitting'
    );
    throw err;
  }

  try {
    const refreshed = await getBatchJob(id);
    if (refreshed) return refreshed;
  } catch {
    // Fallback to merged job object if post-commit read fails
  }

  return {
    ...job,
    batchId: submittedBatchId,
    status: 'in_progress',
    totalChunks: submittedChunksCount,
    succeededChunks: 0,
    errorMessage: null,
    updatedAt: Math.floor(Date.now() / 1000),
  };
}

function resolveSyncArgs(langOrOwnerId, maybeLang, maybeOptions) {
  let explicitLang = null;
  let opts = maybeOptions && typeof maybeOptions === 'object' ? maybeOptions : {};

  if (typeof langOrOwnerId === 'string' && /^[a-zA-Z]{2,5}$/.test(langOrOwnerId.trim())) {
    explicitLang = langOrOwnerId.trim().toUpperCase();
    if (maybeLang && typeof maybeLang === 'object') {
      opts = maybeLang;
    }
  } else if (typeof maybeLang === 'string' && /^[a-zA-Z]{2,5}$/.test(maybeLang.trim())) {
    explicitLang = maybeLang.trim().toUpperCase();
  } else if (langOrOwnerId && typeof langOrOwnerId === 'object') {
    opts = langOrOwnerId;
    if (typeof opts.lang === 'string' && opts.lang.trim()) {
      explicitLang = opts.lang.trim().toUpperCase();
    }
  }

  if (explicitLang && !CONFIG.I18N?.SUPPORTED?.includes(explicitLang)) {
    explicitLang = CONFIG.I18N?.DEFAULT_LANG || 'UZ';
  }

  return { explicitLang, opts };
}

/**
 * Polls Anthropic Message Batches status and idempotently finalizes the Quiz on `ended`.
 */
export async function syncBatchJob(
  jobId,
  lang = null,
  maybeLang = null,
  options = {}
) {
  const id = Number(jobId);
  if (!Number.isInteger(id) || id <= 0) {
    throw new Error('Invalid batch job ID');
  }

  const { explicitLang, opts } = resolveSyncArgs(
    lang,
    maybeLang,
    options
  );

  const job = await getBatchJob(id);
  if (!job) {
    throw new Error('Batch job not found');
  }

  if (job.status === 'ended' && job.quizId) {
    return job;
  }

  const canSync =
    (job.status === 'in_progress' || isStaleFinalizingLock(job)) &&
    Boolean(job.batchId);
  if (!canSync) {
    return job;
  }

  const apiKey = String(CONFIG.AI?.ANTHROPIC_API_KEY || '').trim();
  if (!apiKey) {
    throw new Error('ANTHROPIC_API_KEY is not configured');
  }

  const batch = await retrieveAnthropicBatch(apiKey, job.batchId);
  const counts = batch?.request_counts || {};
  const succeeded = Number(counts.succeeded || 0);
  const processingStatus = batch?.processing_status;

  if (processingStatus !== 'ended') {
    if (processingStatus === 'canceled' || processingStatus === 'expired') {
      await updateJobFields(
        id,
        {
          status: 'failed',
          succeededChunks: succeeded,
          errorMessage: processingStatus,
        },
        ['in_progress', 'finalizing']
      );
    } else {
      await updateJobFields(
        id,
        {
          status: 'in_progress',
          succeededChunks: succeeded,
        },
        ['in_progress', 'finalizing']
      );
    }
    return await getBatchJob(id);
  }

  // processing_status === 'ended': acquire atomic finalization lock so concurrent syncs never create duplicate quizzes
  const locked = await acquireFinalizingLock(id);
  if (!locked) {
    return await getBatchJob(id);
  }

  if (succeeded === 0 || !batch.results_url) {
    await updateJobFields(
      id,
      {
        status: 'failed',
        succeededChunks: succeeded,
        errorMessage: 'Batch ended with 0 succeeded chunks',
      },
      'finalizing'
    );
    return await getBatchJob(id);
  }

  let newQuiz = null;
  let resolvedQuestions = [];
  let meta = null;

  try {
    const mode = job.resultMeta?.mode === 'generate' ? 'generate' : 'resolve';
    const jsonlText = await fetchAnthropicBatchResults(apiKey, batch.results_url);
    const merged = mergeBatchResults(job.questions, jsonlText, mode);
    resolvedQuestions = merged.resolvedQuestions;
    meta = merged.meta;

    newQuiz = await createQuiz(job.ownerId, job.title, resolvedQuestions);
    await consumeAiQuota(job.ownerId);
  } catch (err) {
    // Revert lock back to 'in_progress' (only if still 'finalizing') so the next sync poll can retry
    const errMsg = String(err?.message || err || 'Failed to finalize batch results').slice(0, 1000);
    await updateJobFields(
      id,
      {
        status: 'in_progress',
        succeededChunks: succeeded,
        errorMessage: errMsg,
      },
      'finalizing'
    );
    throw err;
  }

  const existingMeta =
    job.resultMeta && typeof job.resultMeta === 'object' ? job.resultMeta : {};
  const completedAt = Math.floor(Date.now() / 1000);
  const mergedResultMeta = {
    mode: existingMeta.mode || 'resolve',
    dominantOptionCount:
      existingMeta.dominantOptionCount ?? job.dominantOptionCount ?? null,
    anomalousOptionItems: Array.isArray(existingMeta.anomalousOptionItems)
      ? existingMeta.anomalousOptionItems
      : job.anomalousOptionItems || [],
    submittedAt: existingMeta.submittedAt || job.createdAt || completedAt,
    completedAt,
    ...meta,
  };

  await updateJobFields(id, {
    status: 'ended',
    quizId: newQuiz.id,
    succeededChunks: succeeded,
    questionsJson: JSON.stringify(resolvedQuestions),
    resultMetaJson: JSON.stringify(mergedResultMeta),
    errorMessage: null,
  });

  // Notify Admin in Telegram chat with the ready Quiz Card (never roll back quiz creation if sendMessage fails)
  try {
    const tgApi = opts?.api || sdkModule.api || sdkModule.default?.api;
    if (tgApi && typeof tgApi.sendMessage === 'function' && job.ownerId) {
      let userLang = explicitLang;
      if (!userLang) {
        try {
          const ownerUser = await getUser(job.ownerId);
          if (ownerUser?.lang && CONFIG.I18N?.SUPPORTED?.includes(ownerUser.lang)) {
            userLang = ownerUser.lang;
          }
        } catch {
          // ignore lookup errors
        }
      }
      userLang = userLang || CONFIG.I18N?.DEFAULT_LANG || 'UZ';

      const quizForCard = {
        ...newQuiz,
        timeLimit: newQuiz.timeLimit || CONFIG.POLL?.DEFAULT_TIME_LIMIT || 30,
        questionCount: resolvedQuestions.length,
      };

      await tgApi.sendMessage({
        chat_id: job.ownerId,
        text: getMessage('PARSER_SUCCESS', userLang, {
          title: escapeTelegramHtmlText(newQuiz.title),
          total: resolvedQuestions.length,
          time: quizForCard.timeLimit,
        }),
        parse_mode: 'HTML',
        reply_markup: getQuizCardKeyboard(quizForCard, userLang, true, false, null, isUserAdmin(job.ownerId)),
      });
    }
  } catch (notifyErr) {
    console.warn(
      '[ai_batch_service] Quiz Card notification failed (quiz preserved):',
      notifyErr?.message || notifyErr
    );
  }

  // Remove the stale "To'g'ri javobni aniqlash" button from the original _clean.txt message
  await clearSourceInlineButton(job, opts?.api);

  return await getBatchJob(id);
}

async function resolveBatchQuestionsForExport(jobId) {
  const id = Number(jobId);
  if (!Number.isInteger(id) || id <= 0) {
    throw new Error('Invalid batch job ID');
  }

  const job = await getBatchJob(id);
  if (!job) {
    throw new Error('Batch job not found');
  }

  if (!job.quizId && job.status !== 'ended') {
    throw new Error('Batch job is not completed yet');
  }

  let questionsToFormat = Array.isArray(job.questions) ? job.questions : [];
  let baseTitle = job.title || 'quiz';

  if (job.quizId) {
    const quiz = await getQuizById(job.quizId);
    if (quiz) {
      if (quiz.title) baseTitle = quiz.title;
      if (Array.isArray(quiz.questions) && quiz.questions.length > 0) {
        questionsToFormat = quiz.questions;
      }
    }
  }

  const safeBase =
    String(baseTitle || 'quiz')
      .replace(/\.[^/.]+$/, '')
      .replace(/[^a-zA-Z0-9а-яА-ЯёЁўқғҳЎҚҒҲ\s_-]/g, '')
      .trim()
      .replace(/\s+/g, '_')
      .slice(0, 50) || 'quiz';

  return { safeBase, questionsToFormat };
}

/**
 * Exports resolved questions (including any manual edits saved on the created Quiz) as `*`-marked `.txt`.
 */
export async function exportBatchMarkedTxt(jobId, _ownerId = null) {
  const { safeBase, questionsToFormat } = await resolveBatchQuestionsForExport(jobId);
  return {
    filename: `${safeBase}_marked.txt`,
    content: formatMarkedQuestionsTxt(questionsToFormat),
  };
}

export async function exportBatchMarkedDocx(jobId, _ownerId = null) {
  const { safeBase, questionsToFormat } = await resolveBatchQuestionsForExport(jobId);
  const bytes = buildDocxFromQuestions(questionsToFormat, { showAnswers: true });
  return {
    filename: `${safeBase}.docx`,
    bytes,
  };
}

const ACTIVE_JOB_STATUSES = new Set(['submitting', 'in_progress', 'finalizing']);
const DELETABLE_JOB_STATUSES = ['draft', 'failed', 'ended'];

/**
 * Shared helper to update or clear the inline reply_markup on the original _clean.txt message.
 */
async function editSourceInlineReplyMarkup(job, replyMarkup, tgApiOverride = null) {
  try {
    if (!job?.ownerId) return;
    let meta = job.resultMeta && typeof job.resultMeta === 'object' ? job.resultMeta : null;
    if (!meta && job.resultMetaJson) {
      try {
        meta = JSON.parse(job.resultMetaJson) || {};
      } catch {
        return;
      }
    }
    const sourceMessageId = Number(meta?.sourceMessageId);
    if (!Number.isInteger(sourceMessageId) || sourceMessageId <= 0) return;

    const tgApi = tgApiOverride || sdkModule.api || sdkModule.default?.api;
    if (tgApi && typeof tgApi.editMessageReplyMarkup === 'function') {
      await tgApi.editMessageReplyMarkup({
        chat_id: job.ownerId,
        message_id: sourceMessageId,
        reply_markup: replyMarkup,
      });
    }
  } catch (err) {
    console.warn(
      '[ai_batch_service] editSourceInlineReplyMarkup failed (ignored):',
      err?.message || err
    );
  }
}

/**
 * Updates the inline web_app button on the original _clean.txt Telegram message
 * to "Check Status" once the batch job has been submitted to AI.
 */
async function updateSourceInlineButtonToCheck(job, tgApiOverride = null) {
  if (!job?.id || !job?.ownerId) return;
  let userLang = CONFIG.I18N?.DEFAULT_LANG || 'UZ';
  try {
    const ownerUser = await getUser(job.ownerId);
    if (ownerUser?.lang && CONFIG.I18N?.SUPPORTED?.includes(ownerUser.lang)) {
      userLang = ownerUser.lang;
    }
  } catch {
    // fallback to default language
  }

  await editSourceInlineReplyMarkup(
    job,
    {
      inline_keyboard: [
        [
          {
            text: getMessage('BTN_AI_CHECK_STATUS', userLang),
            web_app: { url: `${CONFIG.BOT.WEBAPP_URL}?startapp=ai_batch_${job.id}` },
          },
        ],
      ],
    },
    tgApiOverride
  );
}

/**
 * Removes the inline web_app button from the original _clean.txt Telegram message
 * so stale buttons cannot open a completed or deleted AI batch job.
 */
async function clearSourceInlineButton(job, tgApiOverride = null) {
  await editSourceInlineReplyMarkup(job, { inline_keyboard: [] }, tgApiOverride);
}

/**
 * Persists the Telegram message_id of the _clean.txt document so its inline button
 * can be cleared automatically when the job finishes or is deleted.
 */
export async function setBatchSourceMessageId(jobId, messageId) {
  const id = Number(jobId);
  const msgId = Number(messageId);
  if (!Number.isInteger(id) || id <= 0 || !Number.isInteger(msgId) || msgId <= 0) {
    return null;
  }

  const existing = await getBatchJob(id);
  if (!existing) return null;

  let meta =
    existing.resultMeta && typeof existing.resultMeta === 'object'
      ? { ...existing.resultMeta }
      : {};
  if (Object.keys(meta).length === 0 && existing.resultMetaJson) {
    try {
      meta = JSON.parse(existing.resultMetaJson) || {};
    } catch {
      meta = {};
    }
  }

  return await updateJobFields(id, {
    resultMetaJson: JSON.stringify({ ...meta, sourceMessageId: msgId }),
  });
}

/**
 * Deletes a non-active AI batch job record by ID (does not delete any already-created quiz).
 */
export async function deleteBatchJob(jobId) {
  const id = Number(jobId);
  if (!Number.isInteger(id) || id <= 0) {
    throw new Error('Invalid AI batch job ID');
  }

  const existing = await getBatchJob(id);
  if (!existing) {
    return { deleted: false, id };
  }
  if (ACTIVE_JOB_STATUSES.has(existing.status)) {
    throw new Error('Cannot delete an active AI batch job while it is running');
  }

  if (CONFIG.TURSO?.ENABLED) {
    try {
      await ensureTursoAiBatchTable();
      const res = await turso.run(
        `DELETE FROM ai_batch_jobs WHERE id = ? AND status IN ('draft', 'failed', 'ended')`,
        [id]
      );
      if (getAffectedRows(res) > 0) {
        await clearSourceInlineButton(existing);
        return { deleted: true, id };
      }
    } catch (err) {
      console.warn('[ai_batch_service] Turso deleteBatchJob fallback to local db:', err.message);
    }
  }

  try {
    await db
      .delete(aiBatchJobs)
      .where(and(eq(aiBatchJobs.id, id), inArray(aiBatchJobs.status, DELETABLE_JOB_STATUSES)));
    await clearSourceInlineButton(existing);
    return { deleted: true, id };
  } catch (err) {
    console.error('[ai_batch_service] Local deleteBatchJob failed:', err);
    throw err;
  }
}

export default {
  STALE_LOCK_SECONDS,
  ensureTursoAiBatchTable,
  resetAiBatchTableInitState,
  createBatchDraft,
  listBatchJobs,
  getBatchJob,
  setBatchSourceMessageId,
  startBatchJob,
  syncBatchJob,
  exportBatchMarkedTxt,
  exportBatchMarkedDocx,
  deleteBatchJob,
  pruneExpiredDraftBatchJobs,
};

