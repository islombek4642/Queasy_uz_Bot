// tgcloud/lib/services/session_service.js
// Solo and Group Quiz Sessions Manager with 4 modes & mistakes tracking

import { db, cache, tasks } from 'sdk';
import { eq, and, or, desc, inArray, sql } from 'sdk/db';
import { users, quizSessions, userMistakes, groupAnswers, questions, quizzes, groupLobbies, groups } from '../../schema.js';
import { getQuizById, getQuizMetaById } from './quiz_service.js';
import { CONFIG } from '../constants/config.js';
import { ACTIONS } from '../constants/actions.js';
import { getMessage } from '../constants/messages.js';
import { getMainKeyboard } from '../keyboards/main_keyboard.js';
import { getStopKeyboard } from '../keyboards/mode_keyboard.js';
import { truncateQuestion, truncateOption, truncateExplanation, escapeHtml, formatParticipantName } from '../utils/poll_helpers.js';
import { sanitizeQuestionText, sanitizeOptionsList } from '../parsers/sanitizer.js';
import { getMediaChannel } from './admin_service.js';
import { getOrCreateUser, getUser } from './user_service.js';
import { hasMathFormula, renderAndUploadFormula, generateLatexImageUrl, latexToReadableText } from '../parsers/math_engine.js';
import turso from '../turso_client.js';

function mapSessionRow(r) {
  if (!r) return null;
  return {
    id: Number(r.id),
    quizId: Number(r.quiz_id !== undefined ? r.quiz_id : (r.quizId || 0)),
    chatId: Number(r.chat_id !== undefined ? r.chat_id : (r.chatId || 0)),
    userId: Number(r.user_id !== undefined ? r.user_id : (r.userId || 0)),
    isGroup: Boolean(r.is_group !== undefined ? r.is_group : r.isGroup),
    mode: r.mode || 'full',
    currentIndex: Number(r.current_index !== undefined ? r.current_index : (r.currentIndex || 0)),
    totalQuestions: Number(r.total_questions !== undefined ? r.total_questions : (r.totalQuestions || 0)),
    correctCount: Number(r.correct_count !== undefined ? r.correct_count : (r.correctCount || 0)),
    wrongCount: Number(r.wrong_count !== undefined ? r.wrong_count : (r.wrongCount || 0)),
    isActive: Boolean(r.is_active !== undefined ? r.is_active : r.isActive),
    lastPollId: r.last_poll_id !== undefined ? r.last_poll_id : (r.lastPollId ?? null),
    lastPollMessageId: r.last_poll_msg_id !== undefined ? r.last_poll_msg_id : (r.lastPollMessageId ?? null),
    lastPollSentAt: r.last_poll_sent_at !== undefined ? r.last_poll_sent_at : (r.lastPollSentAt ?? null),
    selectedQuestionsJson: r.selected_questions_json !== undefined ? r.selected_questions_json : (r.selectedQuestionsJson ?? '[]'),
    startedAt: r.started_at !== undefined ? r.started_at : (r.startedAt ?? null),
  };
}

function mapGroupAnswerRow(r) {
  if (!r) return null;
  return {
    id: Number(r.id),
    sessionId: Number(r.session_id !== undefined ? r.session_id : r.sessionId),
    pollId: r.poll_id !== undefined ? r.poll_id : r.pollId,
    userId: Number(r.user_id !== undefined ? r.user_id : r.userId),
    userName: r.user_name !== undefined ? r.user_name : r.userName,
    questionIndex: Number(r.question_index !== undefined ? r.question_index : r.questionIndex),
    isCorrect: Boolean(r.is_correct !== undefined ? r.is_correct : r.isCorrect),
    timeTaken: Number(r.time_taken !== undefined ? r.time_taken : (r.timeTaken || 0)),
    answeredAt: r.answered_at !== undefined ? r.answered_at : r.answeredAt,
  };
}

function mapLobbyRow(r) {
  if (!r) return null;
  return {
    id: Number(r.id),
    chatId: Number(r.chat_id !== undefined ? r.chat_id : r.chatId),
    messageId: r.message_id !== undefined ? r.message_id : (r.messageId ?? null),
    quizId: Number(r.quiz_id !== undefined ? r.quiz_id : r.quizId),
    ownerId: Number(r.owner_id !== undefined ? r.owner_id : r.ownerId),
    status: r.status || 'waiting',
    readyUsersJson: r.ready_users_json !== undefined ? r.ready_users_json : (r.readyUsersJson || '[]'),
    createdAt: r.created_at !== undefined ? r.created_at : r.createdAt,
  };
}

async function cacheSession(session) {
  if (!session || !session.id) return;
  try {
    if (!session.isActive) {
      await cache.delete(`sess:${session.id}`);
      return;
    }
    await cache.set(`sess:${session.id}`, JSON.stringify(session), { ttl: 3600 });
    if (session.lastPollId) {
      await cache.set(`poll_sess:${session.lastPollId}`, String(session.id), { ttl: 900 });
    }
  } catch {}
}

export async function getSessionById(sessionId) {
  const id = Number(sessionId);
  if (!id) return null;
  try {
    const cached = await cache.get(`sess:${id}`);
    if (cached) {
      const parsed = typeof cached === 'string' ? JSON.parse(cached) : cached;
      if (parsed && parsed.id) return parsed;
    }
  } catch {}
  if (CONFIG.TURSO?.ENABLED) {
    const row = await turso.get('SELECT * FROM quiz_sessions WHERE id = ?', [id]);
    const mapped = mapSessionRow(row);
    if (mapped) await cacheSession(mapped);
    return mapped;
  }
  return await db.select().from(quizSessions).where(eq(quizSessions.id, id)).get();
}

export async function getActiveSessionByChatId(chatId) {
  const cid = Number(chatId);
  if (CONFIG.TURSO?.ENABLED) {
    const row = await turso.get('SELECT * FROM quiz_sessions WHERE chat_id = ? AND is_active = 1 ORDER BY id DESC LIMIT 1', [cid]);
    const mapped = mapSessionRow(row);
    if (mapped) await cacheSession(mapped);
    return mapped;
  }
  return await db.select().from(quizSessions).where(and(eq(quizSessions.chatId, cid), eq(quizSessions.isActive, true))).get();
}

async function getActiveSessionByPollId(pollId) {
  const pId = String(pollId);
  try {
    const cachedSid = await cache.get(`poll_sess:${pId}`);
    if (cachedSid) {
      const s = await getSessionById(Number(cachedSid));
      if (s && s.isActive && String(s.lastPollId || '') === pId) return s;
    }
  } catch {}
  if (CONFIG.TURSO?.ENABLED) {
    const row = await turso.get('SELECT * FROM quiz_sessions WHERE last_poll_id = ? AND is_active = 1 LIMIT 1', [pId]);
    const mapped = mapSessionRow(row);
    if (mapped) await cacheSession(mapped);
    return mapped;
  }
  return await db.select().from(quizSessions).where(and(eq(quizSessions.lastPollId, pId), eq(quizSessions.isActive, true))).get();
}

export async function getGroupAnswersBySessionId(sessionId) {
  const sid = Number(sessionId);
  if (CONFIG.TURSO?.ENABLED) {
    const rows = await turso.all('SELECT * FROM group_answers WHERE session_id = ?', [sid]);
    return (rows || []).map(mapGroupAnswerRow);
  }
  return await db.select().from(groupAnswers).where(eq(groupAnswers.sessionId, sid)).all();
}

async function updateSessionFields(sessionId, fields, baseSession = null) {
  const id = Number(sessionId);
  if (CONFIG.TURSO?.ENABLED) {
    const colMap = {
      currentIndex: 'current_index',
      correctCount: 'correct_count',
      wrongCount: 'wrong_count',
      isActive: 'is_active',
      lastPollId: 'last_poll_id',
      lastPollMessageId: 'last_poll_msg_id',
      lastPollSentAt: 'last_poll_sent_at',
      selectedQuestionsJson: 'selected_questions_json',
    };
    const sets = [];
    const params = [];
    for (const [k, v] of Object.entries(fields)) {
      const col = colMap[k];
      if (!col) continue;
      sets.push(`${col} = ?`);
      params.push(k === 'isActive' ? (v ? 1 : 0) : v);
    }
    if (sets.length === 0) return;
    params.push(id);
    await turso.run(`UPDATE quiz_sessions SET ${sets.join(', ')} WHERE id = ?`, params);
  } else {
    await db.update(quizSessions).set(fields).where(eq(quizSessions.id, id)).run();
  }

  try {
    if (fields.isActive === false) {
      await cache.delete(`sess:${id}`);
    } else if (baseSession) {
      await cacheSession({ ...baseSession, ...fields });
    } else {
      const cached = await cache.get(`sess:${id}`);
      if (cached) {
        const parsed = typeof cached === 'string' ? JSON.parse(cached) : cached;
        await cacheSession({ ...parsed, ...fields });
      }
    }
  } catch {}
}

export async function logAppError(source, msg, details = null) {
  try {
    await db.run(sql`CREATE TABLE IF NOT EXISTS app_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      level TEXT NOT NULL,
      source TEXT NOT NULL,
      message TEXT NOT NULL,
      details TEXT,
      created_at INTEGER DEFAULT (unixepoch())
    )`);
    await db.run(sql`INSERT INTO app_logs (level, source, message, details) VALUES ('error', ${source}, ${String(msg)}, ${details ? JSON.stringify(details) : null})`);
  } catch (e) {
    console.error('[logAppError]', e);
  }
}


/**
 * Shuffles an array and returns new array and remapped correct index.
 */
function shuffleQuestionOptions(options, correctOptionId) {
  const correctText = options[correctOptionId];
  const indices = options.map((_, i) => i);

  // Fisher-Yates shuffle
  for (let i = indices.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [indices[i], indices[j]] = [indices[j], indices[i]];
  }

  const shuffledOptions = indices.map((idx) => options[idx]);
  const newCorrectId = shuffledOptions.indexOf(correctText);

  return {
    options: shuffledOptions,
    correctOptionId: newCorrectId !== -1 ? newCorrectId : 0,
  };
}

export async function startQuizSession(api, { chatId, userId, quizId, isGroup = false, mode = ACTIONS.MODE_FULL, range = null, randomCount = null, lang = 'UZ', preloadedQuiz = null }) {
  let selectedQuestions = [];
  let timeLimit = CONFIG.POLL.DEFAULT_TIME_LIMIT;

  if (mode === ACTIONS.MODE_MISTAKES) {
    // Load mistakes for this user (checking Turso Cloud first, then local DB fallback)
    let mistakes = [];
    const uid = Number(userId);
    const qId = Number(quizId);

    if (CONFIG.TURSO?.ENABLED) {
      try {
        if (qId && qId > 0) {
          mistakes = await turso.all(
            'SELECT * FROM user_mistakes WHERE user_id = ? AND original_quiz_id = ? ORDER BY id ASC',
            [uid, qId]
          );
        } else {
          mistakes = await turso.all(
            'SELECT * FROM user_mistakes WHERE user_id = ? ORDER BY id ASC',
            [uid]
          );
        }
      } catch (err) {
        console.warn('[session_service] Turso startQuizSession mistakes fallback:', err.message);
      }
    }

    if (!mistakes || mistakes.length === 0) {
      if (qId && qId > 0) {
        mistakes = await db
          .select()
          .from(userMistakes)
          .where(and(eq(userMistakes.userId, uid), eq(userMistakes.originalQuizId, qId)))
          .all();
      } else {
        mistakes = await db
          .select()
          .from(userMistakes)
          .where(eq(userMistakes.userId, uid))
          .all();
      }
    }

    if (!mistakes || mistakes.length === 0) {
      return { success: false, error: getMessage('ERR_MISTAKES_EMPTY_SUBJECT', lang) };
    }

    // Deduplicate mistakes by questionText
    const seen = new Set();
    const uniqueMistakes = [];
    for (const m of mistakes) {
      const qText = m.question_text || m.questionText;
      if (!qText) continue;
      if (!seen.has(qText)) {
        seen.add(qText);
        uniqueMistakes.push(m);
      }
    }

    selectedQuestions = uniqueMistakes.map((m) => {
      const qText = m.question_text || m.questionText;
      const optsJson = m.options_json || m.optionsJson;
      const cOptId = m.correct_option_id !== undefined ? Number(m.correct_option_id) : Number(m.correctOptionId || 0);
      const origQuizId = m.original_quiz_id !== undefined ? Number(m.original_quiz_id) : Number(m.originalQuizId || 0);
      const pFileId = m.photo_file_id !== undefined ? m.photo_file_id : (m.photoFileId || null);
      const pCaption = m.photo_caption !== undefined ? m.photo_caption : (m.photoCaption || null);

      let opts = [];
      try { opts = JSON.parse(optsJson); } catch { opts = []; }
      const shuf = shuffleQuestionOptions(opts, cOptId);
      return {
        mistakeId: Number(m.id),
        originalQuizId: origQuizId,
        questionText: qText,
        options: shuf.options,
        correctOptionId: shuf.correctOptionId,
        explanation: m.explanation || null,
        photoFileId: pFileId,
        photoCaption: pCaption,
      };
    });
  } else {
    const quiz = preloadedQuiz || await getQuizById(quizId);
    if (!quiz || !quiz.questions || quiz.questions.length === 0) {
      return { success: false, error: getMessage('ERR_QUIZ_EMPTY', lang) };
    }

    timeLimit = quiz.timeLimit || CONFIG.POLL.DEFAULT_TIME_LIMIT;
    let pool = [...quiz.questions];

    if (mode === ACTIONS.MODE_RANGE && range) {
      const [start, end] = range;
      pool = pool.slice(start - 1, end);
    } else if (mode === ACTIONS.MODE_RANDOM && randomCount) {
      // Shuffle pool and slice randomCount
      pool.sort(() => Math.random() - 0.5);
      pool = pool.slice(0, Math.min(randomCount, pool.length));
    }

    const quizTotal = quiz.questions.length;

    // Apply option shuffling if enabled and preserve original question number and total
    selectedQuestions = pool.map((q, idx) => {
      const originalNum = q.orderIndex !== undefined ? q.orderIndex + 1 : idx + 1;
      if (quiz.shuffleOptions !== false) {
        const shuf = shuffleQuestionOptions(q.options, q.correctOptionId);
        return {
          ...q,
          originalNum,
          originalTotal: quizTotal,
          options: shuf.options,
          correctOptionId: shuf.correctOptionId,
        };
      }
      return {
        ...q,
        originalNum,
        originalTotal: quizTotal,
      };
    });
  }

  if (selectedQuestions.length === 0) {
    return { success: false, error: getMessage('ERR_QUIZ_EMPTY', lang) };
  }

  let session = null;
  const selectedJson = JSON.stringify(selectedQuestions);

  if (CONFIG.TURSO?.ENABLED) {
    await turso.run(
      'UPDATE quiz_sessions SET is_active = 0 WHERE chat_id = ? AND is_active = 1',
      [chatId]
    );
    const ins = await turso.run(
      'INSERT INTO quiz_sessions (quiz_id, chat_id, user_id, is_group, mode, current_index, total_questions, correct_count, wrong_count, is_active, last_poll_sent_at, selected_questions_json, started_at) VALUES (?, ?, ?, ?, ?, 0, ?, 0, 0, 1, unixepoch(), ?, unixepoch())',
      [quizId || 0, chatId, userId, isGroup ? 1 : 0, mode || 'full', selectedQuestions.length, selectedJson]
    );
    const newId = ins?.lastInsertRowid ? Number(ins.lastInsertRowid) : 0;
    if (newId) {
      session = {
        id: newId,
        quizId: Number(quizId || 0),
        chatId: Number(chatId),
        userId: Number(userId),
        isGroup: Boolean(isGroup),
        mode: mode || 'full',
        currentIndex: 0,
        totalQuestions: selectedQuestions.length,
        correctCount: 0,
        wrongCount: 0,
        isActive: true,
        lastPollId: null,
        lastPollMessageId: null,
        lastPollSentAt: Math.floor(Date.now() / 1000),
        selectedQuestionsJson: selectedJson,
        startedAt: Math.floor(Date.now() / 1000),
      };
      await cacheSession(session);
    } else {
      session = await getActiveSessionByChatId(chatId);
    }
  } else {
    try {
      await db.run(sql`DELETE FROM group_answers WHERE session_id IN (SELECT id FROM quiz_sessions WHERE chat_id = ${chatId} AND is_active = 0)`);
      await db.delete(quizSessions).where(and(eq(quizSessions.chatId, chatId), eq(quizSessions.isActive, false))).run();
    } catch {}
    await db
      .update(quizSessions)
      .set({ isActive: false })
      .where(and(eq(quizSessions.chatId, chatId), eq(quizSessions.isActive, true)))
      .run();

    await db
      .insert(quizSessions)
      .values({
        quizId: quizId || 0,
        chatId,
        userId,
        isGroup,
        mode,
        currentIndex: 0,
        totalQuestions: selectedQuestions.length,
        correctCount: 0,
        wrongCount: 0,
        isActive: true,
        selectedQuestionsJson: selectedJson,
      })
      .run();

    session = await db
      .select()
      .from(quizSessions)
      .where(and(eq(quizSessions.chatId, chatId), eq(quizSessions.isActive, true)))
      .orderBy(desc(quizSessions.id))
      .limit(1)
      .get();
  }

  // Send Stop Keyboard immediately in solo mode
  if (!isGroup) {
    const user = await getUser(userId);
    const userLang = user?.lang || lang || 'UZ';

    await api.sendMessage({
      chat_id: chatId,
      text: getMessage('QUIZ_STARTING', userLang),
      reply_markup: getStopKeyboard(userLang),
    });
  }

  // Dispatch the 1st question poll (pass in-memory session to avoid extra DB round-trip)
  await sendNextQuestionPoll(api, session.id, timeLimit, session);

  return { success: true, session };
}

export async function sendNextQuestionPoll(api, sessionId, customTimeLimit = null, preloadedSession = null, pendingUpdates = null) {
  const session = preloadedSession || await getSessionById(sessionId);

  if (!session || !session.isActive) return;

  // Auto-skip stuck questions: try up to 3 consecutive questions if sending fails
  const MAX_SKIP = 3;
  for (let skipAttempt = 0; skipAttempt < MAX_SKIP; skipAttempt++) {
    const attemptIndex = session.currentIndex + skipAttempt;
    let questions = [];
    try {
      questions = JSON.parse(session.selectedQuestionsJson);
    } catch {
      questions = [];
    }

    if (attemptIndex >= questions.length) {
      if (pendingUpdates) {
        await updateSessionFields(sessionId, pendingUpdates, session);
      }
      await finishSession(api, sessionId);
      return;
    }

    const attemptUpdates = skipAttempt > 0
      ? { ...(pendingUpdates || {}), currentIndex: attemptIndex }
      : pendingUpdates;
    const attemptSession = skipAttempt === 0
      ? session
      : { ...session, currentIndex: attemptIndex };
    const attemptQ = questions[attemptIndex];
    if (!attemptQ) {
      if (attemptUpdates) await updateSessionFields(sessionId, attemptUpdates, session);
      await finishSession(api, sessionId);
      return;
    }

    // Try sending this question
    const sent = await _trySendQuestionPoll(api, sessionId, attemptSession, attemptQ, customTimeLimit, attemptUpdates);
    if (sent === true) return; // success
    if (sent === 'RATE_LIMITED') {
      if (attemptUpdates) await updateSessionFields(sessionId, attemptUpdates, attemptSession);
      console.warn(`[sendNextQuestionPoll] Session ${sessionId} hit rate limit, keeping session active without killing`);
      return;
    }
  }

  // All attempts failed
  if (pendingUpdates) {
    await updateSessionFields(sessionId, pendingUpdates, session);
  }
  console.error(`[sendNextQuestionPoll] All ${MAX_SKIP} attempts failed for session ${sessionId}, finishing session`);
  await logAppError('sendNextQuestionPoll:ALL_FAILED', `All ${MAX_SKIP} attempts failed for session ${sessionId}`, {
    sessionId,
    currentIndex: session?.currentIndex,
  });
  await finishSession(api, sessionId);
}

// Internal: attempts to send one question poll. Returns true on success, false on failure.
async function _trySendQuestionPoll(api, sessionId, session, q, customTimeLimit = null, pendingUpdates = null) {

  let timeLimit = customTimeLimit;
  let quiz = null;
  if (session.quizId) {
    quiz = await getQuizMetaById(session.quizId);
    if (!timeLimit) {
      timeLimit = quiz?.timeLimit || CONFIG.POLL.DEFAULT_TIME_LIMIT;
    }
  }
  if (!timeLimit) {
    timeLimit = CONFIG.POLL.DEFAULT_TIME_LIMIT;
  }

  const qNum = session.currentIndex + 1;
  const total = session.totalQuestions;

  // 1. Agar savolga rasm biriktirilmagan bo'lsa yoki http URL bo'lsa, Media kanalga yuklab file_id olamiz
  let photoToSend = q.photoFileId || null;
  if (!photoToSend && q.id) {
    try {
      if (CONFIG.TURSO?.ENABLED) {
        const row = await turso.get('SELECT photo_file_id FROM questions WHERE id = ?', [q.id]);
        if (row?.photo_file_id) {
          photoToSend = row.photo_file_id;
          q.photoFileId = photoToSend;
        }
      }
      if (!photoToSend) {
        const row = await db.select({ photoFileId: questions.photoFileId }).from(questions).where(eq(questions.id, q.id)).get();
        if (row?.photoFileId) {
          photoToSend = row.photoFileId;
          q.photoFileId = photoToSend;
        }
      }
    } catch (e) {
      console.warn('[session_service] Error resolving photoFileId by question id:', e?.message);
    }
  }
  if (!photoToSend && q.questionText) {
    const imgMatch = q.questionText.match(/<img[^>]*src=["']([^"']+)["'][^>]*>/i);
    if (imgMatch) {
      photoToSend = imgMatch[1];
    }
  }

  if (!photoToSend && hasMathFormula(q.questionText)) {
    try {
      // Matematik formulalar uchun Media Kanalni to'ldirmasdan to'g'ridan-to'g'ri 300 DPI CodeCogs URL ishlatamiz
      photoToSend = generateLatexImageUrl(q.questionText, 300, true);
    } catch (mathErr) {
      console.error(`[sendNextQuestionPoll] Auto math formula render error for question ${qNum}:`, mathErr?.message);
    }
  }

  // 2. Telegram Question header va max 300 belgi limit bo'yicha qisqartirish
  const prefix = `[${qNum}/${total}]`;
  const cleanText = sanitizeQuestionText(q.questionText);
  const questionTitle = truncateQuestion(prefix, cleanText, CONFIG.POLL.MAX_QUESTION_LENGTH);

  // 3. Variantlar (tozalangan, formulalar 300 DPI URL orqali InputPollOption.media ga biriktirilgan va max 100 belgi limit)
  const sanitizedOpts = sanitizeOptionsList(q.options || []);
  const letters = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K', 'L'];
  let options = sanitizedOpts
    .map((opt, idx) => {
      const letter = letters[idx] || String(idx + 1);
      // Agar variant allaqachon media obyektiga ega bo'lsa
      if (opt && typeof opt === 'object' && opt.media) {
        return truncateOption(opt, CONFIG.POLL.MAX_OPTION_LENGTH);
      }
      const optText = typeof opt === 'object' ? opt.text : String(opt || '');
      // Agar variantda matematik/kimyoviy formula bo'lsa, 300 DPI formula rasmini biriktiramiz (Media Kanal flood'isiz)
      if (hasMathFormula(optText)) {
        const cleanMathText = latexToReadableText(optText);
        const formulaImgUrl = generateLatexImageUrl(optText, 300, true);
        return {
          text: truncateOption(`${letter}) ${cleanMathText}`, CONFIG.POLL.MAX_OPTION_LENGTH),
          ...(formulaImgUrl ? { media: { type: 'photo', media: formulaImgUrl } } : {}),
        };
      }
      return truncateOption(opt, CONFIG.POLL.MAX_OPTION_LENGTH);
    })
    .filter(Boolean);

  if (options.length < CONFIG.POLL.MIN_OPTIONS) {
    options = [
      getMessage('POLL_FALLBACK_OPTION_1', session.lang || 'UZ'),
      getMessage('POLL_FALLBACK_OPTION_2', session.lang || 'UZ'),
    ];
  } else if (options.length > CONFIG.POLL.MAX_OPTIONS) {
    options = options.slice(0, CONFIG.POLL.MAX_OPTIONS);
  }

  const correctOptionId = Math.max(0, Math.min(q.correctOptionId ?? 0, options.length - 1));
  const explanation = truncateExplanation(q.explanation, CONFIG.POLL.MAX_EXPLANATION_LENGTH);
  const nextBtnMarkup = session.isGroup
    ? {
        inline_keyboard: [
          [
            {
              text: getMessage('BTN_NEXT_QUESTION', 'UZ'),
              callback_data: `${ACTIONS.NEXT_QUESTION_PREFIX}${sessionId}:${session.currentIndex}`,
            },
          ],
        ],
      }
    : undefined;

  const shuffleOptions = quiz ? quiz.shuffleOptions !== false : true;
  const isGroup = Boolean(session.isGroup);
  const pollMedia = (photoToSend && typeof photoToSend === 'string' && photoToSend.trim().length > 0)
    ? { type: 'photo', media: photoToSend.trim() }
    : undefined;
  const explanationMedia = (q.explanationPhotoFileId && typeof q.explanationPhotoFileId === 'string' && q.explanationPhotoFileId.trim().length > 0)
    ? { type: 'photo', media: q.explanationPhotoFileId.trim() }
    : undefined;

  try {
    let pollMsg = null;

    // 1. Agar savolga rasm biriktirilgan bo'lsa, uni poll'dan oldin yuboramiz
    if (photoToSend) {
      try {
        await api.sendPhoto({
          chat_id: session.chatId,
          photo: photoToSend,
          caption: q.photoCaption ? String(q.photoCaption).slice(0, 1024) : undefined,
          parse_mode: 'HTML',
        });
      } catch (photoErr) {
        console.error(`[sendNextQuestionPoll] Photo send error:`, photoErr?.message);
      }
    }

    // Try sending InputPollOption objects (with media) first; fall back to plain stringOptions if unsupported
    const hasOptionMedia = options.some((o) => o && typeof o === 'object' && o.media);
    const stringOptions = options.map((o) => (typeof o === 'object' ? (o.text || String(o)) : String(o)));
    const primaryOptions = hasOptionMedia ? options : stringOptions;

    const openPeriod = Math.max(CONFIG.POLL.MIN_DURATION, Math.min(timeLimit, CONFIG.POLL.MAX_DURATION));

    try {
      pollMsg = await api.sendPoll({
        chat_id: session.chatId,
        question: questionTitle,
        question_parse_mode: 'HTML',
        options: primaryOptions,
        is_anonymous: false,
        type: 'quiz',
        correct_option_id: correctOptionId,
        explanation,
        explanation_parse_mode: explanation ? 'HTML' : undefined,
        shuffle_options: shuffleOptions,
        open_period: openPeriod,
        reply_markup: nextBtnMarkup,
      });
    } catch (htmlErr) {
      // Fallback: plain string options & no parse_mode
      console.warn(`[sendNextQuestionPoll] Primary sendPoll failed, falling back to plain stringOptions:`, htmlErr?.message);
      pollMsg = await api.sendPoll({
        chat_id: session.chatId,
        question: questionTitle,
        options: stringOptions,
        is_anonymous: false,
        type: 'quiz',
        correct_option_id: correctOptionId,
        explanation,
        shuffle_options: shuffleOptions,
        open_period: openPeriod,
        reply_markup: nextBtnMarkup,
      });
    }

    if (pollMsg && pollMsg.poll) {
      const pollUpdates = {
        ...(pendingUpdates || {}),
        lastPollId: pollMsg.poll.id,
        lastPollMessageId: pollMsg.message_id,
        lastPollSentAt: Math.floor(Date.now() / 1000),
      };
      try {
        await updateSessionFields(sessionId, pollUpdates, session);
      } catch (dbErr) {
        console.warn('[_trySendQuestionPoll] updateSessionFields retry:', dbErr?.message);
        await updateSessionFields(sessionId, pollUpdates, session).catch(() => {});
      }
      tasks.enqueue(
        'advanceGroupPollFallback',
        { sessionId, expectedIndex: session.currentIndex, timeLimit: openPeriod },
        { delay: openPeriod + 3 }
      ).catch(() => {});
      return true; // success
    }
  } catch (err) {
    const isRateLimit = err?.message?.includes('429') ||
      err?.message?.includes('Too Many Requests') ||
      err?.error_code === 429 ||
      Boolean(err?.parameters?.retry_after);
    console.error(`[_trySendQuestionPoll] Error sending question index ${session.currentIndex} for session ${sessionId} (isRateLimit=${isRateLimit}):`, err?.message);
    await logAppError('_trySendQuestionPoll:ERROR', err?.message || String(err), {
      sessionId,
      currentIndex: session?.currentIndex,
      attemptQId: q?.id,
      isRateLimit,
      errorCode: err?.error_code,
      description: err?.description,
    });
    if (isRateLimit) {
      const retryAfter = Number(err?.parameters?.retry_after || 0);
      if (retryAfter > 0 && retryAfter <= 5) {
        await new Promise((r) => setTimeout(r, retryAfter * 1000));
        try {
          const stringOptions = options.map((o) => (typeof o === 'object' ? (o.text || String(o)) : String(o)));
          const openPeriod = Math.max(CONFIG.POLL.MIN_DURATION, Math.min(timeLimit, CONFIG.POLL.MAX_DURATION));
          const retryPollMsg = await api.sendPoll({
            chat_id: session.chatId,
            question: questionTitle,
            options: stringOptions,
            is_anonymous: false,
            type: 'quiz',
            correct_option_id: correctOptionId,
            explanation,
            shuffle_options: shuffleOptions,
            open_period: openPeriod,
            reply_markup: nextBtnMarkup,
          });
          if (retryPollMsg && retryPollMsg.poll) {
            await updateSessionFields(
              sessionId,
              {
                ...(pendingUpdates || {}),
                lastPollId: retryPollMsg.poll.id,
                lastPollMessageId: retryPollMsg.message_id,
                lastPollSentAt: Math.floor(Date.now() / 1000),
              },
              session
            );
            tasks.enqueue(
              'advanceGroupPollFallback',
              { sessionId, expectedIndex: session.currentIndex, timeLimit: openPeriod },
              { delay: openPeriod + 3 }
            ).catch(() => {});
            return true; // success on retry
          }
        } catch (retryErr) {
          console.error(`[_trySendQuestionPoll] Rate limit retry failed:`, retryErr?.message);
          await logAppError('_trySendQuestionPoll:RETRY_FAILED', retryErr?.message || String(retryErr), {
            sessionId,
            currentIndex: session?.currentIndex,
          });
          const retry2 = Number(retryErr?.parameters?.retry_after || retryAfter || 5);
          await _enqueueGroupPollRetry(sessionId, session.currentIndex, timeLimit, retry2);
          return 'RATE_LIMITED';
        }
      }
      await _enqueueGroupPollRetry(sessionId, session.currentIndex, timeLimit, retryAfter || 5);
      return 'RATE_LIMITED';
    }
    return false;
  }
  await logAppError('_trySendQuestionPoll:POLL_MSG_NULL', `pollMsg was null for question index ${session.currentIndex}`, {
    sessionId,
    currentIndex: session?.currentIndex,
  });
  return false; // pollMsg was null
}

export async function handlePollAnswer(api, pollAnswer) {
  const pollId = pollAnswer.poll_id;
  const tgUser = pollAnswer.user;
  const selectedOptionId = pollAnswer.option_ids?.[0];

  if (selectedOptionId === undefined) return;

  // Ensure user is recorded in users table (cached 1h to avoid DB hit on every poll_answer)
  if (tgUser && tgUser.id) {
    try {
      const seenKey = `user_seen:${tgUser.id}`;
      const seen = await cache.get(seenKey);
      if (!seen) {
        await getOrCreateUser(tgUser);
        await cache.set(seenKey, 1, { ttl: 3600 });
      }
    } catch {}
  }

  let session = await getActiveSessionByPollId(pollId);
  if (!session && tgUser?.id && CONFIG.TURSO?.ENABLED) {
    const fallbackRow = await turso.get(
      'SELECT * FROM quiz_sessions WHERE user_id = ? AND is_group = 0 AND is_active = 1 AND last_poll_id IS NULL ORDER BY id DESC LIMIT 1',
      [Number(tgUser.id)]
    ).catch(() => null);
    if (fallbackRow) {
      session = mapSessionRow(fallbackRow);
    }
  }

  if (!session) return;

  let questions = [];
  try {
    questions = JSON.parse(session.selectedQuestionsJson);
  } catch {
    questions = [];
  }

  const currentQ = questions[session.currentIndex];
  if (!currentQ) return;

  const isCorrect = selectedOptionId === currentQ.correctOptionId;

  if (session.isGroup) {
    try { await cache.delete(`session_misses:${session.id}`); } catch {}
    // Group Multiplayer: calculate timeTaken (seconds)
    const nowSec = Math.floor(Date.now() / 1000);
    const timeTaken = session.lastPollSentAt ? Math.max(1, nowSec - session.lastPollSentAt) : 5;
    const fullName = [tgUser.first_name, tgUser.last_name].filter(Boolean).join(' ') || 'Foydalanuvchi';
    const userHandle = tgUser.username ? `@${tgUser.username}` : '';
    const userName = userHandle ? `${fullName} (${userHandle})` : fullName;

    const ansCacheKey = `ga:${session.id}:${session.currentIndex}:${tgUser.id}`;
    const alreadyCached = await cache.get(ansCacheKey).catch(() => null);
    if (!alreadyCached) {
      let existingAnswer = null;
      if (CONFIG.TURSO?.ENABLED) {
        existingAnswer = await turso.get(
          'SELECT id FROM group_answers WHERE session_id = ? AND question_index = ? AND user_id = ? LIMIT 1',
          [session.id, session.currentIndex, Number(tgUser.id)]
        );
      } else {
        existingAnswer = await db
          .select({ id: groupAnswers.id })
          .from(groupAnswers)
          .where(
            and(
              eq(groupAnswers.sessionId, session.id),
              eq(groupAnswers.questionIndex, session.currentIndex),
              eq(groupAnswers.userId, tgUser.id)
            )
          )
          .get();
      }

      if (!existingAnswer) {
        await cache.set(ansCacheKey, 1, { ttl: 300 }).catch(() => {});
        if (CONFIG.TURSO?.ENABLED) {
          await turso.run(
            'INSERT INTO group_answers (session_id, poll_id, user_id, user_name, question_index, is_correct, time_taken, answered_at) VALUES (?, ?, ?, ?, ?, ?, ?, unixepoch())',
            [session.id, pollId, Number(tgUser.id), userName, session.currentIndex, isCorrect ? 1 : 0, timeTaken]
          );
        } else {
          await db
            .insert(groupAnswers)
            .values({
              sessionId: session.id,
              pollId,
              userId: tgUser.id,
              userName,
              questionIndex: session.currentIndex,
              isCorrect,
              timeTaken,
            })
            .run();
        }

        // If answer was incorrect, record in userMistakes so they can review in private chat
        if (!isCorrect) {
          await saveUserMistake(tgUser.id, currentQ, session.quizId);
        }
      }
    }

    // Group polls stay open for the full open_period so all group members (not just lobby-ready users)
    // can answer; round advances automatically on timer expiry (poll webhook / fallback task) or admin "Next".
  } else {
    // Solo Mode: update score and record mistake if wrong
    try { await cache.delete(`session_misses:${session.id}`); } catch {}
    const nextIndex = session.currentIndex + 1;
    const nextCorrect = isCorrect ? session.correctCount + 1 : session.correctCount;
    const nextWrong = !isCorrect ? session.wrongCount + 1 : session.wrongCount;

    if (!isCorrect) {
      // Save mistake without blocking the next question poll
      saveUserMistake(tgUser.id, currentQ, session.quizId).catch(() => {});
    } else if (session.mode === ACTIONS.MODE_MISTAKES && (currentQ.mistakeId || currentQ.questionText)) {
      // If solved correctly in mistakes mode, remove this mistake from Turso Cloud & local DB
      const mId = Number(currentQ.mistakeId) || 0;
      const qText = currentQ.questionText ? String(currentQ.questionText).trim() : '';

      if (CONFIG.TURSO?.ENABLED) {
        if (qText) {
          turso.run(
            'DELETE FROM user_mistakes WHERE user_id = ? AND (id = ? OR question_text = ?)',
            [Number(tgUser.id), mId, qText]
          ).catch(e => console.warn('[handlePollAnswer] Turso mistake delete failed:', e.message));
        } else if (mId) {
          turso.run(
            'DELETE FROM user_mistakes WHERE id = ? AND user_id = ?',
            [mId, Number(tgUser.id)]
          ).catch(e => console.warn('[handlePollAnswer] Turso mistake delete failed:', e.message));
        }
      }

      try {
        if (qText) {
          await db
            .delete(userMistakes)
            .where(and(eq(userMistakes.userId, tgUser.id), eq(userMistakes.questionText, qText)))
            .run();
        } else if (mId) {
          await db
            .delete(userMistakes)
            .where(and(eq(userMistakes.id, mId), eq(userMistakes.userId, tgUser.id)))
            .run();
        }
      } catch {}
    }

    // Pass updated session + pending DB updates directly into sendNextQuestionPoll so we do 1 single DB write after sendPoll!
    const updatedSession = {
      ...session,
      lastPollId: null,
      correctCount: nextCorrect,
      wrongCount: nextWrong,
      currentIndex: nextIndex,
      lastPollSentAt: Math.floor(Date.now() / 1000),
    };
    await sendNextQuestionPoll(api, session.id, null, updatedSession, {
      correctCount: nextCorrect,
      wrongCount: nextWrong,
      currentIndex: nextIndex,
    });
  }
}

async function _enqueueGroupPollRetry(sessionId, expectedIndex, timeLimit, retryAfterSec = 5) {
  try {
    const key = `poll_retry:${sessionId}:${expectedIndex}`;
    const attempt = await cache.incr(key, 1, { ttl: 300 });
    if (attempt > 5) return;
    const delay = Math.min(Math.max(5, Number(retryAfterSec || 5) + 2), 45);
    await tasks.enqueue(
      'retryGroupPollTask',
      { sessionId, expectedIndex, timeLimit },
      { delay }
    );
  } catch (err) {
    console.warn('[_enqueueGroupPollRetry] Failed:', err?.message || err);
  }
}

async function _sendMessageWithRetry(api, payload) {
  try {
    return await api.sendMessage(payload);
  } catch (err) {
    const retryAfter = Number(err?.parameters?.retry_after || 0);
    const isRateLimit = err?.error_code === 429 || err?.message?.includes('429') || retryAfter > 0;
    if (isRateLimit) {
      if (retryAfter <= 5) {
        const waitMs = Math.max(1, retryAfter || 2) * 1000;
        await new Promise((r) => setTimeout(r, waitMs));
        try {
          return await api.sendMessage(payload);
        } catch (err2) {
          const retry2 = Number(err2?.parameters?.retry_after || 0);
          const isRate2 = err2?.error_code === 429 || err2?.message?.includes('429') || retry2 > 0;
          if (!isRate2) throw err2;
          await tasks.enqueue(
            'retryGroupMessageTask',
            { payload, attempt: 1 },
            { delay: Math.min(Math.max(8, retry2 + 2), 35) }
          ).catch(() => {});
          return null;
        }
      }
      await tasks.enqueue(
        'retryGroupMessageTask',
        { payload, attempt: 1 },
        { delay: Math.min(Math.max(6, retryAfter + 1), 35) }
      ).catch(() => {});
      return null;
    }
    throw err;
  }
}

async function _shouldAutoStopOnTimeout(api, session, nextIndex) {
  if (!session) return false;
  try {
    let shouldStop = false;
    if (session.isGroup) {
      // For group quizzes, check DB directly: stop only if 0 answers exist across ALL 3 consecutive questions
      const justFinishedIndex = Number(nextIndex) - 1;
      if (justFinishedIndex >= 2) {
        const recentWindow = [justFinishedIndex, justFinishedIndex - 1, justFinishedIndex - 2];
        let anyAnswer = null;
        if (CONFIG.TURSO?.ENABLED) {
          anyAnswer = await turso.get(
            'SELECT id FROM group_answers WHERE session_id = ? AND question_index IN (?, ?, ?) LIMIT 1',
            [session.id, ...recentWindow]
          );
        } else {
          anyAnswer = await db
            .select({ id: groupAnswers.id })
            .from(groupAnswers)
            .where(and(eq(groupAnswers.sessionId, session.id), inArray(groupAnswers.questionIndex, recentWindow)))
            .limit(1)
            .get();
        }
        shouldStop = !anyAnswer;
      }
    } else {
      const misses = await cache.incr(`session_misses:${session.id}`, 1, { ttl: 7200 });
      shouldStop = misses >= 3;
    }

    if (shouldStop) {
      try { await cache.delete(`session_misses:${session.id}`); } catch {}
      const resumeIndex = Math.max(0, Number(nextIndex) - 3);
      await updateSessionFields(session.id, { currentIndex: resumeIndex });
      const lang = session.lang || 'UZ';
      try {
        await _sendMessageWithRetry(api, {
          chat_id: session.chatId,
          text: getMessage('QUIZ_AUTO_STOPPED_INACTIVITY', lang),
        });
      } catch (msgErr) {
        await logAppError('_shouldAutoStopOnTimeout:sendMessage', msgErr?.message || String(msgErr), {
          sessionId: session.id,
          chatId: session.chatId,
        });
      }
      await finishSession(api, session.id, true);
      return true;
    }
  } catch (err) {
    await logAppError('_shouldAutoStopOnTimeout:ERROR', err?.message || String(err), {
      sessionId: session?.id,
      chatId: session?.chatId,
    });
  }
  return false;
}

async function _stopPreviousGroupPoll(api, session, alreadyClosedByTelegram = false) {
  if (!session?.isGroup || !session?.lastPollMessageId) return;
  if (alreadyClosedByTelegram) return; // Poll already closed by open_period; skip extra API calls to save group/global rate limits
  try {
    await api.stopPoll({
      chat_id: session.chatId,
      message_id: session.lastPollMessageId,
    });
  } catch {}
  try {
    await api.editMessageReplyMarkup({
      chat_id: session.chatId,
      message_id: session.lastPollMessageId,
      reply_markup: { inline_keyboard: [] },
    });
  } catch {}
}

export async function advanceGroupRound(api, sessionIdOrChatId, timeLimit = 30, fromIndex = null, isAutoTimeout = false) {
  let session = null;
  if (CONFIG.TURSO?.ENABLED) {
    const s = await getSessionById(sessionIdOrChatId);
    session = s && s.isActive ? s : await getActiveSessionByChatId(sessionIdOrChatId);
  } else {
    session = await db
      .select()
      .from(quizSessions)
      .where(and(eq(quizSessions.id, sessionIdOrChatId), eq(quizSessions.isActive, true)))
      .get();

    if (!session) {
      session = await db
        .select()
        .from(quizSessions)
        .where(and(eq(quizSessions.chatId, sessionIdOrChatId), eq(quizSessions.isActive, true)))
        .get();
    }
  }

  if (!session) return;

  // Agar tugma eskirgan savoldan bosilgan bo'lsa (allaqachon boshqa savolga o'tib bo'lingan bo'lsa), e'tiborsiz qoldiramiz
  if (fromIndex !== null && session.currentIndex !== fromIndex) {
    console.log(`[advanceGroupRound] Already advanced (current=${session.currentIndex}, fromIndex=${fromIndex}), aborting`);
    return;
  }

  const nextIndex = session.currentIndex + 1;
  if (nextIndex >= session.totalQuestions) {
    await _stopPreviousGroupPoll(api, session);
    await finishSession(api, session.id);
  } else {
    const quiz = await getQuizMetaById(session.quizId);
    const roundTimeLimit = quiz?.timeLimit || timeLimit || CONFIG.POLL.DEFAULT_TIME_LIMIT;

    // Atomik CAS: Faqat currentIndex kutilgan holatda bo'lsagina yangilaymiz (orqama-ketin 2 marta bosilsa savol tashlab ketmaydi)
    const expectedIdx = fromIndex !== null ? fromIndex : session.currentIndex;
    let affected = -1;
    if (CONFIG.TURSO?.ENABLED) {
      const res = await turso.run(
        'UPDATE quiz_sessions SET current_index = ?, last_poll_id = NULL WHERE id = ? AND current_index = ?',
        [nextIndex, session.id, expectedIdx]
      );
      affected = res?.rowsAffected ?? -1;
    } else {
      const res = await db
        .update(quizSessions)
        .set({ currentIndex: nextIndex, lastPollId: null })
        .where(and(eq(quizSessions.id, session.id), eq(quizSessions.currentIndex, expectedIdx)))
        .run();
      affected = res?.rowsAffected ?? res?.changes ?? -1;
    }

    if (affected === 0) {
      console.log(`[advanceGroupRound] Concurrent advance detected (affected=0), aborting`);
      return;
    }

    await cache.set(`poll_done:${session.id}:${session.currentIndex}`, 1, { ttl: 300 }).catch(() => {});
    await _stopPreviousGroupPoll(api, session);
    if (isAutoTimeout && (await _shouldAutoStopOnTimeout(api, session, nextIndex))) return;
    await sendNextQuestionPoll(api, session.id, roundTimeLimit);
  }
}

export async function advanceGroupRoundByPollId(api, pollId) {
  const pId = String(pollId);
  const session = await getActiveSessionByPollId(pId);

  if (!session) return;

  const nextIndex = session.currentIndex + 1;
  // Clear lastPollId atomically so duplicate poll updates don't trigger twice
  let affected = -1;
  if (CONFIG.TURSO?.ENABLED) {
    const res = await turso.run(
      'UPDATE quiz_sessions SET current_index = ?, last_poll_id = NULL WHERE id = ? AND last_poll_id = ?',
      [nextIndex, session.id, pId]
    );
    affected = res?.rowsAffected ?? -1;
  } else {
    const res = await db
      .update(quizSessions)
      .set({
        currentIndex: nextIndex,
        lastPollId: null,
      })
      .where(and(eq(quizSessions.id, session.id), eq(quizSessions.lastPollId, pId)))
      .run();
    affected = res?.rowsAffected ?? res?.changes ?? -1;
  }
  console.log(`[advanceGroupRoundByPollId] CAS UPDATE result: affected=${affected}, session=${session.id}, pollId=${pId}`);

  // If another concurrent request already updated lastPollId, abort to avoid duplicate question!
  if (affected === 0) {
    console.log(`[advanceGroupRoundByPollId] Duplicate detected (affected=0), aborting for session ${session.id}`);
    return;
  }

  await cache.set(`poll_done:${session.id}:${session.currentIndex}`, 1, { ttl: 300 }).catch(() => {});
  await _stopPreviousGroupPoll(api, session, true);

  if (nextIndex >= session.totalQuestions) {
    await finishSession(api, session.id);
  } else {
    if (await _shouldAutoStopOnTimeout(api, session, nextIndex)) return;
    const quiz = await getQuizMetaById(session.quizId);
    const timeLimit = quiz?.timeLimit || CONFIG.POLL.DEFAULT_TIME_LIMIT;
    await sendNextQuestionPoll(api, session.id, timeLimit);
  }
}

export async function finishSession(api, sessionId, isStopped = false) {
  const session = await getSessionById(sessionId);

  if (!session || !session.isActive) return;

  const shouldClearPayload = !isStopped || (session.currentIndex >= session.totalQuestions);
  let affected = -1;
  if (CONFIG.TURSO?.ENABLED) {
    const res = await turso.run(
      shouldClearPayload
        ? "UPDATE quiz_sessions SET is_active = 0, selected_questions_json = '[]', correct_count = ?, wrong_count = ?, current_index = ? WHERE id = ? AND is_active = 1"
        : 'UPDATE quiz_sessions SET is_active = 0, correct_count = ?, wrong_count = ?, current_index = ? WHERE id = ? AND is_active = 1',
      [session.correctCount || 0, session.wrongCount || 0, session.currentIndex || 0, sessionId]
    );
    affected = res?.rowsAffected ?? -1;
  } else {
    const res = await db
      .update(quizSessions)
      .set(shouldClearPayload ? { isActive: false, selectedQuestionsJson: '[]' } : { isActive: false })
      .where(and(eq(quizSessions.id, sessionId), eq(quizSessions.isActive, true)))
      .run();
    affected = res?.rowsAffected ?? res?.changes ?? -1;
  }

  if (affected === 0) {
    console.log(`[finishSession] Session ${sessionId} already finished concurrently`);
    return;
  }

  // If there is an active poll open, stop it and remove its inline "Next" button
  if (session.lastPollMessageId) {
    try {
      await api.stopPoll({
        chat_id: session.chatId,
        message_id: session.lastPollMessageId,
      });
    } catch {}
    if (session.isGroup) {
      try {
        await api.editMessageReplyMarkup({
          chat_id: session.chatId,
          message_id: session.lastPollMessageId,
          reply_markup: { inline_keyboard: [] },
        });
      } catch {}
    }
  }

  const user = await getUser(session.userId);
  const lang = user?.lang || 'UZ';

  if (session.isGroup) {
    // Generate Leaderboard
    const answers = await getGroupAnswersBySessionId(sessionId);

    const userStats = {};
    for (const a of answers) {
      if (!userStats[a.userId]) {
        userStats[a.userId] = {
          userId: a.userId,
          name: a.userName,
          correct: 0,
          answered: 0,
          totalTime: 0,
        };
      }
      userStats[a.userId].answered += 1;
      userStats[a.userId].totalTime += (a.timeTaken || 0);
      if (a.isCorrect) {
        userStats[a.userId].correct += 1;
      }
    }

    const quiz = await getQuizMetaById(session.quizId);
    const quizTitle = quiz?.title || 'Test';

    // Sort by: correct desc, then totalTime asc
    const sorted = Object.values(userStats).sort((a, b) => {
      if (b.correct !== a.correct) return b.correct - a.correct;
      return a.totalTime - b.totalTime;
    });

    let text = `🏁 <b>${escapeHtml(quizTitle)}</b>\n`;
    text += `${getMessage('GROUP_LEADERBOARD_TITLE', lang)}\n\n`;

    if (sorted.length === 0) {
      text += `${getMessage('GROUP_NO_ANSWERS', lang)}\n`;
    } else {
      const top10 = sorted.slice(0, 10);
      const medals = { 0: '🥇', 1: '🥈', 2: '🥉' };
      for (let i = 0; i < top10.length; i++) {
        const u = top10[i];
        const rank = medals[i] ? `${medals[i]} ${i + 1}.` : `${i + 1}.`;
        const timeStr = getMessage('TIME_SECONDS', lang, { n: u.totalTime });
        const displayName = formatParticipantName(u.name, u.userId);
        text += `${rank} ${displayName} – <b>${u.correct}</b>/${u.answered} (${timeStr})\n`;
      }
    }

    const summary = getMessage('GROUP_QUIZ_SUMMARY', lang, {
      count: sorted.length,
      total: session.totalQuestions,
    });
    text += `\n${summary}`;

    const botUsername = CONFIG.BOT.USERNAME || 'Queasy_uz_Bot';
    const inline_keyboard = [
      [
        {
          text: getMessage('BTN_REVIEW_MISTAKES', lang),
          url: `https://t.me/${botUsername}?start=review_quiz_${session.quizId}`,
        },
      ],
    ];
    if (isStopped && session.currentIndex < session.totalQuestions) {
      inline_keyboard.push([
        {
          text: getMessage('BTN_RESUME_QUIZ', lang),
          callback_data: `${ACTIONS.RESUME_QUIZ_PREFIX}${session.id}`,
        },
      ]);
    }

    const reply_markup = { inline_keyboard };

    await _sendMessageWithRetry(api, {
      chat_id: session.chatId,
      text,
      parse_mode: 'HTML',
      reply_markup,
      disable_web_page_preview: true,
      link_preview_options: { is_disabled: true },
    });
  } else {
    // Solo Scorecard
    const percent = Math.round((session.correctCount / (session.totalQuestions || 1)) * 100);
    const msgKey = isStopped ? 'QUIZ_STOPPED' : 'QUIZ_SOLO_FINISHED';
    let text = getMessage(msgKey, lang, {
      total: session.totalQuestions,
      correct: session.correctCount,
      wrong: session.wrongCount,
      percent,
    });

    // Only offer "Review Mistakes" if the user actually made mistakes in this session (wrongCount > 0)
    // AND there are recorded mistakes for this specific quiz
    let remainingQuizMistakes = 0;
    if (session.wrongCount > 0) {
      try {
        remainingQuizMistakes = await getUserMistakesCount(session.userId, session.quizId || null);
      } catch (err) {
        console.error('Error fetching remaining mistakes for finishSession:', err);
      }
    }

    const isAdmin = CONFIG.ADMINS.includes(Number(session.userId));
    const hasMistakes = session.wrongCount > 0 && remainingQuizMistakes > 0;
    const hasRemainingQuestions = !session.isGroup && (session.currentIndex < session.totalQuestions);

    const inline_keyboard = [];
    if (hasMistakes) {
      inline_keyboard.push([
        {
          text: getMessage('BTN_REVIEW_MISTAKES', lang),
          callback_data: `${ACTIONS.REVIEW_MISTAKES_PREFIX}${session.quizId || 0}`,
        },
      ]);
    }

    if (hasRemainingQuestions) {
      inline_keyboard.push([
        {
          text: getMessage('BTN_RESUME_QUIZ', lang),
          callback_data: `${ACTIONS.RESUME_QUIZ_PREFIX}${session.id}`,
        },
      ]);
    }

    if (inline_keyboard.length > 0) {
      try {
        await api.sendMessage({
          chat_id: session.chatId,
          text,
          parse_mode: 'HTML',
          reply_markup: { inline_keyboard },
        });
      } catch (err) {
        console.error('Error sending finishSession scorecard with inline keyboard:', err);
        try {
          await api.sendMessage({
            chat_id: session.chatId,
            text: text.replace(/<[^>]*>/g, ''),
            reply_markup: { inline_keyboard },
          });
        } catch {}
      }

      // Restore bottom reply keyboard back to Main Menu so "Testni to'xtatish" button disappears
      try {
        await api.sendMessage({
          chat_id: session.chatId,
          text: getMessage('MAIN_MENU_CAPTION', lang),
          parse_mode: 'HTML',
          reply_markup: getMainKeyboard(lang, isAdmin),
        });
      } catch (err) {
        console.error('Error sending MAIN_MENU_CAPTION in finishSession:', err);
      }
    } else {
      // All mistakes resolved or 100% correct - restore Main Reply Keyboard directly in single message (no extra menu message)
      try {
        await api.sendMessage({
          chat_id: session.chatId,
          text,
          parse_mode: 'HTML',
          reply_markup: getMainKeyboard(lang, isAdmin),
        });
      } catch (err) {
        console.error('Error sending finishSession scorecard with main keyboard:', err);
        try {
          await api.sendMessage({
            chat_id: session.chatId,
            text: text.replace(/<[^>]*>/g, ''),
            reply_markup: getMainKeyboard(lang, isAdmin),
          });
        } catch {}
      }
    }
  }
}

export async function stopSession(api, chatId) {
  try {
    const idNum = Number(chatId);
    const isGroupChat = idNum < 0;

    let session;
    if (CONFIG.TURSO?.ENABLED) {
      const row = await turso.get(
        'SELECT * FROM quiz_sessions WHERE chat_id = ? AND is_group = ? AND is_active = 1 ORDER BY id DESC LIMIT 1',
        [idNum, isGroupChat ? 1 : 0]
      );
      session = mapSessionRow(row);
    } else if (isGroupChat) {
      session = await db
        .select()
        .from(quizSessions)
        .where(
          and(
            eq(quizSessions.chatId, idNum),
            eq(quizSessions.isGroup, true),
            eq(quizSessions.isActive, true)
          )
        )
        .orderBy(desc(quizSessions.id))
        .limit(1)
        .get();
    } else {
      session = await db
        .select()
        .from(quizSessions)
        .where(
          and(
            eq(quizSessions.chatId, idNum),
            eq(quizSessions.isGroup, false),
            eq(quizSessions.isActive, true)
          )
        )
        .orderBy(desc(quizSessions.id))
        .limit(1)
        .get();
    }

    if (!session) return false;

    await finishSession(api, session.id, true);
    return true;
  } catch (err) {
    console.error('Error in stopSession:', err);
    return false;
  }
}

export async function resumeQuizSession(api, sessionId, userId = null) {
  try {
    const session = await getSessionById(sessionId);

    if (!session) {
      // Check pre-Turso local SQLite db only to see whether the underlying quiz still exists
      try {
        const localSess = await db.select().from(quizSessions).where(eq(quizSessions.id, Number(sessionId))).get();
        if (localSess && localSess.quizId) {
          const quiz = await getQuizMetaById(localSess.quizId);
          if (!quiz) {
            return { ok: false, reason: 'quiz_deleted' };
          }
          return {
            ok: false,
            reason: 'session_expired',
            quizId: Number(localSess.quizId),
            isGroup: Boolean(localSess.isGroup),
          };
        }
      } catch {}
      return { ok: false, reason: 'session_expired' };
    }

    const quiz = session.quizId ? await getQuizMetaById(session.quizId) : null;
    if (session.quizId && !quiz) {
      return { ok: false, reason: 'quiz_deleted' };
    }

    let parsedQuestions = [];
    try {
      parsedQuestions = JSON.parse(session.selectedQuestionsJson || '[]');
    } catch {
      parsedQuestions = [];
    }

    if (
      !Array.isArray(parsedQuestions) ||
      parsedQuestions.length === 0 ||
      session.currentIndex >= session.totalQuestions ||
      session.currentIndex >= parsedQuestions.length
    ) {
      return {
        ok: false,
        reason: 'session_expired',
        quizId: Number(session.quizId || 0),
        isGroup: Boolean(session.isGroup),
      };
    }

    try { await cache.delete(`session_misses:${session.id}`); } catch {}

    // Deactivate any currently active sessions for this chat (group) or user (solo) to avoid conflicts and reactivate this one
    if (CONFIG.TURSO?.ENABLED) {
      if (session.isGroup) {
        await turso.run(
          'UPDATE quiz_sessions SET is_active = 0 WHERE chat_id = ? AND is_active = 1',
          [session.chatId]
        );
      } else {
        await turso.run(
          'UPDATE quiz_sessions SET is_active = 0 WHERE user_id = ? AND is_active = 1',
          [session.userId]
        );
      }
      await turso.run(
        'UPDATE quiz_sessions SET is_active = 1, last_poll_id = NULL, last_poll_sent_at = unixepoch() WHERE id = ?',
        [session.id]
      );
      await cacheSession({
        ...session,
        isActive: true,
        lastPollId: null,
        lastPollSentAt: Math.floor(Date.now() / 1000),
      });
    } else {
      if (session.isGroup) {
        await db
          .update(quizSessions)
          .set({ isActive: false })
          .where(and(eq(quizSessions.chatId, session.chatId), eq(quizSessions.isActive, true)))
          .run();
      } else {
        await db
          .update(quizSessions)
          .set({ isActive: false })
          .where(and(eq(quizSessions.userId, session.userId), eq(quizSessions.isActive, true)))
          .run();
      }

      await db
        .update(quizSessions)
        .set({ isActive: true, lastPollId: null })
        .where(eq(quizSessions.id, session.id))
        .run();
      await cacheSession({
        ...session,
        isActive: true,
        lastPollId: null,
      });
    }

    const user = await getUser(session.userId);
    const lang = user?.lang || 'UZ';

    // Restore bottom reply keyboard with "Testni to'xtatish" button for solo mode
    await api.sendMessage({
      chat_id: session.chatId,
      text: getMessage('QUIZ_RESUMING', lang, {
        current: session.currentIndex + 1,
        total: session.totalQuestions,
      }),
      parse_mode: 'HTML',
      ...(session.isGroup ? {} : { reply_markup: getStopKeyboard(lang) }),
    });

    const timeLimit = quiz?.timeLimit || CONFIG.POLL.DEFAULT_TIME_LIMIT;

    // Dispatch the skipped/next question
    await sendNextQuestionPoll(api, session.id, timeLimit);
    return { ok: true };
  } catch (err) {
    console.error('Error in resumeQuizSession:', err);
    return { ok: false, reason: 'session_expired' };
  }
}

export async function saveUserMistake(userId, question, originalQuizId = null) {
  const origNum = question.originalNum || (question.orderIndex !== undefined ? question.orderIndex + 1 : null);
  const uid = Number(userId);

  if (CONFIG.TURSO?.ENABLED) {
    try {
      const existing = await turso.get(
        'SELECT id FROM user_mistakes WHERE user_id = ? AND question_text = ?',
        [uid, question.questionText]
      );
      if (!existing) {
        await turso.run(
          'INSERT INTO user_mistakes (user_id, question_text, options_json, correct_option_id, explanation, photo_file_id, original_quiz_id, original_num, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, unixepoch())',
          [
            uid,
            question.questionText,
            JSON.stringify(question.options || []),
            Number(question.correctOptionId) || 0,
            question.explanation || null,
            question.photoFileId || null,
            originalQuizId,
            origNum,
          ]
        );
      }
    } catch (err) {
      console.warn('[session_service] Turso saveUserMistake fallback to local db:', err.message);
    }
  }

  // Prevent duplicate mistake entries for same user and question (local db backup)
  try {
    const existing = await db
      .select()
      .from(userMistakes)
      .where(
        and(
          eq(userMistakes.userId, uid),
          eq(userMistakes.questionText, question.questionText)
        )
      )
      .get();

    if (existing) return;

    await db
      .insert(userMistakes)
      .values({
        userId: uid,
        questionText: question.questionText,
        optionsJson: JSON.stringify(question.options),
        correctOptionId: question.correctOptionId,
        explanation: question.explanation || null,
        photoFileId: question.photoFileId || null,
        photoCaption: question.photoCaption || null,
        originalQuizId,
        originalNum: origNum,
      })
      .run();
  } catch {}
}

export async function getUserMistakesCount(userId, quizId = null) {
  const uid = Number(userId);

  if (CONFIG.TURSO?.ENABLED) {
    try {
      if (quizId && Number(quizId) > 0) {
        const row = await turso.get(
          'SELECT count(*) as count FROM user_mistakes WHERE user_id = ? AND original_quiz_id = ?',
          [uid, Number(quizId)]
        );
        return Number(row?.count || 0);
      }
      const row = await turso.get(
        'SELECT count(*) as count FROM user_mistakes m INNER JOIN quizzes q ON m.original_quiz_id = q.id WHERE m.user_id = ?',
        [uid]
      );
      return Number(row?.count || 0);
    } catch (err) {
      console.warn('[session_service] Turso getUserMistakesCount fallback:', err.message);
    }
  }

  if (quizId && Number(quizId) > 0) {
    return await db.$count(
      userMistakes,
      and(eq(userMistakes.userId, uid), eq(userMistakes.originalQuizId, Number(quizId)))
    );
  }
  return await db.$count(userMistakes, eq(userMistakes.userId, uid));
}

export async function clearUserMistakes(userId) {
  const uid = Number(userId);

  if (CONFIG.TURSO?.ENABLED) {
    try {
      await turso.run('DELETE FROM user_mistakes WHERE user_id = ?', [uid]);
    } catch (err) {
      console.warn('[session_service] Turso clearUserMistakes fallback:', err.message);
    }
  }

  try {
    await db
      .delete(userMistakes)
      .where(eq(userMistakes.userId, uid))
      .run();
  } catch {}
}

export async function getUserMistakesGrouped(userId) {
  const uid = Number(userId);

  if (CONFIG.TURSO?.ENABLED) {
    try {
      const rows = await turso.all(
        `SELECT m.original_quiz_id as quizId, q.title as title, count(*) as count
         FROM user_mistakes m
         INNER JOIN quizzes q ON m.original_quiz_id = q.id
         WHERE m.user_id = ? AND m.original_quiz_id IS NOT NULL AND m.original_quiz_id > 0
         GROUP BY m.original_quiz_id, q.title
         HAVING count > 0`,
        [uid]
      );
      return rows.map(r => ({
        quizId: Number(r.quizId),
        title: r.title,
        count: Number(r.count),
      }));
    } catch (err) {
      console.warn('[session_service] Turso getUserMistakesGrouped fallback:', err.message);
    }
  }


  const mistakes = await db
    .select()
    .from(userMistakes)
    .where(eq(userMistakes.userId, uid))
    .all();

  if (mistakes.length === 0) return [];

  // Group mistakes by originalQuizId (only valid quizzes)
  const groupsMap = new Map();
  for (const m of mistakes) {
    const qId = m.originalQuizId;
    if (!qId || qId <= 0) continue;
    if (!groupsMap.has(qId)) {
      groupsMap.set(qId, { quizId: qId, count: 0 });
    }
    groupsMap.get(qId).count += 1;
  }

  const result = [];
  for (const [quizId, data] of groupsMap.entries()) {
    try {
      const qz = await db.select().from(quizzes).where(eq(quizzes.id, quizId)).get();
      if (qz?.title) {
        result.push({
          quizId,
          title: qz.title,
          count: data.count,
        });
      }
    } catch {}
  }

  return result;
}

export async function isChatAdmin(api, chatId, userId, senderChatId = null, bypassSuperAdmin = true) {
  if (senderChatId && Number(senderChatId) === Number(chatId)) return true;
  if (Number(userId) === 1087968824) return true; // Telegram Anonymous Group Admin
  if (bypassSuperAdmin && CONFIG.ADMINS.includes(Number(userId))) return true;
  try {
    const member = await api.getChatMember({ chat_id: chatId, user_id: userId });
    return ['creator', 'administrator'].includes(member.status);
  } catch (err) {
    const errMsg = String(err?.message || err);
    if (errMsg.includes('upgraded to a supergroup') || errMsg.includes('chat not found') || errMsg.includes('kicked')) {
      try {
        await db.update(groups).set({ isActive: false }).where(eq(groups.groupId, chatId)).run();
      } catch {}
    }
    return false;
  }
}

export async function announceGroupLobby(api, { chatId, userId, quizId, range = null }) {
  const user = await getUser(userId);
  const lang = user?.lang || 'UZ';

  const quiz = await getQuizById(quizId);
  if (!quiz || !quiz.questions || quiz.questions.length === 0) {
    return { success: false, error: getMessage('ERR_QUIZ_EMPTY', lang) };
  }

  let activeSession = null;
  let waitingLobby = null;
  let lobby = null;

  if (CONFIG.TURSO?.ENABLED) {
    activeSession = await turso.get(
      'SELECT id FROM quiz_sessions WHERE chat_id = ? AND is_active = 1 LIMIT 1',
      [chatId]
    );
    if (activeSession) {
      return { success: false, error: getMessage('ERR_GROUP_ACTIVE_QUIZ', lang) };
    }
    waitingLobby = await turso.get(
      "SELECT id FROM group_lobbies WHERE chat_id = ? AND status = 'waiting' LIMIT 1",
      [chatId]
    );
    if (waitingLobby) {
      return { success: false, error: getMessage('ERR_GROUP_ACTIVE_QUIZ', lang) };
    }

    const ins = await turso.run(
      "INSERT INTO group_lobbies (chat_id, quiz_id, owner_id, status, ready_users_json, created_at) VALUES (?, ?, ?, 'waiting', '[]', unixepoch())",
      [chatId, quizId, userId]
    );
    const newLobbyId = ins?.lastInsertRowid ? Number(ins.lastInsertRowid) : 0;
    const lobbyRow = newLobbyId
      ? await turso.get('SELECT * FROM group_lobbies WHERE id = ?', [newLobbyId])
      : await turso.get("SELECT * FROM group_lobbies WHERE chat_id = ? AND status = 'waiting' ORDER BY id DESC LIMIT 1", [chatId]);
    lobby = mapLobbyRow(lobbyRow);
  } else {
    activeSession = await db
      .select({ id: quizSessions.id })
      .from(quizSessions)
      .where(and(eq(quizSessions.chatId, chatId), eq(quizSessions.isActive, true)))
      .limit(1)
      .get();
    if (activeSession) {
      return { success: false, error: getMessage('ERR_GROUP_ACTIVE_QUIZ', lang) };
    }

    waitingLobby = await db
      .select({ id: groupLobbies.id })
      .from(groupLobbies)
      .where(and(eq(groupLobbies.chatId, chatId), eq(groupLobbies.status, 'waiting')))
      .limit(1)
      .get();
    if (waitingLobby) {
      return { success: false, error: getMessage('ERR_GROUP_ACTIVE_QUIZ', lang) };
    }

    await db
      .insert(groupLobbies)
      .values({
        chatId,
        quizId,
        ownerId: userId,
        status: 'waiting',
        readyUsersJson: '[]',
      })
      .run();

    lobby = await db
      .select()
      .from(groupLobbies)
      .where(and(eq(groupLobbies.chatId, chatId), eq(groupLobbies.status, 'waiting')))
      .orderBy(desc(groupLobbies.id))
      .limit(1)
      .get();
  }

  const validRange =
    Array.isArray(range) &&
    range.length === 2 &&
    Number(range[0]) >= 1 &&
    Number(range[1]) >= Number(range[0])
      ? [Number(range[0]), Math.min(Number(range[1]), quiz.questions.length)]
      : null;

  const displayCount = validRange ? (validRange[1] - validRange[0] + 1) : quiz.questions.length;
  const displayTitle = validRange ? `${quiz.title} (${validRange[0]}–${validRange[1]})` : quiz.title;

  const text = getMessage('QUIZ_LOBBY_MSG', lang, {
    title: displayTitle,
    count: displayCount,
    time: quiz.timeLimit || 30,
    shuffle: quiz.shuffleOptions !== false ? getMessage('LABEL_YES', lang) : getMessage('LABEL_NO', lang),
    ready_count: 0,
  });

  if (lobby) {
    try {
      await cache.set(
        `lobby_range:${lobby.id}`,
        JSON.stringify({ range: validRange, count: displayCount, title: displayTitle }),
        { ttl: 86400 }
      );
    } catch {}
  }

  const reply_markup = {
    inline_keyboard: [
      [
        {
          text: `${getMessage('BTN_I_AM_READY', lang)} (0)`,
          callback_data: `${ACTIONS.LOBBY_JOIN_PREFIX}${lobby.id}`,
        },
      ],
      [
        {
          text: getMessage('BTN_START_QUIZ', lang),
          callback_data: `${ACTIONS.LOBBY_START_PREFIX}${lobby.id}`,
        },
        {
          text: getMessage('BTN_CANCEL', lang),
          callback_data: `${ACTIONS.LOBBY_CANCEL_PREFIX}${lobby.id}`,
        },
      ],
    ],
  };

  const msg = await api.sendMessage({
    chat_id: chatId,
    text,
    parse_mode: 'HTML',
    reply_markup,
  });

  if (msg && msg.message_id) {
    if (CONFIG.TURSO?.ENABLED) {
      await turso.run('UPDATE group_lobbies SET message_id = ? WHERE id = ?', [msg.message_id, lobby.id]);
    } else {
      await db
        .update(groupLobbies)
        .set({ messageId: msg.message_id })
        .where(eq(groupLobbies.id, lobby.id))
        .run();
    }
  }

  return { success: true, lobbyId: lobby.id };
}

export async function handleLobbyJoin(api, lobbyId, tgUser) {
  const lobby = CONFIG.TURSO?.ENABLED
    ? mapLobbyRow(await turso.get('SELECT * FROM group_lobbies WHERE id = ?', [lobbyId]))
    : await db.select().from(groupLobbies).where(eq(groupLobbies.id, lobbyId)).get();

  if (!lobby || lobby.status !== 'waiting') {
    return { success: false, error: 'LOBBY_NOT_ACTIVE' };
  }

  let readyUsers = [];
  try {
    readyUsers = JSON.parse(lobby.readyUsersJson);
  } catch {
    readyUsers = [];
  }

  if (readyUsers.some((u) => u.id === tgUser.id)) {
    return { success: false, alreadyReady: true };
  }

  const quiz = await getQuizMetaById(lobby.quizId);
  const lang = 'UZ';

  const userName = [tgUser.first_name, tgUser.last_name].filter(Boolean).join(' ') || getMessage('DEFAULT_USER_NAME', lang);
  readyUsers.push({ id: tgUser.id, name: userName });

  if (CONFIG.TURSO?.ENABLED) {
    await turso.run('UPDATE group_lobbies SET ready_users_json = ? WHERE id = ?', [JSON.stringify(readyUsers), lobbyId]);
  } else {
    await db
      .update(groupLobbies)
      .set({ readyUsersJson: JSON.stringify(readyUsers) })
      .where(eq(groupLobbies.id, lobbyId))
      .run();
  }

  let lobbyMeta = null;
  try {
    const rawMeta = await cache.get(`lobby_range:${lobby.id}`);
    if (rawMeta) {
      const parsed = typeof rawMeta === 'string' ? JSON.parse(rawMeta) : rawMeta;
      if (parsed && !Array.isArray(parsed)) lobbyMeta = parsed;
    }
  } catch {}

  const fullQuiz = lobbyMeta ? null : await getQuizById(lobby.quizId);
  const displayTitle = lobbyMeta?.title || fullQuiz?.title || quiz?.title || 'Test';
  const displayCount = lobbyMeta?.count ?? fullQuiz?.questions?.length ?? 0;

  const text = getMessage('QUIZ_LOBBY_MSG', lang, {
    title: displayTitle,
    count: displayCount,
    time: quiz ? (quiz.timeLimit || 30) : 30,
    shuffle: quiz && quiz.shuffleOptions !== false ? getMessage('LABEL_YES', lang) : getMessage('LABEL_NO', lang),
    ready_count: readyUsers.length,
  });

  const reply_markup = {
    inline_keyboard: [
      [
        {
          text: `${getMessage('BTN_I_AM_READY', lang)} (${readyUsers.length})`,
          callback_data: `${ACTIONS.LOBBY_JOIN_PREFIX}${lobby.id}`,
        },
      ],
      [
        {
          text: getMessage('BTN_START_QUIZ', lang),
          callback_data: `${ACTIONS.LOBBY_START_PREFIX}${lobby.id}`,
        },
        {
          text: getMessage('BTN_CANCEL', lang),
          callback_data: `${ACTIONS.LOBBY_CANCEL_PREFIX}${lobby.id}`,
        },
      ],
    ],
  };

  if (lobby.messageId) {
    try {
      await api.editMessageText({
        chat_id: lobby.chatId,
        message_id: lobby.messageId,
        text,
        parse_mode: 'HTML',
        reply_markup,
      });
    } catch {}
  }

  return { success: true, count: readyUsers.length };
}

export async function handleLobbyStart(api, lobbyId, callerId) {
  const lobby = CONFIG.TURSO?.ENABLED
    ? mapLobbyRow(await turso.get('SELECT * FROM group_lobbies WHERE id = ?', [lobbyId]))
    : await db.select().from(groupLobbies).where(eq(groupLobbies.id, lobbyId)).get();

  if (!lobby || lobby.status !== 'waiting') {
    return { success: false, error: 'LOBBY_NOT_ACTIVE' };
  }

  const isOwner = lobby.ownerId === callerId;
  const isAdmin = await isChatAdmin(api, lobby.chatId, callerId);

  if (!isOwner && !isAdmin) {
    return { success: false, error: 'NOT_ADMIN' };
  }

  let readyUsers = [];
  try {
    readyUsers = JSON.parse(lobby.readyUsersJson);
  } catch {
    readyUsers = [];
  }

  if (readyUsers.length === 0) {
    return { success: false, error: 'NO_PLAYERS' };
  }

  if (CONFIG.TURSO?.ENABLED) {
    await turso.run("UPDATE group_lobbies SET status = 'starting' WHERE id = ?", [lobbyId]);
  } else {
    await db
      .update(groupLobbies)
      .set({ status: 'starting' })
      .where(eq(groupLobbies.id, lobbyId))
      .run();
  }

  const quiz = await getQuizMetaById(lobby.quizId);
  const quizTitle = quiz ? quiz.title : getMessage('DEFAULT_QUIZ_TITLE', 'UZ');

  if (lobby.messageId) {
    try {
      await api.editMessageText({
        chat_id: lobby.chatId,
        message_id: lobby.messageId,
        text: getMessage('GROUP_LOBBY_STARTED', 'UZ', { title: quizTitle, count: readyUsers.length }),
        parse_mode: 'HTML',
      });
    } catch {}
  }

  let lobbyRange = null;
  try {
    const rawRange = await cache.get(`lobby_range:${lobby.id}`);
    if (rawRange) {
      const parsed = typeof rawRange === 'string' ? JSON.parse(rawRange) : rawRange;
      if (Array.isArray(parsed) && parsed.length === 2) lobbyRange = parsed;
      else if (parsed && Array.isArray(parsed.range) && parsed.range.length === 2) lobbyRange = parsed.range;
    }
  } catch {}

  // Start the actual group session
  const res = await startQuizSession(api, {
    chatId: lobby.chatId,
    userId: lobby.ownerId,
    quizId: lobby.quizId,
    isGroup: true,
    mode: lobbyRange ? ACTIONS.MODE_RANGE : ACTIONS.MODE_FULL,
    range: lobbyRange,
  });

  if (CONFIG.TURSO?.ENABLED) {
    await turso.run("UPDATE group_lobbies SET status = 'finished' WHERE id = ?", [lobbyId]);
  } else {
    await db
      .update(groupLobbies)
      .set({ status: 'finished' })
      .where(eq(groupLobbies.id, lobbyId))
      .run();
  }

  return res;
}

export async function handleLobbyCancel(api, lobbyId, callerId) {
  const lobby = CONFIG.TURSO?.ENABLED
    ? mapLobbyRow(await turso.get('SELECT * FROM group_lobbies WHERE id = ?', [lobbyId]))
    : await db.select().from(groupLobbies).where(eq(groupLobbies.id, lobbyId)).get();

  if (!lobby || lobby.status !== 'waiting') {
    return { success: false, error: 'LOBBY_NOT_ACTIVE' };
  }

  const isOwner = lobby.ownerId === callerId;
  const isAdmin = await isChatAdmin(api, lobby.chatId, callerId);

  if (!isOwner && !isAdmin) {
    return { success: false, error: 'NOT_ADMIN' };
  }

  if (CONFIG.TURSO?.ENABLED) {
    await turso.run("UPDATE group_lobbies SET status = 'cancelled' WHERE id = ?", [lobbyId]);
  } else {
    await db
      .update(groupLobbies)
      .set({ status: 'cancelled' })
      .where(eq(groupLobbies.id, lobbyId))
      .run();
  }

  if (lobby.messageId) {
    try {
      await api.editMessageText({
        chat_id: lobby.chatId,
        message_id: lobby.messageId,
        text: getMessage('LOBBY_CANCELLED', 'UZ'),
        parse_mode: 'HTML',
      });
    } catch {}
  }

  return { success: true };
}

export default {
  getSessionById,
  getActiveSessionByChatId,
  getGroupAnswersBySessionId,
  startQuizSession,
  sendNextQuestionPoll,
  handlePollAnswer,
  advanceGroupRound,
  advanceGroupRoundByPollId,
  finishSession,
  stopSession,
  resumeQuizSession,
  saveUserMistake,
  getUserMistakesCount,
  getUserMistakesGrouped,
  clearUserMistakes,
  isChatAdmin,
  announceGroupLobby,
  handleLobbyJoin,
  handleLobbyStart,
  handleLobbyCancel,
};
