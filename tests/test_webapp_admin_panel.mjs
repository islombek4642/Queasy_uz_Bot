// tests/test_webapp_admin_panel.mjs
// Unit tests for WebApp Admin Panel service enhancements (Task 1)

import assert from 'node:assert';
import { db } from 'sdk';
import turso from '../tgcloud/lib/turso_client.js';
import { CONFIG } from '../tgcloud/lib/constants/config.js';
import adminService, {
  listUsers,
  getUsersCount,
  getAdminWeeklyTrends,
} from '../tgcloud/lib/services/admin_service.js';
import {
  listGroups,
  getGroupsCount,
  filterGroupsBySearch,
} from '../tgcloud/lib/services/group_service.js';
import getInitialData from '../tgcloud/endpoints/get_initial_data.js';
import getAdminDashboard from '../tgcloud/endpoints/get_admin_dashboard.js';
import getAdminEntities from '../tgcloud/endpoints/get_admin_entities.js';
import * as endpoints from '../src/constants/endpoints.js';
import uzLocale from '../src/i18n/locales/uz.js';
import ruLocale from '../src/i18n/locales/ru.js';
import enLocale from '../src/i18n/locales/en.js';
import {
  buildTrendGeometry,
  computeDistributionSegments,
} from '../src/components/admin/adminChartUtils.js';

console.log('🧪 Testing WebApp Admin Panel Services (admin_service & group_service)...\n');

const origTursoAll = turso.all.bind(turso);
const origTursoGet = turso.get.bind(turso);
const origTursoRun = turso.run.bind(turso);
const origDbSelect = db.select.bind(db);
const origDbCount = db.$count.bind(db);
const origDbUpdate = db.update.bind(db);
const origTursoEnabled = CONFIG.TURSO.ENABLED;

function restoreAll() {
  turso.all = origTursoAll;
  turso.get = origTursoGet;
  turso.run = origTursoRun;
  db.select = origDbSelect;
  db.$count = origDbCount;
  db.update = origDbUpdate;
  CONFIG.TURSO.ENABLED = origTursoEnabled;
}

// Helper to create a chainable Drizzle select mock
function makeDrizzleSelectMock(rows) {
  return () => ({
    from: () => ({
      where: () => ({
        orderBy: () => ({
          limit: () => ({
            offset: () => ({
              all: async () => rows,
            }),
          }),
          all: async () => rows,
        }),
        all: async () => rows,
      }),
      orderBy: () => ({
        limit: (lim) => ({
          offset: (off) => ({
            all: async () => rows.slice(off, off + lim),
          }),
        }),
        all: async () => rows,
      }),
      all: async () => rows,
    }),
  });
}

// ==========================================
// 1. getAdminWeeklyTrends(7)
// ==========================================
try {
  assert.strictEqual(typeof getAdminWeeklyTrends, 'function', 'getAdminWeeklyTrends must be exported');
  assert.strictEqual(typeof adminService.getAdminWeeklyTrends, 'function', 'getAdminWeeklyTrends must be in default export');

  const nowSec = Math.floor(Date.now() / 1000);
  const yesterdaySec = nowSec - 86400;

  CONFIG.TURSO.ENABLED = true;
  turso.all = async (sql) => {
    if (sql.includes('FROM users')) {
      return [{ createdAt: nowSec }, { createdAt: nowSec }, { createdAt: yesterdaySec }];
    }
    if (sql.includes('FROM quiz_sessions')) {
      return [{ startedAt: nowSec }, { startedAt: yesterdaySec }, { startedAt: yesterdaySec }];
    }
    return [];
  };

  const trends = await getAdminWeeklyTrends(7);
  assert.strictEqual(trends.length, 7, 'getAdminWeeklyTrends(7) must return exactly 7 days');

  for (let i = 0; i < trends.length; i++) {
    const day = trends[i];
    assert.match(day.dateKey, /^\d{4}-\d{2}-\d{2}$/, 'dateKey must be YYYY-MM-DD');
    assert.match(day.label, /^\d{2}\.\d{2}$/, 'label must be DD.MM');
    assert.strictEqual(typeof day.newUsers, 'number');
    assert.strictEqual(typeof day.sessions, 'number');
    assert.ok(!Number.isNaN(day.newUsers), 'newUsers must not be NaN');
    assert.ok(!Number.isNaN(day.sessions), 'sessions must not be NaN');
    if (i > 0) {
      assert.ok(trends[i - 1].dateKey < day.dateKey, 'days must be ordered oldest to newest');
    }
  }

  const totalNewUsers = trends.reduce((s, d) => s + d.newUsers, 0);
  const totalSessions = trends.reduce((s, d) => s + d.sessions, 0);
  assert.strictEqual(totalNewUsers, 3, 'Should aggregate 3 new users across days');
  assert.strictEqual(totalSessions, 3, 'Should aggregate 3 sessions across days');

  // Verify Drizzle fallback when Turso throws
  turso.all = async () => {
    throw new Error('Turso offline');
  };
  let selectCall = 0;
  db.select = () => ({
    from: () => ({
      where: () => ({
        all: async () => {
          selectCall++;
          if (selectCall === 1) return [{ createdAt: new Date(nowSec * 1000) }];
          return [{ startedAt: new Date(yesterdaySec * 1000) }];
        },
      }),
    }),
  });

  const fallbackTrends = await getAdminWeeklyTrends(7);
  assert.strictEqual(fallbackTrends.length, 7, 'Drizzle fallback must also return 7 days');
  assert.strictEqual(fallbackTrends.reduce((s, d) => s + d.newUsers, 0), 1);
  assert.strictEqual(fallbackTrends.reduce((s, d) => s + d.sessions, 0), 1);

  console.log('✅ getAdminWeeklyTrends (Turso + Drizzle fallback) verified');
} finally {
  restoreAll();
}

// ==========================================
// 2. listUsers & getUsersCount (search + page < 0)
// ==========================================
try {
  CONFIG.TURSO.ENABLED = true;
  let capturedSql = '';
  let capturedParams = [];

  turso.all = async (sql, params) => {
    capturedSql = sql;
    capturedParams = params;
    return [
      {
        telegramId: 1001,
        firstName: 'Ali',
        lastName: 'Valiyev',
        username: 'alivaliyev',
        isBlocked: 1,
        createdAt: 1700000000,
      },
    ];
  };
  turso.get = async (sql, params) => {
    capturedSql = sql;
    capturedParams = params;
    return { count: 1 };
  };

  // page < 0 safety
  const negPageUsers = await listUsers(-5, 10, '  Ali  ');
  assert.ok(capturedSql.includes('is_blocked as isBlocked'), 'listUsers must select is_blocked as isBlocked');
  assert.ok(capturedSql.toLowerCase().includes('like'), 'listUsers must use LIKE when search is non-empty');
  assert.ok(capturedParams.includes('%ali%'), 'search term must be lowercased and wrapped in %...%');
  assert.strictEqual(capturedParams[capturedParams.length - 1], 0, 'negative page must clamp offset to 0');
  assert.strictEqual(negPageUsers.length, 1);
  assert.strictEqual(negPageUsers[0].isBlocked, true);

  // getUsersCount with search
  const countWithSearch = await getUsersCount('Ali');
  assert.strictEqual(countWithSearch, 1);
  assert.ok(capturedSql.toLowerCase().includes('like'), 'getUsersCount must apply LIKE filter for search');
  assert.ok(capturedParams.includes('%ali%'));

  // Drizzle fallback search & page < 0
  turso.all = async () => {
    throw new Error('Turso offline');
  };
  turso.get = async () => {
    throw new Error('Turso offline');
  };
  const mockUsers = [
    { telegramId: 101, firstName: 'Islom', lastName: 'Karimov', username: 'islom_dev', isBlocked: false, createdAt: 100 },
    { telegramId: 202, firstName: 'Dilnoza', lastName: 'Saidova', username: 'dilnoza', isBlocked: true, createdAt: 90 },
    { telegramId: 303, firstName: 'Bobur', lastName: null, username: null, isBlocked: false, createdAt: 80 },
  ];
  db.select = makeDrizzleSelectMock(mockUsers);
  db.$count = async () => mockUsers.length;

  const drizzleFiltered = await listUsers(-2, 10, '202');
  assert.strictEqual(drizzleFiltered.length, 1, 'Drizzle search should match telegramId');
  assert.strictEqual(drizzleFiltered[0].telegramId, 202);

  const drizzleCount = await getUsersCount('ISLOM');
  assert.strictEqual(drizzleCount, 1, 'Drizzle getUsersCount should filter case-insensitively');

  const drizzleUnfilteredCount = await getUsersCount('   ');
  assert.strictEqual(drizzleUnfilteredCount, 3, 'Whitespace-only search should return all users count');

  console.log('✅ listUsers & getUsersCount (search + page < 0 + Drizzle fallback) verified');
} finally {
  restoreAll();
}

// ==========================================
// 3. listGroups & getGroupsCount (search + page < 0)
// ==========================================
try {
  assert.strictEqual(typeof filterGroupsBySearch, 'function', 'filterGroupsBySearch helper should be exported');

  CONFIG.TURSO.ENABLED = true;
  const mockTursoGroups = [
    // Duplicate pair: legacy -12345 and supergroup -10012345
    { group_id: -12345, title: 'Math Club', username: 'mathclub', added_by: 1, is_active: 1, created_at: 100 },
    { group_id: -10012345, title: 'Math Club', username: 'mathclub', added_by: 1, is_active: 1, created_at: 200 },
    { group_id: -10099999, title: 'Physics Olympiad', username: 'phys_uz', added_by: 2, is_active: 1, created_at: 300 },
    { group_id: -10088888, title: 'History', username: null, added_by: 3, is_active: 1, created_at: 400 },
  ];

  turso.all = async () => mockTursoGroups;

  // Count with search by username (after deduplication)
  const physCount = await getGroupsCount('PHYS_UZ');
  assert.strictEqual(physCount, 1, 'getGroupsCount should match username case-insensitively');

  // Count for Math Club should be 1 (deduplicated)
  const mathCount = await getGroupsCount('math');
  assert.strictEqual(mathCount, 1, 'getGroupsCount should deduplicate before filtering');

  // listGroups with negative page & search by groupId
  const byId = await listGroups(-3, 10, '10088888');
  assert.strictEqual(byId.length, 1, 'listGroups with page < 0 should clamp to page 0 and match groupId');
  assert.strictEqual(byId[0].title, 'History');

  // Drizzle fallback
  turso.all = async () => {
    throw new Error('Turso offline');
  };
  const mockDrizzleGroups = [
    { groupId: -10012345, title: 'Math Club', username: 'mathclub', addedBy: 1, isActive: true, createdAt: 200 },
    { groupId: -12345, title: 'Math Club', username: 'mathclub', addedBy: 1, isActive: true, createdAt: 100 },
    { groupId: -10099999, title: 'Physics Olympiad', username: 'phys_uz', addedBy: 2, isActive: true, createdAt: 300 },
  ];
  db.select = makeDrizzleSelectMock(mockDrizzleGroups);

  const dCount = await getGroupsCount('math');
  assert.strictEqual(dCount, 1);

  const dList = await listGroups(-1, 5, 'phys');
  assert.strictEqual(dList.length, 1);
  assert.strictEqual(dList[0].groupId, -10099999);

  console.log('✅ listGroups & getGroupsCount (search + page < 0 + deduplication) verified');
} finally {
  restoreAll();
}

// ==========================================
// 4. Protected Admin Endpoints Auth (FORBIDDEN)
// ==========================================
try {
  const unauthContexts = [
    {},
    { initData: { user: { id: 0 } } },
    { initData: { user: { id: 999999999 } } },
  ];

  for (const ctx of unauthContexts) {
    await assert.rejects(
      () => getAdminDashboard({}, ctx),
      (err) => err?.code === 'FORBIDDEN' && err?.message === 'Access denied',
      'getAdminDashboard must reject non-admin/guest with FORBIDDEN'
    );
    await assert.rejects(
      () => getAdminEntities({ type: 'users' }, ctx),
      (err) => err?.code === 'FORBIDDEN' && err?.message === 'Access denied',
      'getAdminEntities must reject non-admin/guest with FORBIDDEN'
    );
  }

  console.log('✅ get_admin_dashboard & get_admin_entities FORBIDDEN checks verified');
} finally {
  restoreAll();
}

// ==========================================
// 5. get_admin_dashboard (Admin success)
// ==========================================
try {
  CONFIG.TURSO.ENABLED = true;
  const adminId = CONFIG.ADMINS[0];
  const nowSec = Math.floor(Date.now() / 1000);

  turso.run = async () => ({ rowsAffected: 0 });
  db.update = () => ({ set: () => ({ where: () => ({ run: async () => ({}) }) }) });
  turso.get = async (sql) => {
    if (sql.includes('FROM users')) return { count: 42 };
    if (sql.includes('FROM quizzes')) return { count: 15 };
    if (sql.includes('FROM quiz_sessions')) return { count: 7 };
    if (sql.includes('FROM live_rooms')) return { count: 2 };
    return { count: 0 };
  };
  turso.all = async (sql) => {
    if (sql.includes('FROM "groups"') || sql.includes('FROM groups')) {
      return [{ group_id: -100111, title: 'G1', username: 'g1', added_by: 1, is_active: 1, created_at: nowSec }];
    }
    if (sql.includes('FROM users')) {
      return [{ createdAt: nowSec }];
    }
    if (sql.includes('FROM quiz_sessions')) {
      return [{ startedAt: nowSec }, { startedAt: nowSec }];
    }
    return [];
  };

  const res = await getAdminDashboard({}, { initData: { user: { id: adminId } } });
  assert.ok(res && typeof res === 'object', 'Dashboard response must be an object');
  assert.ok(res.stats && typeof res.stats === 'object', 'Dashboard must include stats');
  assert.strictEqual(res.stats.totalUsers, 42);
  assert.strictEqual(res.stats.activeGroups, 1);
  assert.ok(Array.isArray(res.weeklyTrends), 'Dashboard must include weeklyTrends array');
  assert.strictEqual(res.weeklyTrends.length, 7);

  console.log('✅ get_admin_dashboard admin success verified');
} finally {
  restoreAll();
}

// ==========================================
// 6. get_admin_entities (users & groups + search & pagination)
// ==========================================
try {
  CONFIG.TURSO.ENABLED = true;
  const adminId = CONFIG.ADMINS[0];

  turso.all = async (sql, params) => {
    if (sql.includes('FROM users')) {
      return [
        { telegramId: 101, firstName: 'Ali', lastName: 'V', username: 'ali', isBlocked: 0, createdAt: 1000 },
        { telegramId: 102, firstName: 'Alisher', lastName: 'K', username: 'alisher', isBlocked: 0, createdAt: 900 },
      ];
    }
    if (sql.includes('FROM "groups"') || sql.includes('FROM groups')) {
      return [
        { group_id: -1001, title: 'Math 1', username: 'math1', added_by: 1, is_active: 1, created_at: 100 },
        { group_id: -1002, title: 'Math 2', username: 'math2', added_by: 1, is_active: 1, created_at: 200 },
        { group_id: -1003, title: 'Math 3', username: 'math3', added_by: 1, is_active: 1, created_at: 300 },
      ];
    }
    return [];
  };
  turso.get = async () => ({ count: 5 });

  const usersRes = await getAdminEntities(
    { type: 'users', page: 0, pageSize: 2, search: '  ali  ' },
    { initData: { user: { id: adminId } } }
  );
  assert.strictEqual(usersRes.items.length, 2);
  assert.strictEqual(usersRes.total, 5);
  assert.strictEqual(usersRes.page, 0);
  assert.strictEqual(usersRes.pageSize, 2);
  assert.strictEqual(usersRes.hasMore, true);

  const groupsRes = await getAdminEntities(
    { type: 'groups', page: 1, pageSize: 2, search: 'math' },
    { initData: { user: { id: adminId } } }
  );
  assert.strictEqual(groupsRes.items.length, 1);
  assert.strictEqual(groupsRes.total, 3);
  assert.strictEqual(groupsRes.page, 1);
  assert.strictEqual(groupsRes.pageSize, 2);
  assert.strictEqual(groupsRes.hasMore, false);

  // Clamping page & pageSize bounds
  const clampedRes = await getAdminEntities(
    { type: 'users', page: -3, pageSize: 200 },
    { initData: { user: { id: adminId } } }
  );
  assert.strictEqual(clampedRes.page, 0);
  assert.strictEqual(clampedRes.pageSize, 50);

  console.log('✅ get_admin_entities (users & groups + search & pagination) verified');
} finally {
  restoreAll();
}

// ==========================================
// 7. get_initial_data isAdmin flag
// ==========================================
try {
  // Guest (!userId)
  const guestRes = await getInitialData({}, {});
  assert.strictEqual(guestRes.isAdmin, false, 'Guest must receive isAdmin: false');

  // Turso path: non-admin & admin
  CONFIG.TURSO.ENABLED = true;
  turso.get = async (sql) => {
    if (sql.includes('FROM users')) {
      return { telegram_id: 1, first_name: 'Test', last_name: null, username: 'test', lang: 'UZ' };
    }
    return { higher_count: 0 };
  };
  turso.all = async () => [];

  const nonAdminTurso = await getInitialData({}, { initData: { user: { id: 999999999, first_name: 'User' } } });
  assert.strictEqual(nonAdminTurso.isAdmin, false, 'Non-admin (Turso) must receive top-level isAdmin: false');
  assert.strictEqual(nonAdminTurso.user.isAdmin, false, 'Non-admin (Turso) must receive user.isAdmin: false');

  const adminId = CONFIG.ADMINS[0];
  const adminTurso = await getInitialData({}, { initData: { user: { id: adminId, first_name: 'Admin' } } });
  assert.strictEqual(adminTurso.isAdmin, true, 'Admin (Turso) must receive top-level isAdmin: true');
  assert.strictEqual(adminTurso.user.isAdmin, true, 'Admin (Turso) must receive user.isAdmin: true');

  // Drizzle fallback path
  CONFIG.TURSO.ENABLED = false;
  db.select = () => ({
    from: () => ({
      where: () => ({
        get: async () => ({ telegramId: adminId, firstName: 'Admin', lastName: null, username: 'admin', lang: 'UZ' }),
        orderBy: () => ({
          limit: () => ({
            all: async () => [],
          }),
        }),
        limit: () => ({
          all: async () => [],
        }),
      }),
    }),
  });
  db.$count = async () => 0;

  const nonAdminDrizzle = await getInitialData({}, { initData: { user: { id: 999999999, first_name: 'User' } } });
  assert.strictEqual(nonAdminDrizzle.isAdmin, false, 'Non-admin (Drizzle) must receive top-level isAdmin: false');
  assert.strictEqual(nonAdminDrizzle.user.isAdmin, false, 'Non-admin (Drizzle) must receive user.isAdmin: false');

  const adminDrizzle = await getInitialData({}, { initData: { user: { id: adminId, first_name: 'Admin' } } });
  assert.strictEqual(adminDrizzle.isAdmin, true, 'Admin (Drizzle) must receive top-level isAdmin: true');
  assert.strictEqual(adminDrizzle.user.isAdmin, true, 'Admin (Drizzle) must receive user.isAdmin: true');

  console.log('✅ get_initial_data isAdmin (guest, Turso, Drizzle) verified');
} finally {
  restoreAll();
}

// ==========================================
// 8. Admin Endpoints & i18n Keys (Task 3)
// ==========================================
assert.strictEqual(
  endpoints.EP_GET_ADMIN_DASHBOARD,
  'get_admin_dashboard',
  'endpoints.js must export EP_GET_ADMIN_DASHBOARD = "get_admin_dashboard"'
);
assert.strictEqual(
  endpoints.EP_GET_ADMIN_ENTITIES,
  'get_admin_entities',
  'endpoints.js must export EP_GET_ADMIN_ENTITIES = "get_admin_entities"'
);

const REQUIRED_ADMIN_I18N_KEYS = [
  'ADMIN_PANEL_TITLE',
  'ADMIN_PANEL_SUBTITLE',
  'ADMIN_OPEN_BTN',
  'ADMIN_TAB_STATS',
  'ADMIN_TAB_USERS',
  'ADMIN_TAB_GROUPS',
  'ADMIN_KPI_USERS',
  'ADMIN_KPI_TODAY',
  'ADMIN_KPI_GROUPS',
  'ADMIN_KPI_QUIZZES',
  'ADMIN_KPI_SESSIONS',
  'ADMIN_KPI_ACTIVE_NOW',
  'ADMIN_CHART_WEEKLY_TITLE',
  'ADMIN_CHART_NEW_USERS',
  'ADMIN_CHART_SESSIONS',
  'ADMIN_CHART_ACTIVE_DIST',
  'ADMIN_CHART_NO_ACTIVE',
  'ADMIN_DIST_BOT_PRIVATE',
  'ADMIN_DIST_BOT_GROUP',
  'ADMIN_DIST_WEBAPP_SOLO',
  'ADMIN_DIST_WEBAPP_LIVE',
  'ADMIN_SEARCH_USERS',
  'ADMIN_SEARCH_GROUPS',
  'ADMIN_EMPTY_USERS',
  'ADMIN_EMPTY_GROUPS',
  'ADMIN_ERR_LOAD',
  'ADMIN_BTN_RETRY',
  'ADMIN_BTN_PREV',
  'ADMIN_BTN_NEXT',
  'ADMIN_PAGE_INFO',
  'ADMIN_BLOCKED_BADGE',
  'ADMIN_NO_USERNAME',
];

for (const [lang, locale] of [
  ['uz', uzLocale],
  ['ru', ruLocale],
  ['en', enLocale],
]) {
  for (const key of REQUIRED_ADMIN_I18N_KEYS) {
    assert.strictEqual(
      typeof locale[key],
      'string',
      `${lang}.js must define ${key} as a string`
    );
    assert.ok(
      locale[key].trim().length > 0,
      `${lang}.js key ${key} must be non-empty`
    );
  }
}
console.log('✅ Admin endpoints & uz/ru/en i18n keys verified');

// ==========================================
// 9. Admin Chart Geometry & Distribution Utils (Task 4)
// ==========================================
{
  // Empty array safety
  const emptyGeom = buildTrendGeometry([]);
  assert.strictEqual(emptyGeom.maxVal, 1, 'Empty data must default maxVal to 1');
  assert.strictEqual(emptyGeom.points.length, 0);
  assert.strictEqual(emptyGeom.usersPolyline, '');
  assert.strictEqual(emptyGeom.sessionsPolyline, '');
  assert.strictEqual(emptyGeom.yTicks.length, 3);
  for (const tick of emptyGeom.yTicks) {
    assert.ok(Number.isFinite(tick.y), 'yTick.y must be finite');
  }

  // All-zero values -> no NaN
  const zeroData = [
    { dateKey: '2026-12-01', label: '01.12', newUsers: 0, sessions: 0 },
    { dateKey: '2026-12-02', label: '02.12', newUsers: 0, sessions: 0 },
    { dateKey: '2026-12-03', label: '03.12', newUsers: 0, sessions: 0 },
  ];
  const zeroGeom = buildTrendGeometry(zeroData);
  assert.strictEqual(zeroGeom.maxVal, 1, 'All-zero data must clamp maxVal to 1');
  assert.strictEqual(zeroGeom.points.length, 3);
  for (const pt of zeroGeom.points) {
    assert.ok(Number.isFinite(pt.x) && !Number.isNaN(pt.x), 'point x must not be NaN');
    assert.ok(Number.isFinite(pt.yUsers) && !Number.isNaN(pt.yUsers), 'point yUsers must not be NaN');
    assert.ok(Number.isFinite(pt.ySessions) && !Number.isNaN(pt.ySessions), 'point ySessions must not be NaN');
  }
  assert.ok(!zeroGeom.usersPolyline.includes('NaN'), 'usersPolyline must not contain NaN');
  assert.ok(!zeroGeom.sessionsPolyline.includes('NaN'), 'sessionsPolyline must not contain NaN');

  // Normal values
  const normalData = [
    { dateKey: '2026-12-01', label: '01.12', newUsers: 5, sessions: 10 },
    { dateKey: '2026-12-02', label: '02.12', newUsers: 10, sessions: 20 },
  ];
  const normalGeom = buildTrendGeometry(normalData, 320, 160, { top: 14, right: 12, bottom: 26, left: 28 });
  assert.strictEqual(normalGeom.maxVal, 20);
  assert.strictEqual(normalGeom.points[1].ySessions, 14, 'Max value point should sit at padding.top');
  assert.ok(normalGeom.points[0].yUsers > normalGeom.points[1].yUsers, 'Higher newUsers should have smaller SVG y');
  assert.strictEqual(normalGeom.yTicks[0].value, 0);
  assert.strictEqual(normalGeom.yTicks[1].value, 10);
  assert.strictEqual(normalGeom.yTicks[2].value, 20);

  // Distribution segments: zero active
  const zeroDist = computeDistributionSegments({
    botPrivateSessions: 0,
    botGroupSessions: 0,
    webappSoloSessions: 0,
    webappLiveSessions: 0,
  });
  assert.strictEqual(zeroDist.total, 0);
  assert.strictEqual(zeroDist.segments.length, 4);
  assert.ok(zeroDist.segments.every((s) => s.pct === 0 && s.count === 0));

  // Distribution segments: non-zero summing cleanly to 100
  const activeDist = computeDistributionSegments({
    botPrivateSessions: 1,
    botGroupSessions: 1,
    webappSoloSessions: 1,
    webappLiveSessions: 0,
  });
  assert.strictEqual(activeDist.total, 3);
  const pctSum = activeDist.segments.reduce((acc, s) => acc + s.pct, 0);
  assert.strictEqual(pctSum, 100, 'Distribution segment percentages must sum cleanly to 100');

  console.log('✅ Admin chart geometry & distribution utils verified');
}

console.log('\n🎉 ALL WEBAPP ADMIN PANEL TESTS PASSED!');

