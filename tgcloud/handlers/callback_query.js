// tgcloud/handlers/callback_query.js
// Handles all incoming Telegram callback queries

import { api, db, InputFile } from 'sdk';
import { eq, and, like } from 'sdk/db';
import { quizSessions, quizzes as quizzesTable, categories as categoriesTable } from '../schema.js';
import { CONFIG } from '../lib/constants/config.js';
import { ACTIONS, STATES } from '../lib/constants/actions.js';
import { getMessage } from '../lib/constants/messages.js';
import turso from '../lib/turso_client.js';
import { generateQuizHtml } from '../lib/templates/quiz_html_template.js';
import { bytesToBase64 } from '../lib/utils/unzip.js';
import { hasMathFormula } from '../lib/parsers/math_engine.js';

import {
  getUser,
  setUserLanguage,
  getUserState,
  setUserState,
  clearUserState,
} from '../lib/services/user_service.js';

import {
  checkUserSubscribed,
  getRequiredChannels,
  deleteRequiredChannel,
} from '../lib/services/channel_service.js';

import {
  getQuizById,
  getUserQuizzes,
  getUserQuizzesCount,
  deleteQuiz,
  updateQuizSettings,
  cloneQuiz,
  splitQuizIntoParts,
} from '../lib/services/quiz_service.js';

import {
  getKiutCategoryView,
  findCategoryIdByPath,
  getKiutRootKeyboard,
} from '../lib/services/kiut_catalog_service.js';

import {
  startQuizSession,
  getSessionById,
  getUserMistakesCount,
  getUserMistakesGrouped,
  clearUserMistakes,
  announceGroupLobby,
  handleLobbyJoin,
  handleLobbyStart,
  handleLobbyCancel,
  advanceGroupRound,
  isChatAdmin,
  resumeQuizSession,
} from '../lib/services/session_service.js';

import { listGroups, listUserGroups, getGroupsCount } from '../lib/services/group_service.js';
import { isUserAdmin, getBotStatistics, listUsers, getUsersCount, broadcastMessage, getMediaChannel, removeMediaChannel } from '../lib/services/admin_service.js';
import { checkQuizAccess, getSubscriptionStatus, formatSubscriptionTimeVars } from '../lib/services/subscription_service.js';
import { createTezCheckBill, verifyTezCheckBill } from '../lib/services/tezcheck_service.js';
import { getSubscriptionKeyboard, getBillPaymentKeyboard } from '../lib/keyboards/subscription_keyboard.js';
import { tasks } from 'sdk';

async function getBcastSetting(key) {
  try {
    const row = await turso.get('SELECT value FROM bot_settings WHERE key = ?', [key]);
    return row?.value ? JSON.parse(row.value) : null;
  } catch {
    return null;
  }
}

async function setBcastSetting(key, val) {
  try {
    await turso.run(
      'INSERT INTO bot_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
      [key, JSON.stringify(val)]
    );
  } catch {}
}

async function delBcastSetting(key) {
  try {
    await turso.run('DELETE FROM bot_settings WHERE key = ?', [key]);
  } catch {}
}

import { getMainKeyboard, getCancelKeyboard } from '../lib/keyboards/main_keyboard.js';
import { getSubscribeKeyboard } from '../lib/keyboards/subscribe_keyboard.js';
import { getInlineModeKeyboard, getModeKeyboard } from '../lib/keyboards/mode_keyboard.js';
import {
  getQuizCardKeyboard,
  getMyQuizzesPageKeyboard,
  getTimeLimitKeyboard,
  getConfirmDeleteKeyboard,
  getMistakesPageKeyboard,
  buildChunkPickerKeyboard,
} from '../lib/keyboards/quiz_keyboard.js';
import {
  getAdminDashboardKeyboard,
  getAdminChannelsKeyboard,
  getAdminMediaChannelKeyboard,
  getAdminPaginationKeyboard,
  getAdminBroadcastTargetKeyboard,
  getAdminBroadcastButtonStepKeyboard,
  getAdminConfirmBroadcastKeyboard,
} from '../lib/keyboards/admin_keyboard.js';

async function resolveBroadcastTargetInfo(target, lang) {
  const validTarget = ['users', 'groups', 'both', 'today'].includes(target) ? target : 'users';
  const stats = await getBotStatistics();
  const count =
    validTarget === 'groups'
      ? stats.activeGroups
      : validTarget === 'both'
      ? stats.totalUsers + stats.activeGroups
      : validTarget === 'today'
      ? stats.todayUsers
      : stats.totalUsers;
  const label =
    validTarget === 'groups'
      ? getMessage('BTN_BCAST_TARGET_GROUPS', lang)
      : validTarget === 'both'
      ? getMessage('BTN_BCAST_TARGET_ALL', lang)
      : validTarget === 'today'
      ? getMessage('BTN_BCAST_TARGET_TODAY', lang)
      : getMessage('BTN_BCAST_TARGET_USERS', lang);
  return { validTarget, count, label };
}

function escapeHtml(str = '') {
  const text = typeof str?.toWellFormed === 'function' ? str.toWellFormed() : String(str || '');
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function truncateText(str = '', maxLen = 25) {
  const clean = String(str || '').replace(/\s+/g, ' ').trim();
  const chars = Array.from(clean);
  if (chars.length > maxLen) {
    return chars.slice(0, maxLen - 3).join('') + '...';
  }
  return clean;
}

function formatDateTimeUz(val) {
  if (!val) return '';
  const d = val instanceof Date ? val : new Date(typeof val === 'number' && val < 1e11 ? val * 1000 : val);
  if (isNaN(d.getTime())) return '';
  // Tashkent time is UTC+5 (5 * 3600 * 1000 ms)
  const uzDate = new Date(d.getTime() + 5 * 3600 * 1000);
  const day = String(uzDate.getUTCDate()).padStart(2, '0');
  const month = String(uzDate.getUTCMonth() + 1).padStart(2, '0');
  const year = uzDate.getUTCFullYear();
  const hours = String(uzDate.getUTCHours()).padStart(2, '0');
  const minutes = String(uzDate.getUTCMinutes()).padStart(2, '0');
  return `${day}.${month}.${year} ${hours}:${minutes}`;
}

export default async function (callbackQuery, ctx) {
  if (!callbackQuery || !callbackQuery.from) return;

  const data = callbackQuery.data || '';
  const fromUser = callbackQuery.from;
  const userId = fromUser.id;
  const message = callbackQuery.message;
  const chatId = message?.chat?.id || userId;
  const messageId = message?.message_id;

  const user = await getUser(userId);
  const lang = user?.lang || CONFIG.I18N.DEFAULT_LANG;
  const isAdmin = isUserAdmin(userId);

  // Helper to answer callback query safely
  const answer = async (text = '', showAlert = false) => {
    try {
      await api.answerCallbackQuery({
        callback_query_id: callbackQuery.id,
        text,
        show_alert: showAlert,
      });
    } catch {
      // Ignore network/timing glitches
    }
  };

  // Helper to edit messages safely without throwing on unmodified or entity error
  const safeEditMessageText = async (params) => {
    const rawText = typeof params?.text?.toWellFormed === 'function' ? params.text.toWellFormed() : (params?.text || '');
    const cleanParams = { ...params, text: rawText };
    try {
      return await api.editMessageText(cleanParams);
    } catch (err) {
      const errStr = String(err?.message || err);
      if (errStr.includes('message is not modified')) {
        return; // Ignore duplicated or same content edits
      }
      if (cleanParams.parse_mode && (errStr.includes('parse') || errStr.includes('entity') || errStr.includes('UTF-8'))) {
        try {
          return await api.editMessageText({
            ...cleanParams,
            text: (cleanParams.text || '').replace(/<[^>]*>/g, ''),
            parse_mode: undefined,
          });
        } catch {}
      }
      console.error('safeEditMessageText error:', err);
    }
  };

  if (data === 'noop') {
    await answer();
    return;
  }

  // 1. Forced Subscription Check
  if (data === ACTIONS.CHECK_SUB) {
    const subCheck = await checkUserSubscribed(api, userId);
    if (subCheck.isSubscribed) {
      await answer(getMessage('FORCE_SUB_SUCCESS', lang), false);
      if (messageId) {
        try {
          await api.deleteMessage({ chat_id: chatId, message_id: messageId });
        } catch {}
      }
      const userName = [fromUser.first_name, fromUser.last_name].filter(Boolean).join(' ');
      await api.sendMessage({
        chat_id: chatId,
        text: getMessage('START_WELCOME', lang, { name: userName }),
        parse_mode: 'HTML',
        reply_markup: getMainKeyboard(lang, isAdmin),
      });
    } else {
      await answer(getMessage('FORCE_SUB_FAILED', lang), true);
    }
    return;
  }

  // 2. Language Selection
  if (data.startsWith(ACTIONS.SET_LANG_PREFIX)) {
    const newLang = data.replace(ACTIONS.SET_LANG_PREFIX, '');
    await setUserLanguage(userId, newLang);
    await answer(getMessage('LANG_CHANGED_SUCCESS', newLang));

    if (messageId) {
      try {
        await api.deleteMessage({ chat_id: chatId, message_id: messageId });
      } catch {}
    }

    const userName = [fromUser.first_name, fromUser.last_name].filter(Boolean).join(' ');
    await api.sendMessage({
      chat_id: chatId,
      text: getMessage('START_WELCOME', newLang, { name: userName }),
      parse_mode: 'HTML',
      reply_markup: getMainKeyboard(newLang, isAdmin),
    });
    return;
  }

  // Enforce forced subscription on private-chat inline callbacks too
  if (!isAdmin && callbackQuery.message?.chat?.type === 'private') {
    const subCheck = await checkUserSubscribed(api, userId);
    if (!subCheck.isSubscribed) {
      await answer(getMessage('FORCE_SUB_FAILED', lang), true);
      await api.sendMessage({
        chat_id: chatId,
        text: getMessage('FORCE_SUB_PROMPT', lang),
        parse_mode: 'HTML',
        reply_markup: getSubscribeKeyboard(subCheck.missingChannels, lang),
      });
      return;
    }
  }

  // 3. Navigation: Back to Main Menu
  if (data === ACTIONS.BACK_TO_MENU) {
    await clearUserState(userId);
    await answer();
    if (messageId) {
      try {
        await api.deleteMessage({ chat_id: chatId, message_id: messageId });
      } catch {}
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

  // KIUT Catalog navigation (64-byte safe using compact category IDs & in-memory tree)
  if (data.startsWith('kiut_c:') || data.startsWith('kiut_cat:')) {
    answer().catch(() => {});
    clearUserState(userId).catch(() => {});

    let catId = 0;
    if (data.startsWith('kiut_c:')) {
      catId = parseInt(data.replace('kiut_c:', ''), 10) || 0;
    } else {
      const legacyPath = data.replace('kiut_cat:', '').trim();
      catId = findCategoryIdByPath(legacyPath) || 0;
    }

    const view = await getKiutCategoryView(catId);
    if (!view) {
      await answer(getMessage('ERR_SECTION_NOT_FOUND', lang), true);
      return;
    }

    // Root level menu
    if (view.isRoot || catId === 0) {
      const inline_keyboard = await getKiutRootKeyboard();

      await safeEditMessageText({
        chat_id: chatId,
        message_id: messageId,
        text: getMessage('KIUT_MENU_HEADER', lang),
        parse_mode: 'HTML',
        reply_markup: { inline_keyboard },
      });
      return;
    }

    const inline_keyboard = [];

    // Subcategory buttons
    for (const [subName, subId] of view.subList) {
      inline_keyboard.push([
        {
          text: `📁 ${truncateText(subName, 32)}`,
          callback_data: `kiut_c:${subId}`,
        },
      ]);
    }

    // Direct quiz buttons (clicking a subject opens the Test Card first)
    for (const q of view.directQuizzes) {
      inline_keyboard.push([
        {
          text: `▶️ ${truncateText(q.title, 32)}`,
          callback_data: `${ACTIONS.VIEW_QUIZ_PREFIX}${q.id}:${catId}`,
        },
      ]);
    }

    // Parent navigation / Back button
    inline_keyboard.push([
      {
        text: '⬅️ Orqaga',
        callback_data: `kiut_c:${view.parentId}`,
      },
      {
        text: '📱 Mini App',
        web_app: { url: CONFIG.BOT.WEBAPP_URL || 'https://app8869835041.tgcloud.ai/' },
      },
    ]);

    await safeEditMessageText({
      chat_id: chatId,
      message_id: messageId,
      text: `🏛 <b>KIUT Testlari</b>\n📍 <code>${escapeHtml(view.catPath)}</code>\n\nKerakli bo'lim yoki fanni tanlang:`,
      parse_mode: 'HTML',
      reply_markup: { inline_keyboard },
    });
    return;
  }

  // 3b. Empty Quiz Alert
  if (data.startsWith('quiz_empty:')) {
    await answer(getMessage('ERR_QUIZ_EMPTY', lang), true);
    return;
  }

  if (data === ACTIONS.SUB_OPEN) {
    await answer();
    const text = getMessage('SUB_PAYWALL_TITLE', lang);
    const kb = getSubscriptionKeyboard(lang);
    if (messageId) {
      try {
        await api.editMessageText({ chat_id: chatId, message_id: messageId, text, parse_mode: 'HTML', reply_markup: kb });
        return;
      } catch {}
    }
    await api.sendMessage({ chat_id: chatId, text, parse_mode: 'HTML', reply_markup: kb });
    return;
  }

  if (data.startsWith(ACTIONS.SUB_BUY_PREFIX)) {
    const days = parseInt(data.replace(ACTIONS.SUB_BUY_PREFIX, ''), 10);
    await answer();
    const bill = await createTezCheckBill({ userId, tierDays: days });
    if (!bill.success) {
      await api.sendMessage({ chat_id: chatId, text: `⚠️ ${bill.error || 'TezCheck error'}`, parse_mode: 'HTML' });
      return;
    }
    const text = getMessage('SUB_BILL_CREATED', lang, {
      days: bill.tierDays,
      ai: bill.aiQuota,
      amount: Number(bill.amountUzs).toLocaleString('uz-UZ'),
    });
    const kb = getBillPaymentKeyboard(bill.paymentUrl, bill.billId, lang);
    let targetMsgId = null;
    if (messageId) {
      try {
        await api.editMessageText({ chat_id: chatId, message_id: messageId, text, parse_mode: 'HTML', reply_markup: kb });
        targetMsgId = messageId;
      } catch {}
    }
    if (!targetMsgId) {
      const sent = await api.sendMessage({ chat_id: chatId, text, parse_mode: 'HTML', reply_markup: kb });
      targetMsgId = sent?.message_id || null;
    }
    if (targetMsgId && bill.billId) {
      try {
        await tasks.enqueue(
          'expireBillMessageTask',
          { chatId, messageId: targetMsgId, billId: bill.billId },
          { delay: 900 }
        );
      } catch {}
    }
    return;
  }

  if (data.startsWith(ACTIONS.SUB_CHECK_PREFIX)) {
    const billId = data.replace(ACTIONS.SUB_CHECK_PREFIX, '');
    const res = await verifyTezCheckBill(billId);
    if (res.success && res.status === 'paid') {
      await answer('✅', false);
      const st = await getSubscriptionStatus(userId);
      const tv = formatSubscriptionTimeVars(st, lang);
      const text = getMessage('SUB_ACTIVATED', lang, { ...tv, ai: st.aiQuotaRemaining });
      if (messageId) {
        try {
          await api.editMessageText({ chat_id: chatId, message_id: messageId, text, parse_mode: 'HTML' });
          return;
        } catch {}
      }
      await api.sendMessage({ chat_id: chatId, text, parse_mode: 'HTML' });
      return;
    }
    await answer(getMessage('SUB_BILL_PENDING', lang), true);
    return;
  }

  if (data === ACTIONS.SUB_PROMO) {
    await answer();
    await setUserState(userId, STATES.WAITING_PROMO_CODE);
    await api.sendMessage({ chat_id: chatId, text: getMessage('SUB_PROMO_PROMPT', lang), parse_mode: 'HTML' });
    return;
  }

  // 4. Start Quiz -> Show 3 Solo Modes
  if (data.startsWith(ACTIONS.START_QUIZ_PREFIX)) {
    const access = await checkQuizAccess(userId, { consume: false });
    if (!access.allowed) {
      await answer();
      await api.sendMessage({
        chat_id: chatId,
        text: getMessage('SUB_PAYWALL_TITLE', lang),
        parse_mode: 'HTML',
        reply_markup: getSubscriptionKeyboard(lang),
      });
      return;
    }
    const raw = data.replace(ACTIONS.START_QUIZ_PREFIX, '');
    const parts = raw.split(':');
    const quizId = parseInt(parts[0], 10);

    const quiz = await getQuizById(quizId);
    if (!quiz) {
      await answer(getMessage('ERR_NOT_FOUND', lang), true);
      return;
    }
    if (!quiz.questions || quiz.questions.length === 0) {
      await answer(getMessage('ERR_QUIZ_EMPTY', lang), true);
      return;
    }

    await answer();
    await setUserState(userId, STATES.SELECTING_MODE, { quizId });

    if (messageId) {
      try {
        await api.editMessageText({
          chat_id: chatId,
          message_id: messageId,
          text: getMessage('PROMPT_SELECT_MODE', lang),
          parse_mode: 'HTML',
          reply_markup: getInlineModeKeyboard(quizId, lang),
        });
        return;
      } catch {}
    }

    await api.sendMessage({
      chat_id: chatId,
      text: getMessage('PROMPT_SELECT_MODE', lang),
      parse_mode: 'HTML',
      reply_markup: getInlineModeKeyboard(quizId, lang),
    });
    return;
  }

  // 4b. Start Group Quiz -> Show group picker / add to group
  if (data.startsWith(ACTIONS.START_GROUP_QUIZ_PREFIX)) {
    const access = await checkQuizAccess(userId, { consume: false });
    if (!access.allowed) {
      await answer();
      await api.sendMessage({
        chat_id: chatId,
        text: getMessage('SUB_PAYWALL_TITLE', lang),
        parse_mode: 'HTML',
        reply_markup: getSubscriptionKeyboard(lang),
      });
      return;
    }
    const quizId = parseInt(data.replace(ACTIONS.START_GROUP_QUIZ_PREFIX, ''), 10);
    const quiz = await getQuizById(quizId);
    if (!quiz) {
      await answer(getMessage('ERR_NOT_FOUND', lang), true);
      return;
    }
    if (!quiz.questions || quiz.questions.length === 0) {
      await answer(getMessage('ERR_QUIZ_EMPTY', lang), true);
      return;
    }

    await answer();

    const botUsername = CONFIG.BOT.USERNAME || 'Queasy_uz_Bot';
    const candidateGroups = await listUserGroups(userId, 50);
    const inline_keyboard = [];
    let hasAdminGroups = false;

    const allowedGroups = [];
    const needAdminCheck = [];

    for (const g of candidateGroups) {
      if (g.addedBy && Number(g.addedBy) === Number(userId)) {
        allowedGroups.push(g);
      } else {
        needAdminCheck.push(g);
      }
    }

    // Check admin status in parallel batches of 10 instead of sequential loop
    const BATCH = 10;
    for (let i = 0; i < needAdminCheck.length; i += BATCH) {
      const slice = needAdminCheck.slice(i, i + BATCH);
      const checks = await Promise.all(
        slice.map(async (g) => {
          try {
            const ok = await isChatAdmin(api, g.groupId, userId, null, false);
            return ok ? g : null;
          } catch {
            return null;
          }
        })
      );
      for (const match of checks) {
        if (match) allowedGroups.push(match);
      }
    }

    for (const g of allowedGroups) {
      hasAdminGroups = true;
      inline_keyboard.push([
        {
          text: `👥 ${g.title}`,
          callback_data: `${ACTIONS.CONFIRM_GROUP_QUIZ_PREFIX}${quiz.id}:${g.groupId}`,
        },
      ]);
    }

    const adminPerms = 'post_messages+delete_messages+restrict_members+pin_messages+manage_topics';

    // Always offer Add to Group link with startgroup and pre-checked admin permissions
    inline_keyboard.push([
      {
        text: `➕ ${getMessage('BTN_ADD_TO_GROUP', lang)}`,
        url: `https://t.me/${botUsername}?startgroup=quiz_${quiz.id}&admin=${adminPerms}`,
      },
    ]);

    // Back button to return to quiz card
    inline_keyboard.push([
      {
        text: getMessage('BTN_BACK', lang),
        callback_data: `${ACTIONS.VIEW_QUIZ_PREFIX}${quiz.id}`,
      },
    ]);

    const promptText = hasAdminGroups
      ? getMessage('SELECT_GROUP_PROMPT', lang)
      : getMessage('GROUP_NONE_ADMIN_FOUND', lang);

    if (messageId) {
      try {
        await api.editMessageText({
          chat_id: chatId,
          message_id: messageId,
          text: promptText,
          parse_mode: 'HTML',
          reply_markup: { inline_keyboard },
        });
        return;
      } catch {}
    }

    await api.sendMessage({
      chat_id: chatId,
      text: promptText,
      parse_mode: 'HTML',
      reply_markup: { inline_keyboard },
    });
    return;
  }

  // 4c. Confirm Group Quiz launch in selected group
  if (data.startsWith(ACTIONS.CONFIRM_GROUP_QUIZ_PREFIX)) {
    const raw = data.replace(ACTIONS.CONFIRM_GROUP_QUIZ_PREFIX, '');
    const [quizIdStr, targetGroupIdStr, launchMode] = raw.split(':');
    const quizId = parseInt(quizIdStr, 10);
    const targetGroupId = parseInt(targetGroupIdStr, 10);

    const quiz = await getQuizById(quizId);
    if (!quiz || !quiz.questions || quiz.questions.length === 0) {
      await answer(getMessage('ERR_QUIZ_EMPTY', lang), true);
      return;
    }

    if (quiz.questions.length > 30 && launchMode !== 'full') {
      await answer();
      const promptText = getMessage('GROUP_LAUNCH_MODE_PROMPT', lang, {
        title: quiz.title,
        total: quiz.questions.length,
      });
      const reply_markup = {
        inline_keyboard: [
          [
            {
              text: getMessage('BTN_GROUP_LAUNCH_FULL', lang, { total: quiz.questions.length }),
              callback_data: `${ACTIONS.CONFIRM_GROUP_QUIZ_PREFIX}${quizId}:${targetGroupId}:full`,
            },
          ],
          [
            {
              text: getMessage('BTN_GROUP_LAUNCH_SPLIT', lang),
              callback_data: `${ACTIONS.GROUP_CHUNK_STEP_PREFIX}${quizId}:${targetGroupId}:50`,
            },
          ],
          [
            {
              text: getMessage('BTN_BACK', lang),
              callback_data: `${ACTIONS.START_GROUP_QUIZ_PREFIX}${quizId}`,
            },
          ],
        ],
      };
      if (messageId) {
        try {
          await api.editMessageText({
            chat_id: chatId,
            message_id: messageId,
            text: promptText,
            parse_mode: 'HTML',
            reply_markup,
          });
          return;
        } catch {}
      }
      await api.sendMessage({ chat_id: chatId, text: promptText, parse_mode: 'HTML', reply_markup });
      return;
    }

    const access = await checkQuizAccess(userId, { consume: true });
    if (!access.allowed) {
      await answer();
      await api.sendMessage({
        chat_id: chatId,
        text: getMessage('SUB_PAYWALL_TITLE', lang),
        parse_mode: 'HTML',
        reply_markup: getSubscriptionKeyboard(lang),
      });
      return;
    }

    const res = await announceGroupLobby(api, {
      chatId: targetGroupId,
      userId,
      quizId,
    });

    if (res.success) {
      await answer(getMessage('GROUP_LOBBY_PREPARED', lang), false);
      const announcedText = getMessage('GROUP_LOBBY_ANNOUNCED', lang);
      if (messageId) {
        try {
          await api.editMessageText({
            chat_id: chatId,
            message_id: messageId,
            text: announcedText,
            parse_mode: 'HTML',
          });
          return;
        } catch {}
      }
      await api.sendMessage({
        chat_id: chatId,
        text: announcedText,
        parse_mode: 'HTML',
      });
    } else {
      await answer(`⚠️ ${res.error || getMessage('ERR_UNKNOWN', lang)}`, true);
    }
    return;
  }

  // 4c2. Group chunk step selector
  if (data.startsWith(ACTIONS.GROUP_CHUNK_STEP_PREFIX)) {
    const raw = data.replace(ACTIONS.GROUP_CHUNK_STEP_PREFIX, '');
    const [quizIdStr, targetGroupIdStr, stepStr] = raw.split(':');
    const quizId = parseInt(quizIdStr, 10);
    const targetGroupId = parseInt(targetGroupIdStr, 10);
    const step = parseInt(stepStr, 10) || 50;

    const quiz = await getQuizById(quizId);
    if (!quiz || !quiz.questions?.length) {
      await answer(getMessage('ERR_QUIZ_EMPTY', lang), true);
      return;
    }
    await answer();
    const reply_markup = buildChunkPickerKeyboard({
      total: quiz.questions.length,
      step,
      stepPrefix: `${ACTIONS.GROUP_CHUNK_STEP_PREFIX}${quizId}:${targetGroupId}:`,
      pickPrefix: `${ACTIONS.GROUP_CHUNK_PICK_PREFIX}${quizId}:${targetGroupId}:`,
      backCallbackData: `${ACTIONS.CONFIRM_GROUP_QUIZ_PREFIX}${quizId}:${targetGroupId}`,
      lang,
    });
    const text = getMessage('RANGE_PICK_PROMPT', lang, { total: quiz.questions.length });
    if (messageId) {
      try {
        await api.editMessageText({ chat_id: chatId, message_id: messageId, text, parse_mode: 'HTML', reply_markup });
        return;
      } catch {}
    }
    await api.sendMessage({ chat_id: chatId, text, parse_mode: 'HTML', reply_markup });
    return;
  }

  // 4c3. Group chunk selected -> announce lobby with range
  if (data.startsWith(ACTIONS.GROUP_CHUNK_PICK_PREFIX)) {
    const raw = data.replace(ACTIONS.GROUP_CHUNK_PICK_PREFIX, '');
    const [quizIdStr, targetGroupIdStr, startStr, endStr] = raw.split(':');
    const quizId = parseInt(quizIdStr, 10);
    const targetGroupId = parseInt(targetGroupIdStr, 10);
    const start = parseInt(startStr, 10);
    const end = parseInt(endStr, 10);

    const access = await checkQuizAccess(userId, { consume: true });
    if (!access.allowed) {
      await answer();
      await api.sendMessage({
        chat_id: chatId,
        text: getMessage('SUB_PAYWALL_TITLE', lang),
        parse_mode: 'HTML',
        reply_markup: getSubscriptionKeyboard(lang),
      });
      return;
    }

    const res = await announceGroupLobby(api, {
      chatId: targetGroupId,
      userId,
      quizId,
      range: [start, end],
    });

    if (res.success) {
      await answer(getMessage('GROUP_LOBBY_PREPARED', lang), false);
      const announcedText = getMessage('GROUP_LOBBY_ANNOUNCED', lang);
      if (messageId) {
        try {
          await api.editMessageText({
            chat_id: chatId,
            message_id: messageId,
            text: announcedText,
            parse_mode: 'HTML',
          });
          return;
        } catch {}
      }
      await api.sendMessage({ chat_id: chatId, text: announcedText, parse_mode: 'HTML' });
    } else {
      await answer(`⚠️ ${res.error || getMessage('ERR_UNKNOWN', lang)}`, true);
    }
    return;
  }

  // 4d. Lobby: Participant clicks "I am ready"
  if (data.startsWith(ACTIONS.LOBBY_JOIN_PREFIX)) {
    const lobbyId = parseInt(data.replace(ACTIONS.LOBBY_JOIN_PREFIX, ''), 10);
    const res = await handleLobbyJoin(api, lobbyId, fromUser);

    if (res.alreadyReady) {
      await answer(getMessage('LOBBY_ALREADY_READY', lang), true);
    } else if (res.success) {
      await answer(getMessage('LOBBY_JOINED', lang), false);
    } else {
      await answer(getMessage('ERR_NOT_FOUND', lang), true);
    }
    return;
  }

  // 4e. Lobby: Admin or Creator clicks "Start"
  if (data.startsWith(ACTIONS.LOBBY_START_PREFIX)) {
    const lobbyId = parseInt(data.replace(ACTIONS.LOBBY_START_PREFIX, ''), 10);
    const res = await handleLobbyStart(api, lobbyId, userId);

    if (!res.success) {
      if (res.error === 'NOT_ADMIN') {
        await answer(getMessage('LOBBY_ONLY_ADMIN_START', lang), true);
      } else if (res.error === 'NO_PLAYERS') {
        await answer(getMessage('LOBBY_NO_PLAYERS', lang), true);
      } else if (res.error === 'LOBBY_NOT_ACTIVE') {
        await answer(getMessage('ERR_NOT_FOUND', lang), true);
      } else {
        await answer(`⚠️ ${res.error || getMessage('ERR_UNKNOWN', lang)}`, true);
      }
    } else {
      await answer();
    }
    return;
  }

  // 4f. Lobby: Admin or Creator clicks "Cancel"
  if (data.startsWith(ACTIONS.LOBBY_CANCEL_PREFIX)) {
    const lobbyId = parseInt(data.replace(ACTIONS.LOBBY_CANCEL_PREFIX, ''), 10);
    const res = await handleLobbyCancel(api, lobbyId, userId);

    if (!res.success && res.error === 'NOT_ADMIN') {
      await answer(getMessage('LOBBY_ONLY_ADMIN_CANCEL', lang), true);
    } else {
      await answer();
    }
    return;
  }

  // 4g. Group Quiz: Force Next Question Button
  if (data.startsWith(ACTIONS.NEXT_QUESTION_PREFIX)) {
    const raw = data.replace(ACTIONS.NEXT_QUESTION_PREFIX, '');
    const [sIdStr, qIndexStr] = raw.split(':');
    const sessionId = parseInt(sIdStr, 10);
    const fromIndex = qIndexStr !== undefined && qIndexStr !== '' ? parseInt(qIndexStr, 10) : null;

    const session = await getSessionById(sessionId);
    if (!session || !session.isActive) {
      await answer(getMessage('ERR_NOT_FOUND', lang), true);
      return;
    }

    if (session.isGroup) {
      const isAdmin = await isChatAdmin(api, session.chatId, userId);
      const isCreator = session.userId === userId;
      if (!isAdmin && !isCreator) {
        await answer(getMessage('ONLY_ADMINS_COMMAND', lang), true);
        return;
      }
    }

    await answer();

    await advanceGroupRound(api, session.id, 30, fromIndex);
    return;
  }

  // 5. Solo Mode: Full Test
  if (data.startsWith('mode_full:')) {
    const quizId = parseInt(data.replace('mode_full:', ''), 10);
    const quiz = await getQuizById(quizId);
    if (!quiz || !quiz.questions || quiz.questions.length === 0) {
      await answer(getMessage('ERR_QUIZ_EMPTY', lang), true);
      return;
    }
    const access = await checkQuizAccess(userId, { consume: true });
    if (!access.allowed) {
      await answer();
      await api.sendMessage({
        chat_id: chatId,
        text: getMessage('SUB_PAYWALL_TITLE', lang),
        parse_mode: 'HTML',
        reply_markup: getSubscriptionKeyboard(lang),
      });
      return;
    }
    await answer(getMessage('QUIZ_STARTING', lang));

    if (messageId) {
      try {
        await api.deleteMessage({ chat_id: chatId, message_id: messageId });
      } catch {}
    }

    try {
      const sessionRes = await startQuizSession(api, {
        chatId,
        userId,
        quizId,
        isGroup: false,
        mode: ACTIONS.MODE_FULL,
        preloadedQuiz: quiz,
      });
      if (sessionRes && sessionRes.success === false) {
        await api.sendMessage({
          chat_id: chatId,
          text: sessionRes.error || getMessage('ERR_QUIZ_EMPTY', lang),
          parse_mode: 'HTML',
        });
      }
    } catch (err) {
      console.error('[mode_full] startQuizSession error:', err);
      await api.sendMessage({
        chat_id: chatId,
        text: `⚠️ ${err?.message || getMessage('ERR_UNKNOWN', lang)}`,
        reply_markup: getMainKeyboard(lang, isUserAdmin(userId)),
      });
    }
    return;
  }

  // 6. Solo Mode: Range Test (instant chunk picker + manual option)
  if (data.startsWith('mode_range:')) {
    const quizId = parseInt(data.replace('mode_range:', ''), 10);
    const quiz = await getQuizById(quizId);
    if (!quiz) {
      await answer(getMessage('ERR_NOT_FOUND', lang), true);
      return;
    }
    if (!quiz.questions || quiz.questions.length === 0) {
      await answer(getMessage('ERR_QUIZ_EMPTY', lang), true);
      return;
    }

    const total = quiz.questions.length;
    const defaultStep = total > 50 ? 50 : 30;
    await answer();

    const reply_markup = buildChunkPickerKeyboard({
      total,
      step: defaultStep,
      stepPrefix: `${ACTIONS.RANGE_STEP_PREFIX}${quizId}:`,
      pickPrefix: `${ACTIONS.RANGE_PICK_PREFIX}${quizId}:`,
      backCallbackData: `${ACTIONS.START_QUIZ_PREFIX}${quizId}`,
      lang,
    });
    const text = getMessage('RANGE_PICK_PROMPT', lang, { total });
    if (messageId) {
      try {
        await api.editMessageText({ chat_id: chatId, message_id: messageId, text, parse_mode: 'HTML', reply_markup });
        return;
      } catch {}
    }
    await api.sendMessage({ chat_id: chatId, text, parse_mode: 'HTML', reply_markup });
    return;
  }

  // 6a. Solo Range step switch
  if (data.startsWith(ACTIONS.RANGE_STEP_PREFIX)) {
    const [quizIdStr, stepStr] = data.replace(ACTIONS.RANGE_STEP_PREFIX, '').split(':');
    const quizId = parseInt(quizIdStr, 10);
    const step = parseInt(stepStr, 10) || 50;
    const quiz = await getQuizById(quizId);
    if (!quiz || !quiz.questions?.length) {
      await answer(getMessage('ERR_NOT_FOUND', lang), true);
      return;
    }
    await answer();
    const reply_markup = buildChunkPickerKeyboard({
      total: quiz.questions.length,
      step,
      stepPrefix: `${ACTIONS.RANGE_STEP_PREFIX}${quizId}:`,
      pickPrefix: `${ACTIONS.RANGE_PICK_PREFIX}${quizId}:`,
      backCallbackData: `${ACTIONS.START_QUIZ_PREFIX}${quizId}`,
      lang,
    });
    if (messageId) {
      try {
        await api.editMessageText({
          chat_id: chatId,
          message_id: messageId,
          text: getMessage('RANGE_PICK_PROMPT', lang, { total: quiz.questions.length }),
          parse_mode: 'HTML',
          reply_markup,
        });
      } catch {}
    }
    return;
  }

  // 6b. Solo Range chunk picked -> start immediately
  if (data.startsWith(ACTIONS.RANGE_PICK_PREFIX)) {
    const [quizIdStr, startStr, endStr] = data.replace(ACTIONS.RANGE_PICK_PREFIX, '').split(':');
    const quizId = parseInt(quizIdStr, 10);
    const start = parseInt(startStr, 10);
    const end = parseInt(endStr, 10);
    const access = await checkQuizAccess(userId, { consume: true });
    if (!access.allowed) {
      await answer();
      await api.sendMessage({
        chat_id: chatId,
        text: getMessage('SUB_PAYWALL_TITLE', lang),
        parse_mode: 'HTML',
        reply_markup: getSubscriptionKeyboard(lang),
      });
      return;
    }
    await answer(getMessage('QUIZ_STARTING', lang));
    if (messageId) {
      try { await api.deleteMessage({ chat_id: chatId, message_id: messageId }); } catch {}
    }
    try {
      const sessionRes = await startQuizSession(api, {
        chatId,
        userId,
        quizId,
        isGroup: false,
        mode: ACTIONS.MODE_RANGE,
        range: [start, end],
      });
      if (sessionRes && sessionRes.success === false) {
        await api.sendMessage({
          chat_id: chatId,
          text: sessionRes.error || getMessage('ERR_QUIZ_EMPTY', lang),
          reply_markup: getMainKeyboard(lang, isUserAdmin(userId)),
        });
      }
    } catch (err) {
      console.error('[range_pick] startQuizSession error:', err);
      await api.sendMessage({
        chat_id: chatId,
        text: `⚠️ ${err?.message || getMessage('ERR_UNKNOWN', lang)}`,
        reply_markup: getMainKeyboard(lang, isUserAdmin(userId)),
      });
    }
    return;
  }

  // 6c. Solo Range manual text input
  if (data.startsWith(ACTIONS.RANGE_MANUAL_PREFIX)) {
    const quizId = parseInt(data.replace(ACTIONS.RANGE_MANUAL_PREFIX, ''), 10);
    const quiz = await getQuizById(quizId);
    if (!quiz || !quiz.questions?.length) {
      await answer(getMessage('ERR_NOT_FOUND', lang), true);
      return;
    }
    await answer();
    await setUserState(userId, STATES.WAITING_FOR_RANGE, { quizId });
    if (messageId) {
      try { await api.deleteMessage({ chat_id: chatId, message_id: messageId }); } catch {}
    }
    await api.sendMessage({
      chat_id: chatId,
      text: getMessage('PROMPT_ENTER_RANGE', lang, { total: quiz.questions.length }),
      parse_mode: 'HTML',
      reply_markup: getCancelKeyboard(lang),
    });
    return;
  }

  // 7. Solo Mode: Random Sample Test
  if (data.startsWith('mode_random:')) {
    const quizId = parseInt(data.replace('mode_random:', ''), 10);
    const quiz = await getQuizById(quizId);
    if (!quiz) {
      await answer(getMessage('ERR_NOT_FOUND', lang), true);
      return;
    }
    if (!quiz.questions || quiz.questions.length === 0) {
      await answer(getMessage('ERR_QUIZ_EMPTY', lang), true);
      return;
    }

    await answer();
    await setUserState(userId, STATES.WAITING_FOR_RANDOM_COUNT, { quizId });

    if (messageId) {
      try {
        await api.deleteMessage({ chat_id: chatId, message_id: messageId });
      } catch {}
    }

    await api.sendMessage({
      chat_id: chatId,
      text: getMessage('PROMPT_ENTER_RANDOM_COUNT', lang, { total: quiz.questions.length }),
      parse_mode: 'HTML',
      reply_markup: getCancelKeyboard(lang),
    });
    return;
  }

  // 7b. Solo & Group Mode: Resume Quiz from skipped/stopped question
  if (data.startsWith(ACTIONS.RESUME_QUIZ_PREFIX)) {
    const sessionId = parseInt(data.replace(ACTIONS.RESUME_QUIZ_PREFIX, ''), 10);
    try {
      const targetSession = await getSessionById(sessionId);

      if (targetSession?.isGroup) {
        const isAdmin = await isChatAdmin(api, targetSession.chatId, userId);
        const isCreator = targetSession.userId === userId;
        if (!isAdmin && !isCreator) {
          await answer(getMessage('ONLY_ADMINS_COMMAND', lang), true);
          return;
        }
      }

      const res = await resumeQuizSession(api, sessionId, userId);
      if (res?.ok) {
        await answer(getMessage('QUIZ_STARTING', lang));
        if (!targetSession?.isGroup && messageId) {
          try {
            await api.deleteMessage({ chat_id: chatId, message_id: messageId });
          } catch {}
        }
      } else if (res?.reason === 'quiz_deleted') {
        await answer(getMessage('ERR_NOT_FOUND', lang), true);
      } else {
        await answer(getMessage('ERR_SESSION_EXPIRED_RESTART', lang), true);
        if (res?.quizId && !res?.isGroup && messageId) {
          try {
            await safeEditMessageReplyMarkup({
              chat_id: chatId,
              message_id: messageId,
              reply_markup: {
                inline_keyboard: [
                  [
                    {
                      text: getMessage('BTN_RESTART_QUIZ', lang),
                      callback_data: `${ACTIONS.START_QUIZ_PREFIX}${res.quizId}`,
                    },
                  ],
                ],
              },
            });
          } catch {}
        }
      }
    } catch (err) {
      console.error('Error resuming quiz session:', err);
      await answer(getMessage('ERR_SESSION_EXPIRED_RESTART', lang), true);
    }
    return;
  }

  // 8. Solo Mode: Mistakes Test
  if (data.startsWith(ACTIONS.REVIEW_MISTAKES_PREFIX)) {
    const quizId = parseInt(data.replace(ACTIONS.REVIEW_MISTAKES_PREFIX, ''), 10) || 0;
    const mistakesCount = await getUserMistakesCount(userId, quizId);
    if (mistakesCount === 0) {
      await answer(getMessage('ERR_MISTAKES_EMPTY_SUBJECT', lang) || getMessage('MISTAKES_EMPTY', lang), true);

      // Refresh the message keyboard so the 0-mistake subject button disappears immediately
      try {
        const grouped = await getUserMistakesGrouped(userId);
        if (grouped.length === 0) {
          await safeEditMessageText({
            chat_id: chatId,
            message_id: messageId,
            text: getMessage('MISTAKES_EMPTY', lang),
          });
        } else {
          await api.editMessageReplyMarkup({
            chat_id: chatId,
            message_id: messageId,
            reply_markup: getMistakesPageKeyboard(grouped, 0, lang),
          });
        }
      } catch {}
      return;
    }

    const access = await checkQuizAccess(userId, { consume: true });
    if (!access.allowed) {
      await answer();
      await api.sendMessage({
        chat_id: chatId,
        text: getMessage('SUB_PAYWALL_TITLE', lang),
        parse_mode: 'HTML',
        reply_markup: getSubscriptionKeyboard(lang),
      });
      return;
    }

    await answer(getMessage('QUIZ_STARTING', lang));
    if (messageId) {
      try {
        await api.deleteMessage({ chat_id: chatId, message_id: messageId });
      } catch {}
    }

    const sessionRes = await startQuizSession(api, {
      chatId,
      userId,
      quizId,
      isGroup: false,
      mode: ACTIONS.MODE_MISTAKES,
      lang,
    });
    if (sessionRes && !sessionRes.success && sessionRes.error) {
      const grouped = await getUserMistakesGrouped(userId);
      if (grouped.length === 0) {
        await api.sendMessage({
          chat_id: chatId,
          text: getMessage('MISTAKES_EMPTY', lang),
          reply_markup: getMainKeyboard(lang, isAdmin),
        });
      } else {
        await api.sendMessage({
          chat_id: chatId,
          text: `${sessionRes.error}\n\n${getMessage('MISTAKES_CHOOSE_SUBJECT', lang, { count: grouped.reduce((s, g) => s + g.count, 0) })}`,
          parse_mode: 'HTML',
          reply_markup: getMistakesPageKeyboard(grouped, 0, lang),
        });
      }
    }
    return;
  }

  // Clear Mistakes
  if (data.startsWith(ACTIONS.CLEAR_MISTAKES_PREFIX) || data === 'clear_mistakes') {
    await clearUserMistakes(userId);
    await answer(getMessage('MISTAKES_CLEARED', lang), true);
    if (messageId) {
      try {
        await api.deleteMessage({ chat_id: chatId, message_id: messageId });
      } catch {}
    }
    return;
  }



  // 10. View Quiz Card
  if (data.startsWith(ACTIONS.VIEW_QUIZ_PREFIX)) {
    const raw = data.replace(ACTIONS.VIEW_QUIZ_PREFIX, '');
    const parts = raw.split(':');
    const quizId = parseInt(parts[0], 10);
    const originParam = parts[1] || null;
    const pageParam = parts[2] ? parseInt(parts[2], 10) : 0;

    const quiz = await getQuizById(quizId);
    if (!quiz) {
      await answer(getMessage('ERR_NOT_FOUND', lang), true);
      return;
    }
    if (!quiz.questions || quiz.questions.length === 0) {
      await answer(getMessage('ERR_QUIZ_EMPTY', lang), true);
      return;
    }

    await answer();
    await clearUserState(userId);
    const isOwner = quiz.ownerId === userId;

    let backCallbackData = null;
    if (originParam === 'my') {
      backCallbackData = `${ACTIONS.MY_QUIZZES_PAGE_PREFIX}${pageParam}`;
    } else if (originParam && !isNaN(parseInt(originParam, 10))) {
      backCallbackData = `kiut_c:${originParam}`;
    } else if (isOwner) {
      backCallbackData = `${ACTIONS.MY_QUIZZES_PAGE_PREFIX}0`;
    } else if (quiz.category) {
      const catId = findCategoryIdByPath(quiz.category);
      backCallbackData = catId ? `kiut_c:${catId}` : 'kiut_c:0';
    }

    const mistakesCount = await getUserMistakesCount(userId, quiz.id);

    try {
      await api.editMessageText({
        chat_id: chatId,
        message_id: messageId,
        text: getMessage('QUIZ_INFO_TITLE', lang, {
          id: quiz.id,
          title: quiz.title,
          count: quiz.questions?.length ?? (quiz.questionCount || 0),
          time: `${quiz.timeLimit}s`,
          shuffle: quiz.shuffleOptions ? getMessage('LABEL_YES', lang) : getMessage('LABEL_NO', lang),
        }),
        parse_mode: 'HTML',
        reply_markup: getQuizCardKeyboard(quiz, lang, isOwner, mistakesCount > 0, backCallbackData, isUserAdmin(userId)),
      });
    } catch {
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
        reply_markup: getQuizCardKeyboard(quiz, lang, isOwner, mistakesCount > 0, backCallbackData, isUserAdmin(userId)),
      });
    }
    return;
  }

  // 11. Pagination for My Quizzes
  if (data.startsWith(ACTIONS.MY_QUIZZES_PAGE_PREFIX)) {
    answer().catch(() => {});
    const page = parseInt(data.replace(ACTIONS.MY_QUIZZES_PAGE_PREFIX, ''), 10) || 0;
    const [quizzesList, count] = await Promise.all([
      getUserQuizzes(userId, page),
      getUserQuizzesCount(userId),
    ]);

    if (count === 0) {
      try {
        await api.editMessageText({
          chat_id: chatId,
          message_id: messageId,
          text: getMessage('ERR_NO_QUIZZES', lang),
        });
      } catch {
        await api.sendMessage({
          chat_id: chatId,
          text: getMessage('ERR_NO_QUIZZES', lang),
        });
      }
      return;
    }

    try {
      await api.editMessageText({
        chat_id: chatId,
        message_id: messageId,
        text: getMessage('MY_QUIZZES_TITLE', lang, { count }),
        parse_mode: 'HTML',
        reply_markup: getMyQuizzesPageKeyboard(quizzesList, page, count, lang),
      });
    } catch {
      await api.sendMessage({
        chat_id: chatId,
        text: getMessage('MY_QUIZZES_TITLE', lang, { count }),
        parse_mode: 'HTML',
        reply_markup: getMyQuizzesPageKeyboard(quizzesList, page, count, lang),
      });
    }
    return;
  }

  // 11b. Pagination for My Mistakes
  if (data.startsWith(ACTIONS.MISTAKES_PAGE_PREFIX)) {
    const page = parseInt(data.replace(ACTIONS.MISTAKES_PAGE_PREFIX, ''), 10) || 0;
    const grouped = await getUserMistakesGrouped(userId);

    await answer();
    if (grouped.length === 0) {
      await api.editMessageText({
        chat_id: chatId,
        message_id: messageId,
        text: getMessage('MISTAKES_EMPTY', lang),
      });
      return;
    }

    await api.editMessageReplyMarkup({
      chat_id: chatId,
      message_id: messageId,
      reply_markup: getMistakesPageKeyboard(grouped, page, lang),
    });
    return;
  }

  // 12. Change Time Limit
  if (data.startsWith(ACTIONS.CHANGE_TIME_PREFIX)) {
    const quizId = parseInt(data.replace(ACTIONS.CHANGE_TIME_PREFIX, ''), 10);
    await answer();
    await api.editMessageText({
      chat_id: chatId,
      message_id: messageId,
      text: getMessage('PROMPT_CHANGE_TIME', lang),
      reply_markup: getTimeLimitKeyboard(quizId, lang),
    });
    return;
  }

  // 13. Set Time Limit
  if (data.startsWith(ACTIONS.SET_TIME_PREFIX)) {
    const parts = data.replace(ACTIONS.SET_TIME_PREFIX, '').split(':');
    const quizId = parseInt(parts[0], 10);
    const seconds = parseInt(parts[1], 10);

    await updateQuizSettings(quizId, { timeLimit: seconds });
    await answer(getMessage('ALERT_TIME_CHANGED', lang, { time: seconds }));

    const quiz = await getQuizById(quizId);
    if (quiz) {
      const isOwner = quiz.ownerId === userId;
      await api.editMessageText({
        chat_id: chatId,
        message_id: messageId,
        text: getMessage('QUIZ_INFO_TITLE', lang, {
          id: quiz.id,
          title: quiz.title,
          count: quiz.questions.length,
          time: `${quiz.timeLimit}s`,
          shuffle: quiz.shuffleOptions ? getMessage('LABEL_YES', lang) : getMessage('LABEL_NO', lang),
        }),
        parse_mode: 'HTML',
        reply_markup: getQuizCardKeyboard(quiz, lang, isOwner, false, null, isUserAdmin(userId)),
      });
    }
    return;
  }

  // 14. Delete Quiz Confirmation
  if (data.startsWith(ACTIONS.DELETE_QUIZ_PREFIX)) {
    const quizId = parseInt(data.replace(ACTIONS.DELETE_QUIZ_PREFIX, ''), 10);
    await answer();
    await api.editMessageText({
      chat_id: chatId,
      message_id: messageId,
      text: getMessage('PROMPT_CONFIRM_DELETE', lang),
      reply_markup: getConfirmDeleteKeyboard(quizId, lang),
    });
    return;
  }

  // 15. Confirm Delete Quiz
  if (data.startsWith(ACTIONS.CONFIRM_DELETE_PREFIX)) {
    const quizId = parseInt(data.replace(ACTIONS.CONFIRM_DELETE_PREFIX, ''), 10);
    const deleted = await deleteQuiz(quizId, userId);

    if (deleted) {
      await answer(getMessage('QUIZ_DELETED_SUCCESS', lang));
      await api.editMessageText({
        chat_id: chatId,
        message_id: messageId,
        text: getMessage('QUIZ_DELETED_SUCCESS', lang),
        reply_markup: {
          inline_keyboard: [
            [
              {
                text: getMessage('BTN_MY_QUIZZES', lang),
                callback_data: `${ACTIONS.MY_QUIZZES_PAGE_PREFIX}0`,
              },
            ],
          ],
        },
      });
    } else {
      await answer(getMessage('ERR_DELETE_FAILED', lang), true);
    }
    return;
  }

  // 16. Clone Quiz
  if (data.startsWith(ACTIONS.CLONE_QUIZ_PREFIX)) {
    const quizId = parseInt(data.replace(ACTIONS.CLONE_QUIZ_PREFIX, ''), 10);
    const cloned = await cloneQuiz(quizId, userId, lang);

    if (cloned) {
      await answer(getMessage('ALERT_QUIZ_CLONED', lang));
      await api.editMessageText({
        chat_id: chatId,
        message_id: messageId,
        text: getMessage('QUIZ_INFO_TITLE', lang, {
          id: cloned.id,
          title: cloned.title,
          count: cloned.questions?.length || 0,
          time: `${cloned.timeLimit}s`,
          shuffle: cloned.shuffleOptions ? getMessage('LABEL_YES', lang) : getMessage('LABEL_NO', lang),
        }),
        parse_mode: 'HTML',
        reply_markup: getQuizCardKeyboard(cloned, lang, true, false, null, isUserAdmin(userId)),
      });
    } else {
      await answer(getMessage('ERR_CLONE_FAILED', lang), true);
    }
    return;
  }

  // 16b. Admin-only: Clone Quiz to Another User (pick from personal chats)
  if (data.startsWith(ACTIONS.ADMIN_CLONE_TO_USER_PREFIX)) {
    if (!isUserAdmin(userId)) {
      await answer(getMessage('ERR_NO_PERMISSION', lang), true);
      return;
    }
    const quizId = parseInt(data.replace(ACTIONS.ADMIN_CLONE_TO_USER_PREFIX, ''), 10);
    if (!quizId) {
      await answer(getMessage('ERR_NOT_FOUND', lang), true);
      return;
    }

    await answer();
    const promptMsg = await api.sendMessage({
      chat_id: chatId,
      text: getMessage('ADMIN_CLONE_PICK_PROMPT', lang),
      parse_mode: 'HTML',
      reply_markup: {
        keyboard: [
          [
            {
              text: getMessage('BTN_PICK_USER_FROM_CHAT', lang),
              request_users: {
                request_id: quizId,
                user_is_bot: false,
                max_quantity: 1,
                request_name: true,
                request_username: true,
              },
            },
          ],
          [{ text: getMessage('BTN_CANCEL', lang) }],
        ],
        resize_keyboard: true,
        one_time_keyboard: true,
      },
    });
    await setUserState(userId, STATES.ADMIN_CLONE_TO_USER, {
      quizId,
      promptMessageId: promptMsg?.message_id || null,
    });
    return;
  }

  // 16c. Split Quiz into permanent parts
  if (data.startsWith(ACTIONS.SPLIT_QUIZ_PREFIX)) {
    const parts = data.replace(ACTIONS.SPLIT_QUIZ_PREFIX, '').split(':');
    const quizId = parseInt(parts[0], 10);
    const chosenStep = parts[1] ? parseInt(parts[1], 10) : 0;

    const quiz = await getQuizById(quizId);
    if (!quiz || Number(quiz.ownerId) !== Number(userId)) {
      await answer(getMessage('ERR_NOT_FOUND', lang), true);
      return;
    }
    const total = quiz.questions?.length || 0;
    if (total < 20) {
      await answer(getMessage('SPLIT_QUIZ_TOO_SMALL', lang), true);
      return;
    }

    if (!chosenStep) {
      await answer();
      const stepOptions = [30, 50, 100].filter((s) => s < total && Math.ceil(total / s) <= 20);
      if (stepOptions.length === 0) {
        stepOptions.push(Math.ceil(total / 2));
      }
      const inline_keyboard = [
        stepOptions.map((s) => ({
          text: getMessage('BTN_RANGE_STEP', lang, { n: s }),
          callback_data: `${ACTIONS.SPLIT_QUIZ_PREFIX}${quizId}:${s}`,
        })),
        [
          {
            text: getMessage('BTN_BACK', lang),
            callback_data: `${ACTIONS.VIEW_QUIZ_PREFIX}${quizId}`,
          },
        ],
      ];
      await api.editMessageText({
        chat_id: chatId,
        message_id: messageId,
        text: getMessage('SPLIT_QUIZ_PROMPT', lang, { title: quiz.title, total }),
        parse_mode: 'HTML',
        reply_markup: { inline_keyboard },
      });
      return;
    }

    const res = await splitQuizIntoParts(quizId, userId, chosenStep, lang);
    if (!res.success) {
      const errKey = res.error === 'TOO_MANY_PARTS' ? 'SPLIT_QUIZ_TOO_MANY' : 'SPLIT_QUIZ_TOO_SMALL';
      await answer(getMessage(errKey, lang), true);
      return;
    }

    await answer();
    const listText = res.parts.map((p) => `• ${p.title} (${p.count})`).join('\n');
    await api.editMessageText({
      chat_id: chatId,
      message_id: messageId,
      text: getMessage('SPLIT_QUIZ_SUCCESS', lang, { count: res.parts.length, list: listText }),
      parse_mode: 'HTML',
      reply_markup: {
        inline_keyboard: [
          [
            {
              text: getMessage('BTN_BACK', lang),
              callback_data: `${ACTIONS.VIEW_QUIZ_PREFIX}${quizId}`,
            },
          ],
        ],
      },
    });
    return;
  }

  // 17. Offline HTML Download
  if (data.startsWith(ACTIONS.DOWNLOAD_HTML_PREFIX)) {
    const quizId = parseInt(data.replace(ACTIONS.DOWNLOAD_HTML_PREFIX, ''), 10);
    const quiz = await getQuizById(quizId);

    if (!quiz) {
      await answer(getMessage('ERR_NOT_FOUND', lang), true);
      return;
    }
    if (!quiz.questions || quiz.questions.length === 0) {
      await answer(getMessage('ERR_QUIZ_EMPTY', lang), true);
      return;
    }

    const isOwner = Number(quiz.ownerId) === Number(userId);
    if (!quiz.isPublic && !isOwner && !isAdmin) {
      await answer(getMessage('ERR_NOT_FOUND', lang), true);
      return;
    }

    await answer(getMessage('DOWNLOADING_HTML_FILE', lang));

    try {
      // Resolve real non-formula Telegram photoFileIds to Base64 data URLs in parallel batches;
      // Math formula questions already render natively offline via embedded KaTeX in quiz_html_template.js.
      const questionsWithOfflineMedia = (quiz.questions || []).map((q) => {
        const isCachedMathImage = Boolean(q.photoFileId && !q.photoCaption && hasMathFormula(q.questionText));
        return {
          ...q,
          photoFileId: isCachedMathImage ? null : (q.photoFileId || null),
        };
      });

      const toFetch = questionsWithOfflineMedia.filter(
        (q) => q.photoFileId && !q.photoFileId.startsWith('http') && !q.photoFileId.startsWith('data:')
      );
      const BATCH_SIZE = 10;
      for (let i = 0; i < toFetch.length; i += BATCH_SIZE) {
        const batch = toFetch.slice(i, i + BATCH_SIZE);
        await Promise.all(
          batch.map(async (q) => {
            try {
              const imgBytes = await api.getFileContent(q.photoFileId);
              if (imgBytes && imgBytes.length > 0) {
                q.photoFileId = `data:image/jpeg;base64,${bytesToBase64(imgBytes)}`;
              }
            } catch (e) {
              console.warn('[HTML Export] Failed to fetch photo_file_id:', e?.message);
            }
          })
        );
      }

      const htmlString = generateQuizHtml({
        quiz,
        questions: questionsWithOfflineMedia,
      });

      const bytes = new TextEncoder().encode(htmlString);
      const safeTitle = (quiz.title || 'test')
        .replace(/[^a-zA-Z0-9а-яА-ЯёЁўқғҳЎҚҒҲ\s_-]/g, '')
        .trim()
        .replace(/\s+/g, '_')
        .slice(0, 40) || `quiz_${quiz.id}`;
      const filename = `${safeTitle}.html`;

      const caption = getMessage('HTML_CAPTION', lang, {
        title: escapeHtml(quiz.title || 'Quiz'),
        count: quiz.questions?.length || 0,
        time: quiz.timeLimit || 30,
      });

      await api.sendDocument({
        chat_id: chatId,
        document: new InputFile(bytes, filename, { type: 'text/html' }),
        caption,
        parse_mode: 'HTML',
      });
    } catch (err) {
      console.error('Failed to generate or send HTML test file:', err);
      await api.sendMessage({
        chat_id: chatId,
        text: '❌ Xatolik yuz berdi. Iltimos qaytadan urinib ko\'ring.',
      });
    }
    return;
  }

  // 18. Admin Panel Actions
  if (isAdmin) {
    if (data === ACTIONS.ADMIN_MENU) {
      await answer();
      await clearUserState(userId);
      await safeEditMessageText({
        chat_id: chatId,
        message_id: messageId,
        text: getMessage('ADMIN_WELCOME', lang),
        parse_mode: 'HTML',
        reply_markup: getAdminDashboardKeyboard(lang),
      });
      return;
    }

    if (data === ACTIONS.ADMIN_STATS) {
      await answer();
      const stats = await getBotStatistics();
      await safeEditMessageText({
        chat_id: chatId,
        message_id: messageId,
        text: getMessage('ADMIN_STATS_TITLE', lang, {
          users: stats.totalUsers,
          todayUsers: stats.todayUsers,
          groups: stats.activeGroups,
          quizzes: stats.totalQuizzes,
          todayQuizzes: stats.todayQuizzes ?? 0,
          sessions: stats.totalSessions,
          activeTotal: stats.activeTotalSessions,
          botPrivate: stats.botPrivateSessions,
          botGroup: stats.botGroupSessions,
          webappSolo: stats.webappSoloSessions,
          webappLive: stats.webappLiveSessions,
          activeGroup: stats.botGroupSessions,
          activePrivate: stats.botPrivateSessions,
        }),
        parse_mode: 'HTML',
        reply_markup: {
          inline_keyboard: [
            [{ text: getMessage('BTN_ADMIN_MENU', lang), callback_data: ACTIONS.ADMIN_MENU }],
          ],
        },
      });
      return;
    }

    if (data === ACTIONS.ADMIN_BROADCAST) {
      await answer();
      await setUserState(userId, STATES.ADMIN_BROADCAST_TEXT);
      const promptText = getMessage('PROMPT_BROADCAST_INPUT', lang);
      const promptMarkup = {
        inline_keyboard: [
          [{ text: getMessage('BTN_CANCEL', lang), callback_data: ACTIONS.ADMIN_MENU }],
        ],
      };

      try {
        await api.editMessageText({
          chat_id: chatId,
          message_id: messageId,
          text: promptText,
          parse_mode: 'HTML',
          reply_markup: promptMarkup,
        });
      } catch {
        await api.sendMessage({
          chat_id: chatId,
          text: promptText,
          parse_mode: 'HTML',
          reply_markup: promptMarkup,
        });
      }
      return;
    }

    if (data === ACTIONS.ADMIN_BROADCAST_STEP_TARGET) {
      const stateObj = await getUserState(userId);
      const bcastData = stateObj?.data;
      if (!bcastData || (!bcastData.messageId && !bcastData.broadcastText)) {
        await answer(getMessage('ERR_MESSAGE_EXPIRED', lang), true);
        return;
      }
      await answer();
      await safeEditMessageText({
        chat_id: chatId,
        message_id: messageId,
        text: getMessage('PROMPT_BROADCAST_TARGET', lang),
        parse_mode: 'HTML',
        reply_markup: getAdminBroadcastTargetKeyboard(lang),
      });
      return;
    }

    if (data.startsWith(ACTIONS.ADMIN_BROADCAST_TARGET_PREFIX)) {
      const target = data.replace(ACTIONS.ADMIN_BROADCAST_TARGET_PREFIX, '').trim();
      const stateObj = await getUserState(userId);
      const bcastData = stateObj?.data;
      if (!bcastData || (!bcastData.messageId && !bcastData.broadcastText)) {
        await answer(getMessage('ERR_MESSAGE_EXPIRED', lang), true);
        return;
      }

      const { validTarget, count, label } = await resolveBroadcastTargetInfo(target, lang);
      await setUserState(userId, STATES.ADMIN_BROADCAST_TEXT, { ...bcastData, target: validTarget });
      const hasButtons = Array.isArray(bcastData.buttons) && bcastData.buttons.length > 0;

      await answer();
      await safeEditMessageText({
        chat_id: chatId,
        message_id: messageId,
        text: getMessage('PROMPT_BROADCAST_BTN_STEP', lang, { target: label, count }),
        parse_mode: 'HTML',
        reply_markup: getAdminBroadcastButtonStepKeyboard(lang, hasButtons),
      });
      return;
    }

    if (data === ACTIONS.ADMIN_BROADCAST_STEP_BTN) {
      const stateObj = await getUserState(userId);
      const bcastData = stateObj?.data;
      if (!bcastData || (!bcastData.messageId && !bcastData.broadcastText)) {
        await answer(getMessage('ERR_MESSAGE_EXPIRED', lang), true);
        return;
      }
      const { count, label } = await resolveBroadcastTargetInfo(bcastData.target, lang);
      const hasButtons = Array.isArray(bcastData.buttons) && bcastData.buttons.length > 0;
      await answer();
      await safeEditMessageText({
        chat_id: chatId,
        message_id: messageId,
        text: getMessage('PROMPT_BROADCAST_BTN_STEP', lang, { target: label, count }),
        parse_mode: 'HTML',
        reply_markup: getAdminBroadcastButtonStepKeyboard(lang, hasButtons),
      });
      return;
    }

    if (data === ACTIONS.ADMIN_BROADCAST_SKIP_BTN) {
      const stateObj = await getUserState(userId);
      const bcastData = stateObj?.data;
      if (!bcastData || (!bcastData.messageId && !bcastData.broadcastText)) {
        await answer(getMessage('ERR_MESSAGE_EXPIRED', lang), true);
        return;
      }
      const { validTarget, count, label } = await resolveBroadcastTargetInfo(bcastData.target, lang);
      await setUserState(userId, STATES.ADMIN_BROADCAST_TEXT, { ...bcastData, target: validTarget, buttons: [] });
      await answer();
      await safeEditMessageText({
        chat_id: chatId,
        message_id: messageId,
        text: getMessage('BROADCAST_CONFIRM_TARGET', lang, { target: label, count, buttons_info: '' }),
        parse_mode: 'HTML',
        reply_markup: getAdminConfirmBroadcastKeyboard(lang),
      });
      return;
    }

    if (data === ACTIONS.ADMIN_BROADCAST_ADD_BTN) {
      const stateObj = await getUserState(userId);
      const bcastData = stateObj?.data;
      if (!bcastData || (!bcastData.messageId && !bcastData.broadcastText)) {
        await answer(getMessage('ERR_MESSAGE_EXPIRED', lang), true);
        return;
      }
      await answer();
      await setUserState(userId, STATES.ADMIN_BROADCAST_BUTTONS, bcastData);
      await safeEditMessageText({
        chat_id: chatId,
        message_id: messageId,
        text: getMessage('PROMPT_BROADCAST_BUTTONS', lang),
        parse_mode: 'HTML',
        reply_markup: {
          inline_keyboard: [[{ text: getMessage('BTN_CANCEL', lang), callback_data: ACTIONS.ADMIN_MENU }]],
        },
      });
      return;
    }

    if (data === ACTIONS.ADMIN_BROADCAST_PREVIEW) {
      const stateObj = await getUserState(userId);
      const bcastData = stateObj?.data;
      if (!bcastData || (!bcastData.messageId && !bcastData.broadcastText)) {
        await answer(getMessage('ERR_MESSAGE_EXPIRED', lang), true);
        return;
      }

      const previewMarkup = Array.isArray(bcastData.buttons) && bcastData.buttons.length > 0
        ? { inline_keyboard: bcastData.buttons }
        : undefined;

      try {
        if (bcastData.messageId) {
          await api.copyMessage({
            chat_id: chatId,
            from_chat_id: bcastData.fromChatId || chatId,
            message_id: bcastData.messageId,
            ...(previewMarkup ? { reply_markup: previewMarkup } : {}),
          });
        } else {
          await api.sendMessage({
            chat_id: chatId,
            text: String(bcastData.broadcastText),
            parse_mode: 'HTML',
            ...(previewMarkup ? { reply_markup: previewMarkup } : {}),
          });
        }
        await answer(getMessage('BROADCAST_PREVIEW_SENT', lang), false);
      } catch (err) {
        await answer(`⚠️ ${err?.message || getMessage('ERR_UNKNOWN', lang)}`, true);
      }
      return;
    }

    if (data.startsWith(ACTIONS.ADMIN_BROADCAST_CANCEL_PREFIX)) {
      const jobId = data.replace(ACTIONS.ADMIN_BROADCAST_CANCEL_PREFIX, '').trim();
      const jobKey = `broadcast_job:${jobId}`;
      const job = await getBcastSetting(jobKey);
      if (job && job.status === 'running') {
        await setBcastSetting(jobKey, { ...job, status: 'cancelled', updatedAt: Math.floor(Date.now() / 1000) });
        await delBcastSetting('broadcast_active');
        await answer(getMessage('BTN_BROADCAST_STOP', lang), false);
        await safeEditMessageText({
          chat_id: chatId,
          message_id: messageId,
          text: getMessage('BROADCAST_CANCELLED', lang, { success: job.success || 0, fail: job.fail || 0 }),
          parse_mode: 'HTML',
        });
      } else {
        await delBcastSetting('broadcast_active');
        await answer(getMessage('ERR_NOT_FOUND', lang), true);
      }
      return;
    }

    if (data === ACTIONS.ADMIN_BROADCAST_HISTORY) {
      await answer();
      const history = (await getBcastSetting('broadcast_history')) || [];
      let text = getMessage('BROADCAST_HISTORY_TITLE', lang);
      if (!Array.isArray(history) || history.length === 0) {
        text += getMessage('BROADCAST_HISTORY_EMPTY', lang);
      } else {
        for (const h of history.slice(0, 12)) {
          const dt = h.startedAt ? new Date(h.startedAt * 1000).toLocaleString('uz-UZ', { timeZone: 'Asia/Tashkent', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '-';
          const icon = h.status === 'cancelled' ? '🛑' : '✅';
          const preview = h.preview ? escapeHtml(String(h.preview)).slice(0, 32) : 'Media';
          text += `${icon} <b>${dt}</b> — ${h.success}/${h.totalTarget || (h.success + h.fail)} (<i>${preview}</i>)\n`;
        }
      }
      await safeEditMessageText({
        chat_id: chatId,
        message_id: messageId,
        text,
        parse_mode: 'HTML',
        reply_markup: {
          inline_keyboard: [
            [{ text: getMessage('BTN_ADMIN_MENU', lang), callback_data: ACTIONS.ADMIN_MENU }],
          ],
        },
      });
      return;
    }

    if (data === ACTIONS.ADMIN_BROADCAST_CONFIRM) {
      // Check active job lock first
      const activeLock = await getBcastSetting('broadcast_active');
      if (activeLock?.jobId) {
        const activeJob = await getBcastSetting(`broadcast_job:${activeLock.jobId}`);
        const nowSec = Math.floor(Date.now() / 1000);
        if (activeJob && activeJob.status === 'running' && (nowSec - Number(activeJob.updatedAt || activeJob.startedAt || 0)) < 1800) {
          await answer(getMessage('BROADCAST_ALREADY_RUNNING', lang), true);
          return;
        }
      }

      const stateObj = await getUserState(userId);
      const bcastData = stateObj?.data;
      await clearUserState(userId);

      if (!bcastData || (!bcastData.messageId && !bcastData.broadcastText)) {
        await answer(getMessage('ERR_MESSAGE_EXPIRED', lang), true);
        return;
      }

      const target = ['users', 'groups', 'both', 'today'].includes(bcastData.target) ? bcastData.target : 'users';
      const stats = await getBotStatistics();
      const totalTarget =
        target === 'groups'
          ? stats.activeGroups
          : target === 'both'
          ? stats.totalUsers + stats.activeGroups
          : target === 'today'
          ? stats.todayUsers
          : stats.totalUsers;

      // Tashkent UTC+5 start of day (unix seconds)
      const nowSec = Math.floor(Date.now() / 1000);
      const tashkentOffset = 5 * 3600;
      const todayStartSec = Math.floor((nowSec + tashkentOffset) / 86400) * 86400 - tashkentOffset;

      const jobId = `${Date.now()}_${userId}`;
      const payload = bcastData.messageId
        ? { fromChatId: bcastData.fromChatId || chatId, messageId: bcastData.messageId }
        : bcastData.broadcastText;

      await answer(getMessage('BROADCAST_STARTING', lang));
      let statusMessageId = messageId;
      try {
        await api.editMessageText({
          chat_id: chatId,
          message_id: messageId,
          text: getMessage('BROADCAST_PROGRESS', lang, {
            sent: 0,
            total: totalTarget,
            success: 0,
            fail: 0,
          }),
          parse_mode: 'HTML',
          reply_markup: {
            inline_keyboard: [
              [{ text: getMessage('BTN_BROADCAST_STOP', lang), callback_data: `${ACTIONS.ADMIN_BROADCAST_CANCEL_PREFIX}${jobId}` }],
            ],
          },
        });
      } catch {
        const sentStatus = await api.sendMessage({
          chat_id: chatId,
          text: getMessage('BROADCAST_STARTING', lang),
        });
        statusMessageId = sentStatus?.message_id || null;
      }

      const jobRecord = {
        jobId,
        status: 'running',
        target,
        phase: target === 'groups' ? 'groups' : 'users',
        todayStartSec,
        buttons: Array.isArray(bcastData.buttons) ? bcastData.buttons : [],
        payload,
        preview: bcastData.broadcastText || 'Media/Forwarded',
        lastId: 1000,
        lastGroupId: 0,
        success: 0,
        fail: 0,
        totalTarget,
        adminChatId: chatId,
        statusMessageId,
        lang,
        startedAt: nowSec,
        updatedAt: nowSec,
      };

      try {
        await setBcastSetting('broadcast_active', { jobId, updatedAt: nowSec });
        await setBcastSetting(`broadcast_job:${jobId}`, jobRecord);
        await tasks.enqueue('broadcastBatch', { jobId, batchNum: 1, fallbackJob: jobRecord }, { delay: 1 });
      } catch (enqueueErr) {
        console.warn('[ADMIN_BROADCAST_CONFIRM] Task enqueue fallback to direct broadcast:', enqueueErr?.message || enqueueErr);
        await delBcastSetting('broadcast_active');
        const result = await broadcastMessage(api, payload);
        await api.sendMessage({
          chat_id: chatId,
          text: getMessage('BROADCAST_FINISHED', lang, {
            success: result.success,
            fail: result.fail,
          }),
          parse_mode: 'HTML',
          reply_markup: getMainKeyboard(lang, isAdmin),
        });
      }
      return;
    }

    if (data === ACTIONS.ADMIN_CHANNELS) {
      const channels = await getRequiredChannels();
      await answer();
      await api.editMessageText({
        chat_id: chatId,
        message_id: messageId,
        text: getMessage('ADMIN_CHANNELS_LIST_TITLE', lang),
        parse_mode: 'HTML',
        reply_markup: getAdminChannelsKeyboard(channels, lang),
      });
      return;
    }

    if (data === ACTIONS.ADMIN_MEDIA_CHANNEL) {
      const mediaCh = await getMediaChannel();
      const statusText = mediaCh
        ? getMessage('STATUS_CONNECTED', lang, { title: mediaCh.title || 'Kanal', id: mediaCh.channelId })
        : getMessage('STATUS_NOT_CONNECTED', lang);
      await answer();
      await api.editMessageText({
        chat_id: chatId,
        message_id: messageId,
        text: getMessage('ADMIN_MEDIA_CHANNEL_TITLE', lang, { status: statusText }),
        parse_mode: 'HTML',
        reply_markup: getAdminMediaChannelKeyboard(!!mediaCh, lang),
      });
      return;
    }

    if (data === ACTIONS.ADMIN_SET_MEDIA_CHANNEL) {
      await answer();
      await setUserState(userId, STATES.WAITING_FOR_MEDIA_CHANNEL);
      if (messageId) {
        try {
          await api.deleteMessage({ chat_id: chatId, message_id: messageId });
        } catch {}
      }
      await api.sendMessage({
        chat_id: chatId,
        text: getMessage('PROMPT_MEDIA_CHANNEL', lang),
        parse_mode: 'HTML',
        reply_markup: getCancelKeyboard(lang),
      });
      return;
    }

    if (data === ACTIONS.ADMIN_DEL_MEDIA_CHANNEL) {
      await removeMediaChannel();
      await answer(getMessage('MEDIA_CHANNEL_REMOVED', lang));
      const statusText = getMessage('STATUS_NOT_CONNECTED', lang);
      await api.editMessageText({
        chat_id: chatId,
        message_id: messageId,
        text: getMessage('ADMIN_MEDIA_CHANNEL_TITLE', lang, { status: statusText }),
        parse_mode: 'HTML',
        reply_markup: getAdminMediaChannelKeyboard(false, lang),
      });
      return;
    }

    if (data === ACTIONS.ADMIN_ADD_CHANNEL) {
      await answer();
      await setUserState(userId, STATES.ADMIN_ADD_CHANNEL);
      if (messageId) {
        try {
          await api.deleteMessage({ chat_id: chatId, message_id: messageId });
        } catch {}
      }
      await api.sendMessage({
        chat_id: chatId,
        text: getMessage('PROMPT_ADD_CHANNEL', lang),
        parse_mode: 'HTML',
        reply_markup: getCancelKeyboard(lang),
      });
      return;
    }

    if (data.startsWith(ACTIONS.ADMIN_DEL_CHANNEL_PREFIX)) {
      const channelId = parseInt(data.replace(ACTIONS.ADMIN_DEL_CHANNEL_PREFIX, ''), 10);
      await deleteRequiredChannel(channelId);
      await answer(getMessage('CHANNEL_DELETED', lang));

      const channels = await getRequiredChannels();
      await api.editMessageText({
        chat_id: chatId,
        message_id: messageId,
        text: getMessage('ADMIN_CHANNELS_LIST_TITLE', lang),
        parse_mode: 'HTML',
        reply_markup: getAdminChannelsKeyboard(channels, lang),
      });
      return;
    }

    if (data === ACTIONS.ADMIN_USERS || data.startsWith(ACTIONS.USERS_PAGE_PREFIX)) {
      await answer();
      const page = data.startsWith(ACTIONS.USERS_PAGE_PREFIX)
        ? Math.max(0, parseInt(data.replace(ACTIONS.USERS_PAGE_PREFIX, ''), 10) || 0)
        : 0;
      const pageSize = CONFIG.PAGINATION.USERS || 10;
      const [usersList, totalUsers] = await Promise.all([
        listUsers(page, pageSize),
        getUsersCount(),
      ]);
      const totalPages = Math.ceil(totalUsers / pageSize) || 1;
      const offset = page * pageSize;

      let text = getMessage('ADMIN_USERS_PAGE_TITLE', lang, { total: totalUsers });
      if (usersList.length === 0) {
        text += 'ℹ️ —';
      } else {
        for (let i = 0; i < usersList.length; i++) {
          const u = usersList[i];
          const num = offset + i + 1;
          const rawName = [u.firstName, u.lastName].filter(Boolean).join(' ') || (u.username ? `@${u.username}` : String(u.telegramId));
          const displayName = escapeHtml(truncateText(rawName, 25));
          const link = u.username ? `https://t.me/${u.username}` : `tg://user?id=${u.telegramId}`;
          const usernameTag = u.username ? ` (@${escapeHtml(u.username)})` : '';
          const timeFormatted = formatDateTimeUz(u.createdAt);
          const timeTag = timeFormatted ? `\n   🗓 <code>${timeFormatted}</code>` : '';
          text += `${num}. <a href="${link}">${displayName}</a> (<code>${u.telegramId}</code>)${usernameTag}${timeTag}\n`;
        }
      }

      text += `\n${getMessage('PAGE_COUNTER', lang, { page: page + 1, total: totalPages })}`;

      await safeEditMessageText({
        chat_id: chatId,
        message_id: messageId,
        text,
        parse_mode: 'HTML',
        link_preview_options: { is_disabled: true },
        reply_markup: getAdminPaginationKeyboard(ACTIONS.USERS_PAGE_PREFIX, page, totalPages, lang),
      });
      return;
    }

    if (data === ACTIONS.ADMIN_GROUPS || data.startsWith(ACTIONS.GROUPS_PAGE_PREFIX)) {
      await answer();
      const page = data.startsWith(ACTIONS.GROUPS_PAGE_PREFIX)
        ? Math.max(0, parseInt(data.replace(ACTIONS.GROUPS_PAGE_PREFIX, ''), 10) || 0)
        : 0;
      const pageSize = CONFIG.PAGINATION.GROUPS || 10;
      const [groupsList, totalGroups] = await Promise.all([
        listGroups(page, pageSize),
        getGroupsCount(),
      ]);
      const totalPages = Math.ceil(totalGroups / pageSize) || 1;
      const offset = page * pageSize;

      let text = getMessage('ADMIN_GROUPS_PAGE_TITLE', lang, { total: totalGroups });
      if (groupsList.length === 0) {
        text += 'ℹ️ —';
      } else {
        for (let i = 0; i < groupsList.length; i++) {
          const g = groupsList[i];
          const num = offset + i + 1;
          const rawTitle = g.title || `Group ${g.groupId}`;
          const displayTitle = escapeHtml(truncateText(rawTitle, 25));
          const groupLink = g.username ? `https://t.me/${g.username}` : null;
          const usernameTag = g.username ? ` (@${escapeHtml(g.username)})` : '';
          if (groupLink) {
            text += `${num}. <a href="${groupLink}">${displayTitle}</a> (<code>${g.groupId}</code>)${usernameTag}\n`;
          } else {
            text += `${num}. <b>${displayTitle}</b> (<code>${g.groupId}</code>)\n`;
          }
        }
      }

      text += `\n${getMessage('PAGE_COUNTER', lang, { page: page + 1, total: totalPages })}`;

      await safeEditMessageText({
        chat_id: chatId,
        message_id: messageId,
        text,
        parse_mode: 'HTML',
        link_preview_options: { is_disabled: true },
        reply_markup: getAdminPaginationKeyboard(ACTIONS.GROUPS_PAGE_PREFIX, page, totalPages, lang),
      });
      return;
    }
  }

  await answer();
}
