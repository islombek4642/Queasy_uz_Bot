// src/services/api.js
// Bridge to Telegram Serverless Endpoints

import {
  EP_GET_INITIAL_DATA,
  EP_GET_QUIZ_DETAIL,
  EP_SUBMIT_SOLO_RESULT,
  EP_GET_LEADERBOARD,
  EP_GET_GROUP_SESSIONS,
  EP_SAVE_QUIZ,
  EP_DELETE_QUIZ,
  EP_UPDATE_QUIZ,
  EP_GET_USER_MISTAKES,
  EP_GET_KIUT_CATALOG,
  EP_CLONE_QUIZ,
} from '../constants/endpoints.js';

// Default clean fallback structures (Zero fake/dummy data)
function getCleanDefaults(endpointName) {
  switch (endpointName) {
    case EP_GET_INITIAL_DATA:
      return {
        user: { id: 0, name: 'Foydalanuvchi', level: 1, xp: 0 },
        stats: { totalSolved: 0, accuracy: 0, globalRank: '-' },
        myQuizzes: [],
      };
    case EP_GET_LEADERBOARD:
      return {
        timeframe: 'all',
        topUsers: [],
        currentUserRank: null,
      };
    case EP_GET_GROUP_SESSIONS:
      return {
        activeSessions: [],
        launchableQuizzes: [],
      };
    case EP_GET_USER_MISTAKES:
      return {
        count: 0,
        mistakes: [],
      };
    case EP_GET_KIUT_CATALOG:
      return {
        mode: 'root',
        categories: [],
        totalQuizzes: 0,
      };
    case EP_GET_QUIZ_DETAIL:
      return { quiz: null, questions: [] };
    case EP_SUBMIT_SOLO_RESULT:
      return { success: false };
    case EP_SAVE_QUIZ:
    case EP_UPDATE_QUIZ:
    case EP_DELETE_QUIZ:
    case EP_CLONE_QUIZ:
      return { success: false };
    default:
      return { success: false };
  }
}

const READ_ONLY_RETRY_TIMEOUT_MS = 15000;

async function waitForServerless(maxWaitMs = 3500) {
  let serverless = window.Telegram?.WebApp?.Serverless;
  if (serverless && typeof serverless.call === 'function') return serverless;

  const deadline = Date.now() + maxWaitMs;
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 60));
    serverless = window.Telegram?.WebApp?.Serverless;
    if (serverless && typeof serverless.call === 'function') return serverless;
  }
  return null;
}

function extractErrorText(val, fallback = 'Server bilan bog\'lanishda xatolik') {
  if (!val) return fallback;
  if (typeof val === 'string') return val;
  if (typeof val === 'object') {
    if (typeof val.message === 'string') return val.message;
    if (typeof val.description === 'string') return val.description;
    if (typeof val.error === 'string') return val.error;
    if (val.error && typeof val.error === 'object' && typeof val.error.message === 'string') {
      return val.error.message;
    }
  }
  return fallback;
}

function invokeServerlessOnce(serverless, endpointName, params, timeoutMs = READ_ONLY_RETRY_TIMEOUT_MS) {
  return new Promise((resolve) => {
    let resolved = false;

    const timer = setTimeout(() => {
      if (!resolved) {
        resolved = true;
        console.warn(`[API Timeout] ${endpointName}`);
        resolve({
          ...getCleanDefaults(endpointName),
          success: false,
          _transient: true,
          error: 'Server javob bermadi (taymaut)',
        });
      }
    }, timeoutMs);

    try {
      serverless.call(endpointName, params, (err, res) => {
        if (resolved) return;
        resolved = true;
        clearTimeout(timer);

        if (err) {
          console.error(`[API Error] ${endpointName}:`, err);
          const errMsg = extractErrorText(err);
          const errCode = err?.code || err?.error?.code || null;
          resolve({
            ...getCleanDefaults(endpointName),
            success: false,
            ...(errCode ? { code: errCode } : {}),
            _transient: true,
            error: errMsg,
          });
        } else if (res && typeof res === 'object' && res.error && typeof res.error !== 'string') {
          const errCode = res.code || res.error?.code || null;
          resolve({
            ...res,
            ...(errCode ? { code: errCode } : {}),
            error: extractErrorText(res.error),
          });
        } else {
          resolve(res);
        }
      });
    } catch (ex) {
      if (!resolved) {
        resolved = true;
        clearTimeout(timer);
        console.error(`[API Exception] ${endpointName}:`, ex);
        resolve({
          ...getCleanDefaults(endpointName),
          success: false,
          _transient: true,
          error: ex?.message || 'Server bilan bog\'lanishda xatolik',
        });
      }
    }
  });
}

export async function callEndpoint(endpointName, params = {}) {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return {
      ...getCleanDefaults(endpointName),
      success: false,
      error: 'Internet aloqasi yo\'q',
    };
  }

  const serverless = await waitForServerless();

  if (serverless) {
    const firstRes = await invokeServerlessOnce(serverless, endpointName, params);
    const isSafeReadRetry = endpointName.startsWith('get_');

    if (isSafeReadRetry && firstRes && firstRes.success === false && firstRes._transient) {
      await new Promise((r) => setTimeout(r, 400));
      const retryRes = await invokeServerlessOnce(serverless, endpointName, params);
      if (retryRes && '_transient' in retryRes) {
        const { _transient, ...cleanRetry } = retryRes;
        return cleanRetry;
      }
      return retryRes;
    }

    if (firstRes && '_transient' in firstRes) {
      const { _transient, ...cleanFirst } = firstRes;
      return cleanFirst;
    }
    return firstRes;
  }

  // Fallback for browsers outside Telegram
  console.warn(`[API] Serverless not available for ${endpointName}`);
  return {
    ...getCleanDefaults(endpointName),
    success: false,
    error: 'Telegram muhiti topilmadi',
  };
}

export default { callEndpoint };
