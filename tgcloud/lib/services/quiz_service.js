// tgcloud/lib/services/quiz_service.js
// Quizzes and questions CRUD operations

import { db, cache } from 'sdk';
import { eq, desc, sql } from 'sdk/db';
import { quizzes, questions, userMistakes } from '../../schema.js';

import { CONFIG } from '../constants/config.js';
import { getMessage } from '../constants/messages.js';
import { hasMathFormula, generateLatexImageUrl } from '../parsers/math_engine.js';
import turso from '../turso_client.js';

function normalizeFingerprintPart(t) {
  return String(t || '')
    .toLowerCase()
    .replace(/^\s*(?:\?+|\d+[.)])\s*/, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 140);
}

function buildQuestionWithOptionsFingerprint(qText, optionsVal) {
  const stem = normalizeFingerprintPart(qText);
  if (!stem) return '';
  let opts = [];
  if (Array.isArray(optionsVal)) {
    opts = optionsVal;
  } else if (typeof optionsVal === 'string') {
    try { opts = JSON.parse(optionsVal || '[]'); } catch { opts = []; }
  }
  const normOpts = opts.map((o) => normalizeFingerprintPart(o)).filter(Boolean).sort();
  return `${stem}|${normOpts.join('||')}`;
}

/**
 * Checks if a user already owns a quiz with the same question count and matching first & last question+options.
 */
export async function findDuplicateQuizForUser(ownerId, title, rawQuestions) {
  const oId = Number(ownerId);
  const qLen = Array.isArray(rawQuestions) ? rawQuestions.length : 0;
  if (!oId || qLen === 0) return null;

  const targetFirstFp = buildQuestionWithOptionsFingerprint(rawQuestions[0]?.questionText, rawQuestions[0]?.options);
  const targetLastFp = buildQuestionWithOptionsFingerprint(
    rawQuestions[qLen - 1]?.questionText,
    rawQuestions[qLen - 1]?.options
  );
  if (!targetFirstFp || !targetLastFp) return null;

  if (CONFIG.TURSO?.ENABLED) {
    try {
      const rows = await turso.all(
        `SELECT q.id, q.title, q.time_limit as timeLimit, q.shuffle_options as shuffleOptions, count(qst.id) as questionCount
         FROM quizzes q
         LEFT JOIN questions qst ON qst.quiz_id = q.id
         WHERE q.owner_id = ?
         GROUP BY q.id
         HAVING questionCount = ?
         ORDER BY q.id DESC
         LIMIT 20`,
        [oId, qLen]
      );
      if (!rows || rows.length === 0) return null;

      for (const r of rows.slice(0, 15)) {
        const [firstRow, lastRow] = await Promise.all([
          turso.get(
            'SELECT question_text as questionText, options_json as optionsJson FROM questions WHERE quiz_id = ? ORDER BY order_index ASC, id ASC LIMIT 1',
            [r.id]
          ),
          qLen === 1
            ? Promise.resolve(null)
            : turso.get(
                'SELECT question_text as questionText, options_json as optionsJson FROM questions WHERE quiz_id = ? ORDER BY order_index DESC, id DESC LIMIT 1',
                [r.id]
              ),
        ]);
        const dbFirstFp = firstRow
          ? buildQuestionWithOptionsFingerprint(firstRow.questionText, firstRow.optionsJson)
          : '';
        if (dbFirstFp !== targetFirstFp) continue;

        if (qLen > 1) {
          const dbLastFp = lastRow
            ? buildQuestionWithOptionsFingerprint(lastRow.questionText, lastRow.optionsJson)
            : '';
          if (dbLastFp !== targetLastFp) continue;
        }

        return {
          id: Number(r.id),
          title: r.title,
          timeLimit: Number(r.timeLimit || CONFIG.POLL.DEFAULT_TIME_LIMIT),
          shuffleOptions: Boolean(r.shuffleOptions),
          totalQuestions: Number(r.questionCount || qLen),
          questionCount: Number(r.questionCount || qLen),
        };
      }
    } catch (err) {
      console.warn('[quiz_service] findDuplicateQuizForUser skipped:', err?.message || err);
    }
  }
  return null;
}

export async function createQuiz(ownerId, title, rawQuestions, options = {}) {
  const timeLimit = options.timeLimit || CONFIG.POLL.DEFAULT_TIME_LIMIT;
  const shuffleOptions = options.shuffleOptions !== undefined ? options.shuffleOptions : true;

  if (CONFIG.TURSO?.ENABLED) {
    try {
      const inserted = await turso.run(
        'INSERT INTO quizzes (owner_id, title, description, time_limit, shuffle_options, created_at) VALUES (?, ?, ?, ?, ?, unixepoch())',
        [ownerId, title.slice(0, 200), options.description || null, timeLimit, shuffleOptions ? 1 : 0]
      );
      const quizId = inserted.lastInsertRowid;
      if (!quizId) throw new Error('Failed to insert quiz into Turso');

      const CHUNK_SIZE = 50;
      const qStatements = [];
      for (let start = 0; start < rawQuestions.length; start += CHUNK_SIZE) {
        const chunk = rawQuestions.slice(start, start + CHUNK_SIZE);
        const placeholders = chunk.map(() => '(?, ?, ?, ?, ?, ?, ?, ?)').join(', ');
        const params = [];
        for (let idx = 0; idx < chunk.length; idx++) {
          const q = chunk[idx];
          let photoFileId = q.photoFileId || null;
          if (!photoFileId && hasMathFormula(q.questionText)) {
            photoFileId = generateLatexImageUrl(q.questionText, 300);
          }
          params.push(
            quizId,
            start + idx,
            q.questionText,
            JSON.stringify(q.options),
            q.correctOptionId,
            q.explanation || null,
            photoFileId,
            q.photoCaption || null
          );
        }
        qStatements.push({
          sql: `INSERT INTO questions (quiz_id, order_index, question_text, options_json, correct_option_id, explanation, photo_file_id, photo_caption) VALUES ${placeholders}`,
          params,
        });
      }
      if (qStatements.length > 0) {
        await turso.batch(qStatements);
      }

      return {
        id: quizId,
        ownerId,
        title: title.slice(0, 200),
        description: options.description || null,
        timeLimit,
        shuffleOptions,
      };
    } catch (err) {
      console.warn('[quiz_service] Turso createQuiz fallback to local db:', err.message);
    }
  }

  // 1. Insert Quiz header
  const inserted = await db
    .insert(quizzes)
    .values({
      ownerId,
      title: title.slice(0, 200),
      description: options.description || null,
      timeLimit,
      shuffleOptions,
    })
    .returning();


  let insertedQuiz = inserted && inserted[0] ? inserted[0] : null;
  if (!insertedQuiz && inserted?.lastInsertRowid) {
    const rowId = Number(inserted.lastInsertRowid);
    insertedQuiz = await db.select().from(quizzes).where(eq(quizzes.id, rowId)).get();
  }

  if (!insertedQuiz) {
    throw new Error(getMessage('ERR_CREATE_QUIZ_FAILED', CONFIG.I18N.DEFAULT_LANG));
  }

  // 2. Insert Questions in batch/loop
  for (let i = 0; i < rawQuestions.length; i++) {
    const q = rawQuestions[i];

    // Determine photoFileId: existing photoFileId or auto-generated formula image
    let photoFileId = q.photoFileId || null;
    if (!photoFileId && hasMathFormula(q.questionText)) {
      photoFileId = generateLatexImageUrl(q.questionText, 300);
    }

    await db
      .insert(questions)
      .values({
        quizId: insertedQuiz.id,
        orderIndex: i,
        questionText: q.questionText,
        optionsJson: JSON.stringify(q.options),
        correctOptionId: q.correctOptionId,
        explanation: q.explanation || null,
        photoFileId,
        photoCaption: q.photoCaption || null,
      })
      .run();
  }

  return insertedQuiz;
}

export async function getQuizMetaById(quizId) {
  const qId = Number(quizId);
  if (!qId) return null;

  const cacheKey = `quiz_meta:${qId}`;
  try {
    const cached = await cache.get(cacheKey);
    if (cached) return typeof cached === 'string' ? JSON.parse(cached) : cached;
  } catch {}

  let meta = null;
  if (CONFIG.TURSO?.ENABLED) {
    try {
      const quiz = await turso.get('SELECT * FROM quizzes WHERE id = ?', [qId]);
      if (quiz) {
        meta = {
          id: quiz.id,
          ownerId: quiz.owner_id,
          title: quiz.title,
          description: quiz.description,
          category: quiz.category,
          isPublic: Boolean(quiz.is_public),
          timeLimit: quiz.time_limit || 30,
          shuffleOptions: Boolean(quiz.shuffle_options),
          createdAt: quiz.created_at,
        };
      }
    } catch (err) {
      console.warn('[quiz_service] Turso getQuizMetaById fallback to local db:', err.message);
    }
  }

  if (!meta) {
    const quiz = await db.select().from(quizzes).where(eq(quizzes.id, qId)).get();
    if (!quiz) return null;
    meta = {
      id: quiz.id,
      ownerId: quiz.ownerId,
      title: quiz.title,
      description: quiz.description,
      category: quiz.category,
      isPublic: Boolean(quiz.isPublic),
      timeLimit: quiz.timeLimit || 30,
      shuffleOptions: Boolean(quiz.shuffleOptions),
      createdAt: quiz.createdAt,
    };
  }

  try {
    await cache.set(cacheKey, JSON.stringify(meta), { ttl: 300 });
  } catch {}
  return meta;
}

export async function getQuizById(quizId) {
  const qId = Number(quizId);

  if (CONFIG.TURSO?.ENABLED) {
    try {
      const quiz = await turso.get('SELECT * FROM quizzes WHERE id = ?', [qId]);
      if (!quiz) return null;

      const qList = await turso.all('SELECT * FROM questions WHERE quiz_id = ? ORDER BY order_index ASC', [qId]);
      const formattedQuestions = qList.map((item) => {
        let options = [];
        try {
          options = JSON.parse(item.options_json);
        } catch {
          options = [];
        }
        return {
          id: item.id,
          questionText: item.question_text,
          options,
          correctOptionId: item.correct_option_id,
          explanation: item.explanation,
          photoFileId: item.photo_file_id || null,
          photoCaption: item.photo_caption || null,
          orderIndex: item.order_index,
        };
      });

      return {
        id: quiz.id,
        ownerId: quiz.owner_id,
        title: quiz.title,
        description: quiz.description,
        category: quiz.category,
        isPublic: Boolean(quiz.is_public),
        timeLimit: quiz.time_limit || 30,
        shuffleOptions: Boolean(quiz.shuffle_options),
        createdAt: quiz.created_at,
        questions: formattedQuestions,
      };
    } catch (err) {
      console.warn('[quiz_service] Turso getQuizById fallback to local db:', err.message);
    }
  }

  const quiz = await db
    .select()
    .from(quizzes)
    .where(eq(quizzes.id, qId))
    .get();

  if (!quiz) return null;

  const qList = await db
    .select()
    .from(questions)
    .where(eq(questions.quizId, qId))
    .all();

  const formattedQuestions = qList.map((item) => {
    let options = [];
    try {
      options = JSON.parse(item.optionsJson);
    } catch {
      options = [];
    }
    return {
      id: item.id,
      questionText: item.questionText,
      options,
      correctOptionId: item.correctOptionId,
      explanation: item.explanation,
      photoFileId: item.photoFileId || null,
      photoCaption: item.photoCaption || null,
      orderIndex: item.orderIndex,
    };
  });

  return {
    ...quiz,
    questions: formattedQuestions,
  };
}

export async function getUserQuizzes(userId, page = 0, pageSize = CONFIG.PAGINATION.MY_QUIZZES) {
  const uid = Number(userId);
  const offset = page * pageSize;

  if (CONFIG.TURSO?.ENABLED) {
    try {
      const list = await turso.all(
        'SELECT * FROM quizzes WHERE owner_id = ? ORDER BY id DESC LIMIT ? OFFSET ?',
        [uid, pageSize, offset]
      );
      return list.map(q => ({
        id: q.id,
        ownerId: q.owner_id,
        title: q.title,
        description: q.description,
        category: q.category,
        timeLimit: q.time_limit || 30,
        shuffleOptions: Boolean(q.shuffle_options),
        createdAt: q.created_at,
      }));
    } catch (err) {
      console.warn('[quiz_service] Turso getUserQuizzes fallback to local db:', err.message);
    }
  }

  const list = await db
    .select()
    .from(quizzes)
    .where(eq(quizzes.ownerId, uid))
    .orderBy(desc(quizzes.id))
    .limit(pageSize)
    .offset(offset)
    .all();

  return list;
}

export async function getUserQuizzesCount(userId) {
  const uid = Number(userId);

  if (CONFIG.TURSO?.ENABLED) {
    try {
      const row = await turso.get('SELECT count(*) as count FROM quizzes WHERE owner_id = ?', [uid]);
      return Number(row?.count || 0);
    } catch (err) {
      console.warn('[quiz_service] Turso getUserQuizzesCount fallback to local db:', err.message);
    }
  }

  return await db.$count(quizzes, eq(quizzes.ownerId, uid));
}

export async function deleteQuiz(quizId, ownerId) {
  const qId = Number(quizId);
  const oId = Number(ownerId);
  try { await cache.delete(`quiz_meta:${qId}`); } catch {}

  if (CONFIG.TURSO?.ENABLED) {
    try {
      const quiz = await turso.get('SELECT * FROM quizzes WHERE id = ?', [qId]);
      if (!quiz || Number(quiz.owner_id) !== oId) {
        return false;
      }
      await turso.run('DELETE FROM questions WHERE quiz_id = ?', [qId]);
      await turso.run('DELETE FROM user_mistakes WHERE original_quiz_id = ?', [qId]);
      await turso.run('DELETE FROM quizzes WHERE id = ?', [qId]);
      return true;
    } catch (err) {
      console.warn('[quiz_service] Turso deleteQuiz fallback to local db:', err.message);
    }
  }

  const quiz = await db
    .select()
    .from(quizzes)
    .where(eq(quizzes.id, qId))
    .get();

  if (!quiz || quiz.ownerId !== oId) {
    return false;
  }

  // Delete questions and mistakes first
  await db
    .delete(questions)
    .where(eq(questions.quizId, qId))
    .run();

  await db
    .delete(userMistakes)
    .where(eq(userMistakes.originalQuizId, qId))
    .run();

  // Delete quiz
  await db
    .delete(quizzes)
    .where(eq(quizzes.id, qId))
    .run();


  return true;
}

export async function updateQuizSettings(quizId, updates = {}) {
  const qId = Number(quizId);
  try { await cache.delete(`quiz_meta:${qId}`); } catch {}

  if (CONFIG.TURSO?.ENABLED) {
    try {
      if (updates.timeLimit !== undefined) {
        await turso.run('UPDATE quizzes SET time_limit = ? WHERE id = ?', [updates.timeLimit, qId]);
      }
      if (updates.shuffleOptions !== undefined) {
        await turso.run('UPDATE quizzes SET shuffle_options = ? WHERE id = ?', [updates.shuffleOptions ? 1 : 0, qId]);
      }
      return;
    } catch (err) {
      console.warn('[quiz_service] Turso updateQuizSettings fallback to local db:', err.message);
    }
  }

  const data = {};
  if (updates.timeLimit !== undefined) data.timeLimit = updates.timeLimit;
  if (updates.shuffleOptions !== undefined) data.shuffleOptions = updates.shuffleOptions;

  await db
    .update(quizzes)
    .set(data)
    .where(eq(quizzes.id, qId))
    .run();
}

export async function cloneQuiz(quizId, newOwnerId, lang = CONFIG.I18N.DEFAULT_LANG, customTitle = null) {
  const qId = Number(quizId);
  const nOwnerId = Number(newOwnerId);

  if (CONFIG.TURSO?.ENABLED) {
    try {
      const original = await turso.get('SELECT * FROM quizzes WHERE id = ?', [qId]);
      if (!original) return null;

      // Abort if original quiz has 0 questions
      const origCountRow = await turso.get('SELECT count(*) as count FROM questions WHERE quiz_id = ?', [qId]);
      if (!origCountRow || Number(origCountRow.count) === 0) {
        console.warn(`[quiz_service] cloneQuiz: Quiz #${qId} has 0 questions, aborting clone.`);
        return null;
      }

      const title = customTitle || (Number(original.owner_id) === 0 ? original.title : getMessage('QUIZ_CLONED_TITLE', lang, { title: original.title }));
      const categoryDesc = original.description || (original.category ? `KIUT ${original.category}` : null);

      const ins = await turso.run(
        'INSERT INTO quizzes (owner_id, title, description, category, time_limit, shuffle_options, created_at) VALUES (?, ?, ?, ?, ?, ?, unixepoch())',
        [nOwnerId, title.slice(0, 200), categoryDesc, original.category || null, original.time_limit || CONFIG.POLL.DEFAULT_TIME_LIMIT, original.shuffle_options !== undefined ? original.shuffle_options : 1]
      );
      const newQuizId = ins.lastInsertRowid;
      if (!newQuizId) return null;

      await turso.run(
        'INSERT INTO questions (quiz_id, order_index, question_text, options_json, correct_option_id, explanation, photo_file_id, photo_caption) SELECT ?, order_index, question_text, options_json, correct_option_id, explanation, photo_file_id, photo_caption FROM questions WHERE quiz_id = ? ORDER BY order_index ASC',
        [newQuizId, qId]
      );

      const countRow = await turso.get('SELECT count(*) as count FROM questions WHERE quiz_id = ?', [newQuizId]);
      return {
        id: newQuizId,
        title,
        timeLimit: original.time_limit,
        shuffleOptions: Boolean(original.shuffle_options),
        ownerId: nOwnerId,
        questions: new Array(Number(countRow?.count || 0)),
      };
    } catch (err) {
      console.warn('[quiz_service] Turso cloneQuiz fallback to local db:', err.message);
    }
  }

  // 1. Fetch original quiz header
  const original = await db
    .select()
    .from(quizzes)
    .where(eq(quizzes.id, qId))
    .get();

  if (!original) return null;

  // Abort if original quiz has 0 questions
  const origCount = await db.$count(questions, eq(questions.quizId, qId));
  if (origCount === 0) {
    console.warn(`[quiz_service] cloneQuiz: Quiz #${qId} has 0 questions, aborting clone.`);
    return null;
  }

  const title = customTitle || (original.ownerId === 0 ? original.title : getMessage('QUIZ_CLONED_TITLE', lang, { title: original.title }));

  // 2. Insert new quiz header
  const categoryDesc = original.description || (original.category ? `KIUT ${original.category}` : null);
  const inserted = await db
    .insert(quizzes)
    .values({
      ownerId: nOwnerId,
      title: title.slice(0, 200),
      description: categoryDesc,
      category: original.category || null,
      timeLimit: original.timeLimit || CONFIG.POLL.DEFAULT_TIME_LIMIT,
      shuffleOptions: original.shuffleOptions !== undefined ? original.shuffleOptions : true,
    })
    .returning({ id: quizzes.id });

  let newQuizId = inserted && inserted[0] ? inserted[0].id : null;
  if (!newQuizId && inserted?.lastInsertRowid) {
    newQuizId = Number(inserted.lastInsertRowid);
  }

  if (!newQuizId) {
    return null;
  }

  const targetQuizId = Number(newQuizId);
  const sourceQuizId = qId;

  // 3. Ultra-fast atomic duplicate of all questions in a single SQL query
  await db.run(sql`
    INSERT INTO questions (quiz_id, order_index, question_text, options_json, correct_option_id, explanation, photo_file_id, photo_caption)
    SELECT ${targetQuizId}, order_index, question_text, options_json, correct_option_id, explanation, photo_file_id, photo_caption
    FROM questions
    WHERE quiz_id = ${sourceQuizId}
    ORDER BY order_index ASC
  `);

  const qCount = await db.$count(questions, eq(questions.quizId, newQuizId));

  return {
    id: newQuizId,
    title,
    timeLimit: original.timeLimit,
    shuffleOptions: original.shuffleOptions,
    ownerId: nOwnerId,
    questions: new Array(qCount),
  };
}

export async function splitQuizIntoParts(quizId, ownerId, chunkSize = 50, lang = CONFIG.I18N.DEFAULT_LANG) {
  const qId = Number(quizId);
  const oId = Number(ownerId);
  const step = Math.max(10, Number(chunkSize) || 50);

  const quiz = await getQuizById(qId);
  if (!quiz || Number(quiz.ownerId) !== oId) {
    return { success: false, error: 'NOT_FOUND' };
  }
  const total = quiz.questions?.length || 0;
  if (total < 20 || step >= total) {
    return { success: false, error: 'TOO_SMALL' };
  }
  const totalParts = Math.ceil(total / step);
  if (totalParts > 20) {
    return { success: false, error: 'TOO_MANY_PARTS' };
  }

  const baseTitle = String(quiz.title || 'Test').trim().slice(0, 160);
  const parts = [];
  for (let p = 0; p < totalParts; p++) {
    const startIdx = p * step;
    const endIdx = Math.min(total, startIdx + step);
    const slice = quiz.questions.slice(startIdx, endIdx);
    const partPrefix = `[${p + 1}/${totalParts}: ${startIdx + 1}–${endIdx}] `;
    const partTitle = `${partPrefix}${baseTitle}`.slice(0, 200);
    const created = await createQuiz(oId, partTitle, slice, {
      timeLimit: quiz.timeLimit || CONFIG.POLL.DEFAULT_TIME_LIMIT,
      shuffleOptions: quiz.shuffleOptions !== false,
      description: quiz.description || null,
    });
    if (created) {
      parts.push({ id: created.id, title: created.title, count: slice.length });
    }
  }

  return { success: true, parts, totalParts };
}

export default {
  createQuiz,
  getQuizMetaById,
  getQuizById,
  getUserQuizzes,
  getUserQuizzesCount,
  deleteQuiz,
  updateQuizSettings,
  cloneQuiz,
  splitQuizIntoParts,
};
