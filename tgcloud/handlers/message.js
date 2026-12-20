// tgcloud/handlers/message.js
// Handles all incoming Telegram messages (Private & Group)

import { api, db, InputFile } from 'sdk';
import { eq, and } from 'sdk/db';
import { quizSessions, groupAnswers } from '../schema.js';
import { CONFIG } from '../lib/constants/config.js';
import { ACTIONS, STATES } from '../lib/constants/actions.js';
import { getMessage, isButtonMatch } from '../lib/constants/messages.js';

import {
  getOrCreateUser,
  getUser,
  setUserLanguage,
  getUserState,
  setUserState,
  clearUserState,
  isUserBlocked,
} from '../lib/services/user_service.js';

import {
  checkUserSubscribed,
  addRequiredChannel,
  parseChannelInput,
} from '../lib/services/channel_service.js';

import {
  createQuiz,
  findDuplicateQuizForUser,
  cloneQuiz,
  getQuizById,
  getUserQuizzes,
  getUserQuizzesCount,
} from '../lib/services/quiz_service.js';

import {
  startQuizSession,
  stopSession,
  getUserMistakesCount,
  getUserMistakesGrouped,
  advanceGroupRound,
  announceGroupLobby,
  isChatAdmin,
} from '../lib/services/session_service.js';

import { upsertGroup, deactivateGroup } from '../lib/services/group_service.js';
import { isUserAdmin, getBotStatistics, setMediaChannel } from '../lib/services/admin_service.js';
import { createBatchDraft, setBatchSourceMessageId } from '../lib/services/ai_batch_service.js';
import {
  checkAiQuota,
  checkQuizAccess,
  getSubscriptionStatus,
  redeemPromoCode,
  formatSubscriptionTimeVars,
} from '../lib/services/subscription_service.js';
import { getSubscriptionKeyboard } from '../lib/keyboards/subscription_keyboard.js';

import { getMainKeyboard, getCancelKeyboard, getLanguageReplyKeyboard } from '../lib/keyboards/main_keyboard.js';
import { getKiutRootKeyboard } from '../lib/services/kiut_catalog_service.js';
import { getInlineModeKeyboard } from '../lib/keyboards/mode_keyboard.js';
import { getQuizCardKeyboard, getMyQuizzesPageKeyboard, getMistakesPageKeyboard } from '../lib/keyboards/quiz_keyboard.js';

import { getAdminDashboardKeyboard, getAdminBroadcastTargetKeyboard, getAdminConfirmBroadcastKeyboard } from '../lib/keyboards/admin_keyboard.js';
import { getSubscribeKeyboard, getLanguageKeyboard } from '../lib/keyboards/subscribe_keyboard.js';
import { parseQuizInput } from '../lib/parsers/parser_engine.js';
import { formatQuestionsAsCleanTxt } from '../lib/parsers/txt_exporter.js';
import { formatParticipantName } from '../lib/utils/poll_helpers.js';

async function fetchFileWithRetry(fileId, retries = 2) {
  let lastErr;
  for (let i = 0; i <= retries; i++) {
    try {
      return await api.getFileContent(fileId);
    } catch (e) {
      lastErr = e;
      const msg = String(e?.message || e || '');
      if (i < retries && /fetch|network|timeout|ECONNRESET|ETIMEDOUT/i.test(msg)) {
        await new Promise((r) => setTimeout(r, 400 * (i + 1)));
        continue;
      }
      throw e;
    }
  }
  throw lastErr;
}

function appendQuizWarnings(text, result, lang) {
  let out = text;
  if (result.skippedIndices?.length > 0) {
    const shown = result.skippedIndices.slice(0, 10).map((n) => `#${n}`).join(', ');
    const indices = result.skippedIndices.length > 10 ? `${shown}...` : shown;
    out += getMessage('PARSER_WARN_SKIPPED_QUESTIONS', lang, {
      count: result.skippedIndices.length,
      indices,
    });
  }
  if (result.anomalousOptionItems?.length > 0 && result.dominantOptionCount) {
    const shown = result.anomalousOptionItems
      .slice(0, 8)
      .map((item) => `#${item.index} (${item.count})`)
      .join(', ');
    const items = result.anomalousOptionItems.length > 8 ? `${shown}...` : shown;
    out += getMessage('PARSER_WARN_OPTION_COUNT_MISMATCH', lang, {
      expected: result.dominantOptionCount,
      count: result.anomalousOptionItems.length,
      items,
    });
  }
  return out;
}

async function sendAnswerlessCleanTxt(chatId, baseName, result, lang, replyMarkup, adminCtx = null) {
  const answerlessQuestions = result?.answerlessQuestions;
  if (!Array.isArray(answerlessQuestions) || answerlessQuestions.length === 0) return false;
  const txtContent = formatQuestionsAsCleanTxt(answerlessQuestions);
  if (!txtContent) return false;

  let createdDraftId = null;
  let truncatedCount = 0;
  let effectiveReplyMarkup = replyMarkup;
  const aiAccess = adminCtx?.ownerId ? await checkAiQuota(adminCtx.ownerId) : { allowed: false };
  if (adminCtx?.ownerId && (adminCtx.isAdmin || aiAccess.allowed)) {
    let draftTitle = String(baseName || '')
      .replace(/\.[^/.]+$/, '')
      .trim();
    if (!draftTitle || /^(test|document)$/i.test(draftTitle)) {
      const firstText = String(answerlessQuestions[0]?.questionText || '').trim();
      draftTitle = firstText
        ? firstText.length > 40
          ? `${firstText.slice(0, 40)}...`
          : firstText
        : draftTitle || 'Test';
    }

    try {
      const draft = await createBatchDraft(adminCtx.ownerId, {
        title: draftTitle,
        questions: answerlessQuestions,
      });
      if (draft?.id) {
        createdDraftId = draft.id;
        truncatedCount = Number(draft.resultMeta?.truncatedCount || 0);
        effectiveReplyMarkup = {
          inline_keyboard: [
            [
              {
                text: getMessage('BTN_AI_RESOLVE', lang),
                web_app: { url: `${CONFIG.BOT.WEBAPP_URL}?startapp=ai_batch_${draft.id}` },
              },
            ],
          ],
        };
      }
    } catch (err) {
      console.warn('[message] Failed to create AI batch draft:', err?.message || err);
    }
  }

  const safeBase = String(baseName || 'test')
    .replace(/\.[^/.]+$/, '')
    .replace(/[^a-zA-Z0-9а-яА-ЯёЁўқғҳЎҚҒҲ\s_-]/g, '')
    .trim()
    .replace(/\s+/g, '_')
    .slice(0, 40) || 'test';

  let caption = getMessage('PARSER_CLEAN_TXT_CAPTION', lang, { count: answerlessQuestions.length });
  if (truncatedCount > 0) {
    caption += `\n\n${getMessage('AI_CAP_TRUNCATED_NOTICE', lang, { dropped: truncatedCount })}`;
  }
  const bytes = new TextEncoder().encode(txtContent);
  const sentDoc = await api.sendDocument({
    chat_id: chatId,
    document: new InputFile(bytes, `${safeBase}_clean.txt`, { type: 'text/plain; charset=utf-8' }),
    caption,
    parse_mode: 'HTML',
    reply_markup: effectiveReplyMarkup,
  });
  if (createdDraftId && sentDoc?.message_id) {
    await setBatchSourceMessageId(createdDraftId, sentDoc.message_id).catch(() => {});
  }
  if (!aiAccess.allowed && aiAccess.status?.enforced) {
    await api.sendMessage({
      chat_id: chatId,
      text: getMessage('SUB_AI_PAYWALL', lang),
      parse_mode: 'HTML',
      reply_markup: getSubscriptionKeyboard(lang),
    }).catch(() => {});
  }
  return true;
}

async function sendQuestionOnlyAiDraft(chatId, baseName, result, lang, adminCtx = null) {
  if (!adminCtx?.ownerId) return false;
  const aiAccess = await checkAiQuota(adminCtx.ownerId);
  if (!adminCtx.isAdmin && !aiAccess.allowed) {
    if (aiAccess.status?.enforced) {
      await api.sendMessage({
        chat_id: chatId,
        text: getMessage('SUB_AI_PAYWALL', lang),
        parse_mode: 'HTML',
        reply_markup: getSubscriptionKeyboard(lang),
      });
      return true;
    }
    return false;
  }
  const items = result?.questionOnlyQuestions;
  if (!Array.isArray(items) || items.length === 0) return false;

  let draftTitle = String(baseName || '')
    .replace(/\.[^/.]+$/, '')
    .trim();
  if (!draftTitle || /^(test|document)$/i.test(draftTitle)) {
    const firstText = String(items[0]?.questionText || '').trim();
    draftTitle = firstText
      ? firstText.length > 40
        ? `${firstText.slice(0, 40)}...`
        : firstText
      : draftTitle || 'Test';
  }

  const draft = await createBatchDraft(adminCtx.ownerId, {
    title: draftTitle,
    questions: items,
    mode: 'generate',
  });
  if (!draft?.id) return false;

  const txtContent = items
    .map((q, idx) => `${idx + 1}. ${String(q.questionText || '').trim()}`)
    .join('\n\n');
  const safeBase = String(baseName || 'test')
    .replace(/\.[^/.]+$/, '')
    .replace(/[^a-zA-Z0-9а-яА-ЯёЁўқғҳЎҚҒҲ\s_-]/g, '')
    .trim()
    .replace(/\s+/g, '_')
    .slice(0, 40) || 'test';
  const bytes = new TextEncoder().encode(txtContent);

  const sentMsg = await api.sendDocument({
    chat_id: chatId,
    document: new InputFile(bytes, `${safeBase}_questions.txt`, { type: 'text/plain; charset=utf-8' }),
    caption: getMessage('AI_QUESTION_ONLY_DETECTED', lang, { count: items.length }),
    parse_mode: 'HTML',
    reply_markup: {
      inline_keyboard: [
        [
          {
            text: getMessage('BTN_AI_GENERATE', lang),
            web_app: { url: `${CONFIG.BOT.WEBAPP_URL}?startapp=ai_batch_${draft.id}` },
          },
        ],
      ],
    },
  });

  if (sentMsg?.message_id) {
    await setBatchSourceMessageId(draft.id, sentMsg.message_id).catch(() => {});
  }
  return true;
}

export default async function (message, ctx) {
  if (!message || !message.chat) return;

  const chatId = message.chat.id;
  const isPrivate = message.chat.type === 'private';
  const isGroup = ['group', 'supergroup'].includes(message.chat.type);
  const fromUser = message.from;

  // 1. Group / Supergroup handling
  if (isGroup) {
    if (message.migrate_to_chat_id) {
      await deactivateGroup(chatId);
      await upsertGroup(message.migrate_to_chat_id, message.chat.title || 'Guruh', message.chat.username || null);
      return;
    }
    if (message.migrate_from_chat_id) {
      await deactivateGroup(message.migrate_from_chat_id);
    }

    if (chatId) {
      await upsertGroup(chatId, message.chat.title || 'Guruh', message.chat.username || null, fromUser?.id || null);
    }

    const text = message.text?.trim() || '';
    const botUser = CONFIG.BOT.USERNAME.toLowerCase();

    // Parse Telegram command in group
    const parseGroupCmd = (msgText, targetBotName) => {
      if (!msgText || !msgText.startsWith('/')) return null;
      const match = msgText.trim().match(/^\/([a-zA-Z0-9_]+)(?:@([a-zA-Z0-9_]+))?(?:\s+([\s\S]*))?$/);
      if (!match) return null;
      const [, command, targetBot, rest] = match;
      if (targetBot && targetBot.toLowerCase() !== targetBotName.toLowerCase()) {
        return null;
      }
      return {
        command: command.toLowerCase(),
        argsStr: rest ? rest.trim() : '',
      };
    };

    const cmd = parseGroupCmd(text, botUser);
    if (!cmd) return;

    // Helper: verify admin permission in group
    const verifyAdmin = async () => {
      const isAdmin = await isChatAdmin(api, chatId, fromUser?.id, message.sender_chat?.id);
      if (!isAdmin) {
        await api.sendMessage({
          chat_id: chatId,
          text: getMessage('ONLY_ADMINS_COMMAND', 'UZ'),
        });
        return false;
      }
      return true;
    };

    // 1. /start
    if (cmd.command === 'start') {
      if (cmd.argsStr.startsWith('quiz_')) {
        const quizId = parseInt(cmd.argsStr.replace('quiz_', '').split(/\s+/)[0], 10);
        if (quizId) {
          if (!(await verifyAdmin())) return;
          const res = await announceGroupLobby(api, { chatId, userId: fromUser.id, quizId });
          if (res && !res.success) {
            await api.sendMessage({
              chat_id: chatId,
              text: `⚠️ ${res.error}`,
            });
          }
        }
      } else {
        // Silent clean up for bare /start in groups
        try {
          await api.deleteMessage({ chat_id: chatId, message_id: message.message_id });
        } catch {}
      }
      return;
    }

    // 2. /quiz <id> or bare /quiz
    if (cmd.command === 'quiz') {
      if (!(await verifyAdmin())) return;

      const quizId = parseInt(cmd.argsStr.split(/\s+/)[0], 10);
      if (quizId) {
        const res = await announceGroupLobby(api, {
          chatId,
          userId: fromUser.id,
          quizId,
        });

        if (!res.success) {
          await api.sendMessage({
            chat_id: chatId,
            text: `⚠️ ${res.error}`,
          });
        }
      } else {
        await api.sendMessage({
          chat_id: chatId,
          text: getMessage('GROUP_QUIZ_USAGE_HINT', 'UZ'),
          parse_mode: 'HTML',
        });
      }
      return;
    }

    // /next or /skip (Force advance to next question)
    if (cmd.command === 'next' || cmd.command === 'skip') {
      if (!(await verifyAdmin())) return;

      const session = await db
        .select()
        .from(quizSessions)
        .where(and(eq(quizSessions.chatId, chatId), eq(quizSessions.isActive, true)))
        .get();

      if (!session) {
        await api.sendMessage({
          chat_id: chatId,
          text: getMessage('GROUP_NO_ACTIVE_QUIZ', 'UZ'),
        });
        return;
      }

      if (session.lastPollMessageId) {
        try {
          await api.stopPoll({
            chat_id: session.chatId,
            message_id: session.lastPollMessageId,
          });
        } catch {}
      }

      await advanceGroupRound(api, session.id);
      return;
    }

    // 3. /stop_quiz
    if (cmd.command === 'stop_quiz') {
      if (!(await verifyAdmin())) return;

      const stopped = await stopSession(api, chatId);
      if (!stopped) {
        await api.sendMessage({
          chat_id: chatId,
          text: getMessage('GROUP_NO_ACTIVE_QUIZ', 'UZ'),
        });
      }
      return;
    }

    // 4. /quiz_stats
    if (cmd.command === 'quiz_stats') {
      if (!(await verifyAdmin())) return;

      const session = await db
        .select()
        .from(quizSessions)
        .where(and(eq(quizSessions.chatId, chatId), eq(quizSessions.isActive, true)))
        .get();

      if (!session) {
        await api.sendMessage({
          chat_id: chatId,
          text: getMessage('GROUP_NO_ACTIVE_QUIZ', 'UZ'),
        });
        return;
      }

      const answers = await db
        .select()
        .from(groupAnswers)
        .where(eq(groupAnswers.sessionId, session.id))
        .all();

      const userStats = {};
      for (const a of answers) {
        if (!userStats[a.userId]) {
          userStats[a.userId] = { userId: a.userId, name: a.userName, correct: 0, answered: 0, totalTime: 0 };
        }
        userStats[a.userId].answered += 1;
        userStats[a.userId].totalTime += (a.timeTaken || 0);
        if (a.isCorrect) userStats[a.userId].correct += 1;
      }

      const sorted = Object.values(userStats).sort((a, b) => b.correct - a.correct || a.totalTime - b.totalTime);
      let statsText = getMessage('GROUP_CURRENT_RESULTS', 'UZ') + '\n\n';
      if (sorted.length === 0) {
        statsText += getMessage('GROUP_NO_ANSWERS', 'UZ');
      } else {
        const top10 = sorted.slice(0, 10);
        const medals = { 0: '🥇', 1: '🥈', 2: '🥉' };
        for (let i = 0; i < top10.length; i++) {
          const u = top10[i];
          const rank = medals[i] ? `${medals[i]} ${i + 1}.` : `${i + 1}.`;
          const displayName = formatParticipantName(u.name, u.userId);
          statsText += `${rank} ${displayName} – <b>${u.correct}</b>/${u.answered} (${u.totalTime}s)\n`;
        }
      }
      await api.sendMessage({
        chat_id: chatId,
        text: statsText,
        parse_mode: 'HTML',
        disable_web_page_preview: true,
        link_preview_options: { is_disabled: true },
      });
      return;
    }

    // 5. /quiz_help
    if (cmd.command === 'quiz_help') {
      if (!(await verifyAdmin())) return;

      await api.sendMessage({
        chat_id: chatId,
        text: getMessage('GROUP_HELP_TEXT', 'UZ'),
        parse_mode: 'HTML',
        reply_markup: {
          inline_keyboard: [
            [
              {
                text: getMessage('BTN_CONTACT_ADMIN', 'UZ'),
                url: `tg://user?id=${CONFIG.ADMINS[0]}`,
              },
            ],
          ],
        },
      });
      return;
    }

    // 6. /create_quiz
    if (cmd.command === 'create_quiz') {
      if (!(await verifyAdmin())) return;

      await api.sendMessage({
        chat_id: chatId,
        text: getMessage('CREATE_QUIZ_REDIRECT', 'UZ', { username: CONFIG.BOT.USERNAME }),
        parse_mode: 'HTML',
        reply_markup: {
          inline_keyboard: [
            [
              {
                text: getMessage('BTN_CREATE_QUIZ', 'UZ'),
                url: `https://t.me/${CONFIG.BOT.USERNAME}?start=create`,
              },
            ],
          ],
        },
      });
      return;
    }

    return;
  }

  // 2. Private chat handling
  if (!fromUser) return;

  // Upsert user
  const user = await getOrCreateUser(fromUser);
  if (!user || user.isBlocked) return;

  const lang = user.lang || CONFIG.I18N.DEFAULT_LANG;
  const isAdmin = isUserAdmin(fromUser.id);
  const text = message.text?.trim() || '';

  // Forced Subscription Check (Skip for admins)
  if (!isAdmin) {
    const subCheck = await checkUserSubscribed(api, fromUser.id);
    if (!subCheck.isSubscribed) {
      await api.sendMessage({
        chat_id: chatId,
        text: getMessage('FORCE_SUB_PROMPT', lang),
        parse_mode: 'HTML',
        reply_markup: getSubscribeKeyboard(subCheck.missingChannels, lang),
      });
      return;
    }
  }

  // Get current user FSM state
  const { state, data } = await getUserState(fromUser.id);

  // Admin-only: handle user selection from personal chats for cloning a quiz
  if (state === STATES.ADMIN_CLONE_TO_USER && isAdmin && (message.users_shared || message.user_shared)) {
    const shared = message.users_shared || message.user_shared;
    const picked = Array.isArray(shared?.users) ? shared.users[0] : shared;
    const targetUserId = Number(picked?.user_id || 0);
    const quizId = Number(data?.quizId || shared?.request_id || 0);

    await clearUserState(fromUser.id);

    if (!targetUserId || !quizId) {
      await api.sendMessage({
        chat_id: chatId,
        text: getMessage('ADMIN_CLONE_FAILED', lang),
        reply_markup: getMainKeyboard(lang, isAdmin),
      });
      return;
    }

    const origQuiz = await getQuizById(quizId);
    const cloned = origQuiz
      ? await cloneQuiz(quizId, targetUserId, lang, origQuiz.title)
      : null;

    if (!cloned) {
      await api.sendMessage({
        chat_id: chatId,
        text: getMessage('ADMIN_CLONE_FAILED', lang),
        reply_markup: getMainKeyboard(lang, isAdmin),
      });
      return;
    }

    const safeTitle = String(cloned.title || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const pickedName = [picked?.first_name, picked?.last_name].filter(Boolean).join(' ').trim();
    const targetLabel = picked?.username
      ? `@${picked.username}`
      : pickedName
        ? `${pickedName.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')} (<code>${targetUserId}</code>)`
        : `<code>${targetUserId}</code>`;

    const targetDbUser = await getUser(targetUserId).catch(() => null);
    const targetLang = targetDbUser?.lang || lang || 'UZ';
    const targetIsAdmin = isUserAdmin(targetUserId);

    let dmSent = false;
    try {
      await api.sendMessage({
        chat_id: targetUserId,
        text: getMessage('ADMIN_CLONE_RECEIVER_NOTICE', targetLang, { title: safeTitle }),
        parse_mode: 'HTML',
        reply_markup: getQuizCardKeyboard(cloned, targetLang, true, false, null, targetIsAdmin),
      });
      dmSent = true;
    } catch {
      dmSent = false;
    }

    const confirmText = getMessage(dmSent ? 'ADMIN_CLONE_SUCCESS' : 'ADMIN_CLONE_SUCCESS_NO_DM', lang, {
      title: safeTitle,
      target: targetLabel,
    });
    const promptMessageId = Number(data?.promptMessageId || 0);
    let edited = false;
    if (promptMessageId) {
      try {
        await api.editMessageText({
          chat_id: chatId,
          message_id: promptMessageId,
          text: confirmText,
          parse_mode: 'HTML',
        });
        edited = true;
      } catch {
        edited = false;
      }
    }
    if (!edited) {
      await api.sendMessage({
        chat_id: chatId,
        text: confirmText,
        parse_mode: 'HTML',
        reply_markup: getMainKeyboard(lang, isAdmin),
      });
    }
    return;
  }

  // Handle Cancel / Back command / button
  if (
    text === '/cancel' ||
    isButtonMatch(text, 'BTN_CANCEL') ||
    isButtonMatch(text, 'BTN_BACK')
  ) {
    await clearUserState(fromUser.id);
    await api.sendMessage({
      chat_id: chatId,
      text: getMessage('ACTION_CANCELLED', lang),
      reply_markup: getMainKeyboard(lang, isAdmin),
    });
    return;
  }

  // Handle Stop Quiz command / button
  const isStopQuizText =
    isButtonMatch(text, 'BTN_STOP_QUIZ') ||
    text === '/stop' ||
    text === '/stop_quiz' ||
    text.includes("Testni to'xtatish") ||
    text.includes("to'xtatish") ||
    text.includes("Остановить тест") ||
    text.includes("Stop Quiz") ||
    /to['`’]?xtat|останов|stop/i.test(text);

  if (isStopQuizText) {
    await clearUserState(fromUser.id);
    const stopped = await stopSession(api, chatId);
    if (!stopped) {
      await api.sendMessage({
        chat_id: chatId,
        text: getMessage('NO_ACTIVE_QUIZ', lang),
        reply_markup: getMainKeyboard(lang, isAdmin),
      });
    }
    return;
  }

  if (state === STATES.WAITING_PROMO_CODE && text && !text.startsWith('/')) {
    await clearUserState(fromUser.id);
    const redeemed = await redeemPromoCode(fromUser.id, text);
    if (redeemed.success) {
      const tv = formatSubscriptionTimeVars(redeemed, lang);
      await api.sendMessage({
        chat_id: chatId,
        text: getMessage('SUB_PROMO_SUCCESS', lang, { days: redeemed.days, ai: redeemed.aiQuota, ...tv }),
        parse_mode: 'HTML',
        reply_markup: getMainKeyboard(lang, isAdmin),
      });
    } else {
      const errKey = redeemed.reason === 'already_used' ? 'SUB_PROMO_ALREADY_USED' : 'SUB_PROMO_INVALID';
      await api.sendMessage({
        chat_id: chatId,
        text: getMessage(errKey, lang),
        parse_mode: 'HTML',
        reply_markup: getMainKeyboard(lang, isAdmin),
      });
    }
    return;
  }

  // Handle Active FSM States
  if (state === STATES.SELECTING_MODE || isButtonMatch(text, 'BTN_MODE_FULL') || isButtonMatch(text, 'BTN_MODE_RANGE') || isButtonMatch(text, 'BTN_MODE_RANDOM')) {
    const quizId = data?.quizId;
    if (isButtonMatch(text, 'BTN_MODE_FULL')) {
      if (quizId) {
        const quiz = await getQuizById(quizId);
        if (!quiz || !quiz.questions || quiz.questions.length === 0) {
          await clearUserState(fromUser.id);
          await api.sendMessage({
            chat_id: chatId,
            text: getMessage('ERR_QUIZ_EMPTY', lang),
            reply_markup: getMainKeyboard(lang, isAdmin),
          });
          return;
        }
        await clearUserState(fromUser.id);
        const access = await checkQuizAccess(fromUser.id, { consume: true });
        if (!access.allowed) {
          await api.sendMessage({
            chat_id: chatId,
            text: getMessage('SUB_PAYWALL_TITLE', lang),
            parse_mode: 'HTML',
            reply_markup: getSubscriptionKeyboard(lang),
          });
          return;
        }
        await startQuizSession(api, {
          chatId,
          userId: fromUser.id,
          quizId,
          isGroup: false,
          mode: ACTIONS.MODE_FULL,
        });
        return;
      }
    } else if (isButtonMatch(text, 'BTN_MODE_RANGE')) {
      if (quizId) {
        const quiz = await getQuizById(quizId);
        if (!quiz || !quiz.questions || quiz.questions.length === 0) {
          await clearUserState(fromUser.id);
          await api.sendMessage({
            chat_id: chatId,
            text: getMessage('ERR_QUIZ_EMPTY', lang),
            reply_markup: getMainKeyboard(lang, isAdmin),
          });
          return;
        }
        await setUserState(fromUser.id, STATES.WAITING_FOR_RANGE, { quizId });
        await api.sendMessage({
          chat_id: chatId,
          text: getMessage('PROMPT_ENTER_RANGE', lang, { total: quiz.questions.length }),
          parse_mode: 'HTML',
          reply_markup: getCancelKeyboard(lang),
        });
        return;
      }
    } else if (isButtonMatch(text, 'BTN_MODE_RANDOM')) {
      if (quizId) {
        const quiz = await getQuizById(quizId);
        if (!quiz || !quiz.questions || quiz.questions.length === 0) {
          await clearUserState(fromUser.id);
          await api.sendMessage({
            chat_id: chatId,
            text: getMessage('ERR_QUIZ_EMPTY', lang),
            reply_markup: getMainKeyboard(lang, isAdmin),
          });
          return;
        }
        await setUserState(fromUser.id, STATES.WAITING_FOR_RANDOM_COUNT, { quizId });
        await api.sendMessage({
          chat_id: chatId,
          text: getMessage('PROMPT_ENTER_RANDOM_COUNT', lang, { total: quiz.questions.length }),
          parse_mode: 'HTML',
          reply_markup: getCancelKeyboard(lang),
        });
        return;
      }
    }
  }

  if (state === STATES.WAITING_FOR_RANGE) {
    const match = text.match(/^(\d+)\s*[-:—\s]\s*(\d+)$/);
    if (!match) {
      await api.sendMessage({
        chat_id: chatId,
        text: getMessage('ERR_INVALID_RANGE', lang),
        reply_markup: getCancelKeyboard(lang),
      });
      return;
    }

    const start = parseInt(match[1], 10);
    const end = parseInt(match[2], 10);
    const quizId = data.quizId;
    const quiz = await getQuizById(quizId);

    if (!quiz || !quiz.questions || quiz.questions.length === 0 || start < 1 || end > quiz.questions.length || start > end) {
      await api.sendMessage({
        chat_id: chatId,
        text: getMessage('ERR_INVALID_RANGE', lang),
        reply_markup: getCancelKeyboard(lang),
      });
      return;
    }

    await clearUserState(fromUser.id);
    const access = await checkQuizAccess(fromUser.id, { consume: true });
    if (!access.allowed) {
      await api.sendMessage({
        chat_id: chatId,
        text: getMessage('SUB_PAYWALL_TITLE', lang),
        parse_mode: 'HTML',
        reply_markup: getSubscriptionKeyboard(lang),
      });
      return;
    }
    await startQuizSession(api, {
      chatId,
      userId: fromUser.id,
      quizId,
      isGroup: false,
      mode: ACTIONS.MODE_RANGE,
      range: [start, end],
    });
    return;
  }

  if (state === STATES.WAITING_FOR_RANDOM_COUNT) {
    const count = parseInt(text, 10);
    const quizId = data.quizId;
    const quiz = await getQuizById(quizId);

    if (!quiz || !quiz.questions || quiz.questions.length === 0 || isNaN(count) || count < 1 || count > quiz.questions.length) {
      await api.sendMessage({
        chat_id: chatId,
        text: getMessage('ERR_INVALID_COUNT', lang, { total: quiz?.questions?.length || 0 }),
        reply_markup: getCancelKeyboard(lang),
      });
      return;
    }

    await clearUserState(fromUser.id);
    const access = await checkQuizAccess(fromUser.id, { consume: true });
    if (!access.allowed) {
      await api.sendMessage({
        chat_id: chatId,
        text: getMessage('SUB_PAYWALL_TITLE', lang),
        parse_mode: 'HTML',
        reply_markup: getSubscriptionKeyboard(lang),
      });
      return;
    }
    await startQuizSession(api, {
      chatId,
      userId: fromUser.id,
      quizId,
      isGroup: false,
      mode: ACTIONS.MODE_RANDOM,
      randomCount: count,
    });
    return;
  }

  if (state === STATES.ADMIN_BROADCAST_TEXT && isAdmin) {
    // 1. Prevent accidental broadcasting of bot commands (e.g. /start, /help)
    if (text && text.startsWith('/')) {
      await api.sendMessage({
        chat_id: chatId,
        text: getMessage('ERR_BROADCAST_COMMAND', lang),
        parse_mode: 'HTML',
      });
      return;
    }

    // 2. Prevent accidental broadcasting of bot reply buttons
    const menuBtnKeys = [
      'BTN_UPLOAD_TEST',
      'BTN_MY_QUIZZES',
      'BTN_MY_MISTAKES',
      'BTN_ADD_TO_GROUP',
      'BTN_SHARE_BOT',
      'BTN_LANGUAGE',
      'BTN_PRO',
      'BTN_HELP',
      'BTN_ADMIN',
      'BTN_STOP_QUIZ',
    ];
    const allMenuButtons = [
      ...menuBtnKeys.flatMap((k) => CONFIG.I18N.SUPPORTED.map((l) => getMessage(k, l))),
      "🇺🇿 O'zbekcha", '🇷🇺 Русский', '🇺🇸 English',
    ];

    if (allMenuButtons.includes(text)) {
      await api.sendMessage({
        chat_id: chatId,
        text: getMessage('ERR_BROADCAST_BUTTON', lang),
        parse_mode: 'HTML',
      });
      return;
    }

    // Store message reference so copyMessage can replicate any message type (photo, video, doc, voice, text, etc.)
    await setUserState(fromUser.id, STATES.ADMIN_BROADCAST_TEXT, {
      fromChatId: chatId,
      messageId: message.message_id,
      broadcastText: text || message.caption || '',
      target: 'users',
      buttons: [],
    });

    await api.sendMessage({
      chat_id: chatId,
      text: getMessage('PROMPT_BROADCAST_TARGET', lang),
      reply_to_message_id: message.message_id,
      parse_mode: 'HTML',
      reply_markup: getAdminBroadcastTargetKeyboard(lang),
    });
    return;
  }

  if (state === STATES.ADMIN_BROADCAST_BUTTONS && isAdmin) {
    const rawLines = String(message.text || '').split('\n').map((l) => l.trim()).filter(Boolean);
    const parsedButtons = [];
    for (const line of rawLines) {
      const parts = line.split('|');
      if (parts.length < 2) continue;
      const label = parts[0].trim();
      let url = parts.slice(1).join('|').trim();
      if (url.startsWith('t.me/')) url = `https://${url}`;
      if (label && /^https?:\/\/.+/.test(url)) {
        parsedButtons.push([{ text: label.slice(0, 64), url }]);
      }
    }

    if (parsedButtons.length === 0) {
      await api.sendMessage({
        chat_id: chatId,
        text: getMessage('ERR_BROADCAST_BUTTONS_FORMAT', lang),
        parse_mode: 'HTML',
      });
      return;
    }

    const prevData = data || {};
    const target = prevData.target || 'users';
    await setUserState(fromUser.id, STATES.ADMIN_BROADCAST_TEXT, {
      ...prevData,
      target,
      buttons: parsedButtons,
    });

    await api.sendMessage({
      chat_id: chatId,
      text: getMessage('BROADCAST_CONFIRM_TARGET', lang, {
        target: target === 'groups'
          ? getMessage('BTN_BCAST_TARGET_GROUPS', lang)
          : target === 'both'
          ? getMessage('BTN_BCAST_TARGET_ALL', lang)
          : target === 'today'
          ? getMessage('BTN_BCAST_TARGET_TODAY', lang)
          : getMessage('BTN_BCAST_TARGET_USERS', lang),
        count: '...',
        buttons_info: `🔗 Tugmalar: <b>${parsedButtons.length}</b> ta\n`,
      }),
      parse_mode: 'HTML',
      reply_markup: getAdminConfirmBroadcastKeyboard(lang),
    });
    return;
  }

  if (state === STATES.ADMIN_ADD_CHANNEL && isAdmin) {
    try {
      const targetChat = parseChannelInput(message);
      const chatInfo = await api.getChat({ chat_id: targetChat });

      // Verify bot is an administrator in the target channel so getChatMember works for users
      const me = await api.getMe();
      const botMember = await api.getChatMember({
        chat_id: chatInfo.id,
        user_id: me.id,
      });
      if (!['administrator', 'creator'].includes(botMember?.status)) {
        throw new Error('Bot ushbu kanalda administrator emas');
      }

      let inviteLink =
        chatInfo.invite_link ||
        (chatInfo.username ? `https://t.me/${chatInfo.username}` : null);
      if (!inviteLink && typeof api.exportChatInviteLink === 'function') {
        try {
          inviteLink = await api.exportChatInviteLink({ chat_id: chatInfo.id });
        } catch {
          // Will be validated in addRequiredChannel
        }
      }

      await addRequiredChannel({
        channelId: chatInfo.id,
        channelUsername: chatInfo.username,
        title: chatInfo.title,
        inviteLink,
      });

      await clearUserState(fromUser.id);
      await api.sendMessage({
        chat_id: chatId,
        text: getMessage('CHANNEL_ADDED', lang),
        reply_markup: getMainKeyboard(lang, isAdmin),
      });
    } catch (err) {
      await api.sendMessage({
        chat_id: chatId,
        text: getMessage('ERR_ADD_CHANNEL', lang, { error: err.message }),
        reply_markup: getCancelKeyboard(lang),
      });
    }
    return;
  }

  if (state === STATES.WAITING_FOR_MEDIA_CHANNEL && isAdmin) {
    try {
      let targetChatId = null;

      if (message.forward_from_chat) {
        targetChatId = message.forward_from_chat.id;
      } else if (text) {
        targetChatId = text.trim();
        if (!targetChatId.startsWith('@') && !targetChatId.startsWith('-')) {
          if (/^-?\d+$/.test(targetChatId)) {
            targetChatId = targetChatId;
          } else {
            targetChatId = `@${targetChatId}`;
          }
        }
      }

      if (!targetChatId) {
        await api.sendMessage({
          chat_id: chatId,
          text: getMessage('ERR_MEDIA_CHANNEL_INVALID', lang),
          reply_markup: getCancelKeyboard(lang),
        });
        return;
      }

      const chatInfo = await api.getChat({ chat_id: targetChatId });
      if (!chatInfo || chatInfo.type !== 'channel') {
        await api.sendMessage({
          chat_id: chatId,
          text: getMessage('ERR_MEDIA_CHANNEL_INVALID', lang),
          reply_markup: getCancelKeyboard(lang),
        });
        return;
      }

      // Check bot membership & admin rights
      try {
        const botMember = await api.getChatMember({
          chat_id: chatInfo.id,
          user_id: CONFIG.BOT.ID,
        });

        const isBotAdmin = botMember && ['creator', 'administrator'].includes(botMember.status);
        if (!isBotAdmin || botMember.can_post_messages === false) {
          await api.sendMessage({
            chat_id: chatId,
            text: getMessage('ERR_MEDIA_CHANNEL_NOT_ADMIN', lang),
            reply_markup: getCancelKeyboard(lang),
          });
          return;
        }
      } catch (checkErr) {
        await api.sendMessage({
          chat_id: chatId,
          text: getMessage('ERR_MEDIA_CHANNEL_NOT_ADMIN', lang),
          reply_markup: getCancelKeyboard(lang),
        });
        return;
      }

      await setMediaChannel({
        channelId: String(chatInfo.id),
        channelUsername: chatInfo.username ? `@${chatInfo.username}` : null,
        title: chatInfo.title || 'Media Channel',
      });

      await clearUserState(fromUser.id);
      await api.sendMessage({
        chat_id: chatId,
        text: getMessage('ADMIN_MEDIA_CHANNEL_SAVED', lang, {
          title: chatInfo.title || 'Media Channel',
          channelId: chatInfo.id,
          id: chatInfo.id,
        }),
        parse_mode: 'HTML',
        reply_markup: getMainKeyboard(lang, isAdmin),
      });
    } catch (err) {
      await api.sendMessage({
        chat_id: chatId,
        text: getMessage('ERR_MEDIA_CHANNEL_INVALID', lang),
        reply_markup: getCancelKeyboard(lang),
      });
    }
    return;
  }

  // Handle File Uploads (.txt, .docx, .docm, .doc, .xlsx, .pdf)
  if (message.document) {
    const doc = message.document;
    const fileName = doc.file_name || 'test.txt';
    const lowerName = fileName.toLowerCase();
    const isSupportedExt =
      lowerName.endsWith('.txt') ||
      lowerName.endsWith('.docx') ||
      lowerName.endsWith('.docm') ||
      lowerName.endsWith('.doc') ||
      lowerName.endsWith('.xlsx') ||
      lowerName.endsWith('.pdf');

    if (!isSupportedExt) {
      const extMatch = /\.[^/.]+$/.exec(lowerName);
      const ext = extMatch ? extMatch[0] : (doc.mime_type || 'file');
      await api.sendMessage({
        chat_id: chatId,
        text: getMessage('FILE_ERR_UNSUPPORTED_FORMAT', lang, { ext }),
        parse_mode: 'HTML',
        reply_markup: getMainKeyboard(lang, isAdmin),
      });
      return;
    }

    if (doc.file_size && doc.file_size > 20 * 1024 * 1024) {
      await api.sendMessage({
        chat_id: chatId,
        text: getMessage('FILE_ERR_TOO_LARGE', lang),
        parse_mode: 'HTML',
        reply_markup: getMainKeyboard(lang, isAdmin),
      });
      return;
    }

    if (isSupportedExt) {
      let progressMsg = null;
      try {
        const [pMsg, bytes] = await Promise.all([
          api.sendMessage({
            chat_id: chatId,
            text: getMessage('FILE_PROCESSING', lang),
          }).catch(() => null),
          api.getFileContent ? fetchFileWithRetry(doc.file_id) : api.getFileContent(doc.file_id),
        ]);
        progressMsg = pMsg;
        const result = parseQuizInput(bytes, fileName, lang);

        if (!result.success) {
          if (progressMsg?.message_id) {
            try {
              await api.deleteMessage({ chat_id: chatId, message_id: progressMsg.message_id });
            } catch {}
          }
          const replyMarkup = getMainKeyboard(lang, isAdmin);
          let sentCombined = false;
          if (result.noCorrectAnswers && result.answerlessQuestions?.length > 0) {
            sentCombined = await sendAnswerlessCleanTxt(chatId, fileName, result, lang, replyMarkup, {
              isAdmin,
              ownerId: fromUser.id,
            }).catch((e) => {
              console.warn('Failed to send clean txt:', e?.message || e);
              return false;
            });
          } else if (result.noOptions && result.questionOnlyQuestions?.length > 0) {
            sentCombined = await sendQuestionOnlyAiDraft(chatId, fileName, result, lang, {
              isAdmin,
              ownerId: fromUser.id,
            }).catch((e) => {
              console.warn('Failed to create AI generate draft:', e?.message || e);
              return false;
            });
          }
          if (!sentCombined) {
            await api.sendMessage({
              chat_id: chatId,
              text: `${getMessage('PARSER_ERROR_HEADER', lang)}${result.error}`,
              parse_mode: 'HTML',
              reply_markup: replyMarkup,
            });
          }
          return;
        }

        const existingDup = await findDuplicateQuizForUser(fromUser.id, result.title, result.questions);
        if (existingDup) {
          if (state && state !== STATES.IDLE) {
            await clearUserState(fromUser.id);
          }
          const safeTitle = String(existingDup.title || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
          const dupText = getMessage('QUIZ_DUPLICATE_FOUND', lang, {
            title: safeTitle,
            total: existingDup.totalQuestions,
          });
          const dupMarkup = getQuizCardKeyboard(existingDup, lang, true, false, null, isAdmin);
          let editedDup = false;
          if (progressMsg?.message_id) {
            try {
              await api.editMessageText({
                chat_id: chatId,
                message_id: progressMsg.message_id,
                text: dupText,
                parse_mode: 'HTML',
                reply_markup: dupMarkup,
              });
              editedDup = true;
            } catch {}
          }
          if (!editedDup) {
            await api.sendMessage({
              chat_id: chatId,
              text: dupText,
              parse_mode: 'HTML',
              reply_markup: dupMarkup,
            });
          }
          await api.sendMessage({
            chat_id: chatId,
            text: getMessage('MAIN_MENU_CAPTION', lang),
            parse_mode: 'HTML',
            reply_markup: getMainKeyboard(lang, isAdmin),
          });
          return;
        }

        const newQuiz = await createQuiz(fromUser.id, result.title, result.questions);
        if (state && state !== STATES.IDLE) {
          await clearUserState(fromUser.id);
        }

        const successText = appendQuizWarnings(
          getMessage('PARSER_SUCCESS', lang, {
            title: newQuiz.title,
            total: result.questions.length,
            time: newQuiz.timeLimit,
          }),
          result,
          lang
        );
        const successMarkup = getQuizCardKeyboard(newQuiz, lang, true, false, null, isAdmin);

        let edited = false;
        if (progressMsg?.message_id) {
          try {
            await api.editMessageText({
              chat_id: chatId,
              message_id: progressMsg.message_id,
              text: successText,
              parse_mode: 'HTML',
              reply_markup: successMarkup,
            });
            edited = true;
          } catch {}
        }

        if (!edited) {
          await api.sendMessage({
            chat_id: chatId,
            text: successText,
            parse_mode: 'HTML',
            reply_markup: successMarkup,
          });
        }
      } catch (err) {
        if (progressMsg?.message_id) {
          try {
            await api.deleteMessage({ chat_id: chatId, message_id: progressMsg.message_id });
          } catch {}
        }
        await api.sendMessage({
          chat_id: chatId,
          text: getMessage('FILE_PROCESS_ERROR', lang, { error: err.message }),
          reply_markup: getMainKeyboard(lang, isAdmin),
        });
      }
      return;
    }
  }

  // Handle Commands
  if (text.startsWith('/pro')) {
    await clearUserState(fromUser.id);
    const st = await getSubscriptionStatus(fromUser.id);
    if (st.isActive) {
      const tv = formatSubscriptionTimeVars(st, lang);
      await api.sendMessage({
        chat_id: chatId,
        text: getMessage('SUB_ACTIVATED', lang, { ...tv, ai: st.aiQuotaRemaining }),
        parse_mode: 'HTML',
        reply_markup: getSubscriptionKeyboard(lang),
      });
    } else {
      await api.sendMessage({
        chat_id: chatId,
        text: getMessage('SUB_PAYWALL_TITLE', lang),
        parse_mode: 'HTML',
        reply_markup: getSubscriptionKeyboard(lang),
      });
    }
    return;
  }

  if (text.startsWith('/promo')) {
    await clearUserState(fromUser.id);
    const codeArg = text.split(/\s+/)[1];
    if (!codeArg) {
      await setUserState(fromUser.id, STATES.WAITING_PROMO_CODE);
      await api.sendMessage({
        chat_id: chatId,
        text: getMessage('SUB_PROMO_PROMPT', lang),
        parse_mode: 'HTML',
      });
      return;
    }
    const redeemed = await redeemPromoCode(fromUser.id, codeArg);
    if (redeemed.success) {
      const tv = formatSubscriptionTimeVars(redeemed, lang);
      await api.sendMessage({
        chat_id: chatId,
        text: getMessage('SUB_PROMO_SUCCESS', lang, { days: redeemed.days, ai: redeemed.aiQuota, ...tv }),
        parse_mode: 'HTML',
      });
    } else {
      const errKey = redeemed.reason === 'already_used' ? 'SUB_PROMO_ALREADY_USED' : 'SUB_PROMO_INVALID';
      await api.sendMessage({
        chat_id: chatId,
        text: getMessage(errKey, lang),
        parse_mode: 'HTML',
      });
    }
    return;
  }

  if (text.startsWith('/start')) {
    await clearUserState(fromUser.id);
    const param = text.split(/\s+/)[1];

    if (param && param.startsWith('review_quiz_')) {
      const quizId = parseInt(param.replace('review_quiz_', ''), 10);
      if (quizId) {
        await startQuizSession(api, {
          chatId,
          userId: fromUser.id,
          quizId,
          isGroup: false,
          mode: ACTIONS.MODE_MISTAKES,
        });
        return;
      }
    }

    if (param && param.startsWith('quiz_')) {
      const quizId = parseInt(param.replace('quiz_', ''), 10);
      const quiz = await getQuizById(quizId);

      if (quiz) {
        const isOwner = quiz.ownerId === fromUser.id;
        const mistakesCount = await getUserMistakesCount(fromUser.id, quiz.id);
        await api.sendMessage({
          chat_id: chatId,
          text: getMessage('QUIZ_INFO_TITLE', lang, {
            id: quiz.id,
            title: quiz.title,
            count: quiz.questions?.length ?? (quiz.questionCount || 0),
            time: `${quiz.timeLimit}s`,
            shuffle: quiz.shuffleOptions ? getMessage('LABEL_YES', lang) : getMessage('LABEL_NO', lang),
          }),
          parse_mode: 'HTML',
          reply_markup: getQuizCardKeyboard(quiz, lang, isOwner, mistakesCount > 0, null, isAdmin),
        });
        return;
      }
    }

    const userName = [fromUser.first_name, fromUser.last_name].filter(Boolean).join(' ');
    await api.sendMessage({
      chat_id: chatId,
      text: getMessage('START_WELCOME', lang, { name: userName }),
      parse_mode: 'HTML',
      reply_markup: getMainKeyboard(lang, isAdmin),
    });
    return;
  }

  if (text === '/pro' || isButtonMatch(text, 'BTN_PRO')) {
    const st = await getSubscriptionStatus(fromUser.id);
    const msgText = st.isActive
      ? getMessage('SUB_MENU_ACTIVE', lang, {
          ...formatSubscriptionTimeVars(st, lang),
          ai: st.aiQuotaRemaining ?? 0,
        })
      : getMessage('SUB_MENU_FREE', lang, {
          free: st.freeRemaining ?? 0,
          daily: st.dailyRemaining ?? 0,
        });
    await api.sendMessage({
      chat_id: chatId,
      text: msgText,
      parse_mode: 'HTML',
      reply_markup: getSubscriptionKeyboard(lang),
    });
    return;
  }

  if (text === '/help' || isButtonMatch(text, 'BTN_HELP')) {
    await api.sendMessage({
      chat_id: chatId,
      text: getMessage('HELP_TEXT', lang),
      parse_mode: 'HTML',
      reply_markup: getMainKeyboard(lang, isAdmin),
    });
    return;
  }

  if (text === '/myquizzes' || isButtonMatch(text, 'BTN_MY_QUIZZES')) {
    const [quizzesList, count] = await Promise.all([
      getUserQuizzes(fromUser.id, 0),
      getUserQuizzesCount(fromUser.id),
    ]);

    if (count === 0) {
      await api.sendMessage({
        chat_id: chatId,
        text: getMessage('ERR_NO_QUIZZES', lang),
        reply_markup: getMainKeyboard(lang, isAdmin),
      });
      return;
    }

    await api.sendMessage({
      chat_id: chatId,
      text: getMessage('MY_QUIZZES_TITLE', lang, { count }),
      parse_mode: 'HTML',
      reply_markup: getMyQuizzesPageKeyboard(quizzesList, 0, count, lang),
    });
    return;
  }

  // Handle KIUT Tests Center button
  if (text === '/kiut' || isButtonMatch(text, 'BTN_KIUT_TEST')) {
    const inline_keyboard = await getKiutRootKeyboard();

    await api.sendMessage({
      chat_id: chatId,
      text: getMessage('KIUT_MENU_HEADER', lang),
      parse_mode: 'HTML',
      reply_markup: { inline_keyboard },
    });
    return;
  }

  if (text === '/mistakes' || isButtonMatch(text, 'BTN_MY_MISTAKES')) {
    const grouped = await getUserMistakesGrouped(fromUser.id);

    if (grouped.length === 0) {
      await api.sendMessage({
        chat_id: chatId,
        text: getMessage('MISTAKES_EMPTY', lang),
        reply_markup: getMainKeyboard(lang, isAdmin),
      });
      return;
    }

    const totalMistakes = grouped.reduce((sum, g) => sum + g.count, 0);

    await api.sendMessage({
      chat_id: chatId,
      text: getMessage('MISTAKES_CHOOSE_SUBJECT', lang, { count: totalMistakes }),
      parse_mode: 'HTML',
      reply_markup: getMistakesPageKeyboard(grouped, 0, lang),
    });
    return;
  }


  if (isButtonMatch(text, 'BTN_UPLOAD_TEST')) {
    await api.sendMessage({
      chat_id: chatId,
      text: getMessage('UPLOAD_INSTRUCTION', lang),
      parse_mode: 'HTML',
      reply_markup: getMainKeyboard(lang, isAdmin),
    });
    return;
  }

  // Handle language button click
  if (text === '/set_language' || isButtonMatch(text, 'BTN_LANGUAGE')) {
    await api.sendMessage({
      chat_id: chatId,
      text: getMessage('LANG_CHOOSE_PROMPT', lang),
      parse_mode: 'HTML',
      reply_markup: getLanguageReplyKeyboard(lang),
    });
    return;
  }

  // Handle language reply selection
  if (text === "🇺🇿 O'zbekcha" || text === '🇷🇺 Русский' || text === '🇺🇸 English') {
    let newLang = 'UZ';
    if (text === '🇷🇺 Русский') newLang = 'RU';
    if (text === '🇺🇸 English') newLang = 'EN';

    await setUserLanguage(fromUser.id, newLang);

    await api.sendMessage({
      chat_id: chatId,
      text: getMessage('LANG_CHANGED_SUCCESS', newLang),
      reply_markup: getMainKeyboard(newLang, isAdmin),
    });
    return;
  }

  if (isButtonMatch(text, 'BTN_ADD_TO_GROUP')) {
    const adminPerms = 'post_messages+delete_messages+restrict_members+pin_messages+manage_topics';
    await api.sendMessage({
      chat_id: chatId,
      text: getMessage('GROUP_ADD_PROMPT', lang),
      parse_mode: 'HTML',
      reply_markup: {
        inline_keyboard: [
          [
            {
              text: getMessage('BTN_SELECT_AND_ADD_GROUP', lang),
              url: `https://t.me/${CONFIG.BOT.USERNAME}?startgroup&admin=${adminPerms}`,
            },
          ],
        ],
      },
    });
    return;
  }

  if (isButtonMatch(text, 'BTN_SHARE_BOT')) {
    const shareText = encodeURIComponent(getMessage('SHARE_BOT_TEXT', lang));
    const shareUrl = encodeURIComponent(`https://t.me/${CONFIG.BOT.USERNAME}`);
    await api.sendMessage({
      chat_id: chatId,
      text: getMessage('SHARE_BOT_CAPTION', lang, { username: CONFIG.BOT.USERNAME }),
      parse_mode: 'HTML',
      reply_markup: {
        inline_keyboard: [
          [
            {
              text: getMessage('BTN_SHARE_TO_FRIENDS', lang),
              url: `https://t.me/share/url?url=${shareUrl}&text=${shareText}`,
            },
          ],
        ],
      },
    });
    return;
  }

  if ((text === '/admin' || isButtonMatch(text, 'BTN_ADMIN')) && isAdmin) {
    await api.sendMessage({
      chat_id: chatId,
      text: getMessage('ADMIN_WELCOME', lang),
      parse_mode: 'HTML',
      reply_markup: getAdminDashboardKeyboard(lang),
    });
    return;
  }

  // Check if message text is a pasted quiz (multiple lines, test formatting)
  if (text.includes('\n') && (text.includes('A)') || text.includes('?') || text.includes('++++') || text.includes('1.'))) {
    const result = parseQuizInput(text, 'Test.txt', lang);
    if (result.success && result.questions.length > 0) {
      const existingDup = await findDuplicateQuizForUser(fromUser.id, result.title, result.questions);
      if (existingDup) {
        await clearUserState(fromUser.id);
        const safeTitle = String(existingDup.title || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
        await api.sendMessage({
          chat_id: chatId,
          text: getMessage('QUIZ_DUPLICATE_FOUND', lang, {
            title: safeTitle,
            total: existingDup.totalQuestions,
          }),
          parse_mode: 'HTML',
          reply_markup: getQuizCardKeyboard(existingDup, lang, true, false, null, isAdmin),
        });
        await api.sendMessage({
          chat_id: chatId,
          text: getMessage('MAIN_MENU_CAPTION', lang),
          parse_mode: 'HTML',
          reply_markup: getMainKeyboard(lang, isAdmin),
        });
        return;
      }

      const newQuiz = await createQuiz(fromUser.id, result.title, result.questions);
      await clearUserState(fromUser.id);

      await api.sendMessage({
        chat_id: chatId,
        text: appendQuizWarnings(
          getMessage('PARSER_SUCCESS', lang, {
            title: newQuiz.title,
            total: result.questions.length,
            time: newQuiz.timeLimit,
          }),
          result,
          lang
        ),
        parse_mode: 'HTML',
        reply_markup: getQuizCardKeyboard(newQuiz, lang, true, false, null, isAdmin),
      });

      await api.sendMessage({
        chat_id: chatId,
        text: getMessage('MAIN_MENU_CAPTION', lang),
        parse_mode: 'HTML',
        reply_markup: getMainKeyboard(lang, isAdmin),
      });
      return;
    }

    if (result.noCorrectAnswers && result.answerlessQuestions?.length > 0) {
      const replyMarkup = getMainKeyboard(lang, isAdmin);
      const sentCombined = await sendAnswerlessCleanTxt(chatId, 'Test', result, lang, replyMarkup, {
        isAdmin,
        ownerId: fromUser.id,
      }).catch((e) => {
        console.warn('Failed to send clean txt:', e?.message || e);
        return false;
      });
      if (!sentCombined) {
        await api.sendMessage({
          chat_id: chatId,
          text: `${getMessage('PARSER_ERROR_HEADER', lang)}${result.error}`,
          parse_mode: 'HTML',
          reply_markup: replyMarkup,
        });
      }
      return;
    }

    if (isAdmin && result.noOptions && result.questionOnlyQuestions?.length > 0) {
      const replyMarkup = getMainKeyboard(lang, isAdmin);
      const sentDraft = await sendQuestionOnlyAiDraft(chatId, 'Test', result, lang, {
        isAdmin,
        ownerId: fromUser.id,
      }).catch((e) => {
        console.warn('Failed to create AI generate draft:', e?.message || e);
        return false;
      });
      if (!sentDraft) {
        await api.sendMessage({
          chat_id: chatId,
          text: `${getMessage('PARSER_ERROR_HEADER', lang)}${result.error}`,
          parse_mode: 'HTML',
          reply_markup: replyMarkup,
        });
      }
      return;
    }
  }

  // Fallback default message
  await api.sendMessage({
    chat_id: chatId,
    text: getMessage('START_WELCOME', lang, { name: fromUser.first_name }),
    parse_mode: 'HTML',
    reply_markup: getMainKeyboard(lang, isAdmin),
  });
}
