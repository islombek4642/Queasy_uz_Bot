import { TURSO_TOKEN, ANTHROPIC_API_KEY } from './secrets.js';

export const CONFIG = {
  // Telegram Bot limits for native polls
  POLL: {
    MIN_OPTIONS: 2,
    MAX_OPTIONS: 12,
    MAX_QUESTION_LENGTH: 300,
    MAX_OPTION_LENGTH: 100,
    MAX_EXPLANATION_LENGTH: 200,
    DEFAULT_TIME_LIMIT: 30,
    ALLOWED_TIME_LIMITS: [10, 15, 30, 45, 60, 120, 180, 300],
    MIN_DURATION: 10,
    MAX_DURATION: 600,
  },

  // Pagination sizes
  PAGINATION: {
    MY_QUIZZES: 8,
    USERS: 10,
    GROUPS: 10,
    LEADERBOARD: 10,
    MISTAKES: 8,
  },


  // Bot profile
  BOT: {
    USERNAME: 'Queasy_uz_Bot',
    ID: 8869835041,
    APP_ID: 'app8869835041',
    WEBAPP_URL: 'https://app8869835041.tgcloud.ai/',
  },

  // Localization settings
  I18N: {
    DEFAULT_LANG: 'UZ',
    SUPPORTED: ['UZ', 'RU', 'EN'],
  },

  // Admin and permissions
  ADMINS: [
    8756078762, // Islombek (Primary Admin)
    8826149564, // Islombek (Admin)
    8869835041, // Bot App Owner
  ],

  // Max batch size for broadcast
  BROADCAST: {
    CHUNK_SIZE: 25,
    DELAY_MS: 50,
  },

  // Turso Cloud Database Configuration
  TURSO: {
    URL: 'https://queasy-db-xamidullayev-i.aws-eu-north-1.turso.io',
    TOKEN: TURSO_TOKEN || '',
    ENABLED: Boolean(TURSO_TOKEN),
  },

  // AI Batch Answer Resolver (Claude Opus 5.5 Message Batches)
  AI: {
    ANTHROPIC_API_KEY: ANTHROPIC_API_KEY || '',
    MODEL: 'claude-opus-5-5',
    CHUNK_SIZE: 25,
    MAX_QUESTIONS_PER_BATCH: 500,
  },

  // Unified Pro Subscription (Test solving + AI fair-use quota)
  SUBSCRIPTION: {
    DEFAULT_ROLLOUT_MODE: 'admin_only', // 'admin_only' | 'public'
    FREE_INITIAL: 3,
    FREE_DAILY: 1,
    TIERS: {
      1: { days: 1, priceUzs: 8000, originalPriceUzs: 8000, aiQuota: 1 },
      3: { days: 3, priceUzs: 18000, originalPriceUzs: 24000, aiQuota: 2 },
      7: { days: 7, priceUzs: 39000, originalPriceUzs: 56000, aiQuota: 5 },
    },
  },

  // TezCheck Merchant API v1
  TEZCHECK: {
    BASE_URL: 'https://api.tezcheck.uz/api/merchant/v1',
    CASH_DESK_CODE: 'cdk_Ec34govJtGsZ1dCwjDoIxlqeJYvu',
  },
};



export default CONFIG;
