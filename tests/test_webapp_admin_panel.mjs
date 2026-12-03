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

console.log('🧪 Testing WebApp Admin Panel Services (admin_service & group_service)...\n');

const origTursoAll = turso.all.bind(turso);
const origTursoGet = turso.get.bind(turso);
const origDbSelect = db.select.bind(db);
const origDbCount = db.$count.bind(db);
const origTursoEnabled = CONFIG.TURSO.ENABLED;

function restoreAll() {
  turso.all = origTursoAll;
  turso.get = origTursoGet;
  db.select = origDbSelect;
  db.$count = origDbCount;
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

console.log('\n🎉 ALL WEBAPP ADMIN PANEL TESTS PASSED!');

