// tests/test_admin_quiz_analytics.mjs
import assert from 'node:assert';
import {
  getBotStatistics,
  getAdminWeeklyTrends,
  getTopQuizCreators,
  getUserQuizzesForAdmin,
  listUsers,
} from '../tgcloud/lib/services/admin_service.js';
import { buildTrendGeometry } from '../src/components/admin/adminChartUtils.js';
import { CONFIG } from '../tgcloud/lib/constants/config.js';
import turso from '../tgcloud/lib/turso_client.js';

const origTursoEnabled = CONFIG.TURSO.ENABLED;
const origGet = turso.get;
const origAll = turso.all;

try {
  CONFIG.TURSO.ENABLED = true;

  // 1. getBotStatistics includes todayQuizzes
  turso.get = async (sql) => {
    if (sql.includes('FROM quizzes WHERE')) return { count: 4 };
    if (sql.includes('FROM quizzes')) return { count: 42 };
    if (sql.includes('FROM users WHERE created_at')) return { count: 3 };
    if (sql.includes('FROM users')) return { count: 100 };
    return { count: 1 };
  };
  turso.all = async () => [];
  const stats = await getBotStatistics();
  assert.strictEqual(stats.totalQuizzes, 42);
  assert.strictEqual(stats.todayQuizzes, 4);

  // 2. getAdminWeeklyTrends includes quizzes per day
  const nowSec = Math.floor(Date.now() / 1000);
  turso.all = async (sql) => {
    if (sql.includes('FROM quizzes')) return [{ createdAt: nowSec }, { createdAt: nowSec }];
    if (sql.includes('FROM users')) return [{ createdAt: nowSec }];
    if (sql.includes('FROM quiz_sessions')) return [{ startedAt: nowSec }];
    return [];
  };
  const trends = await getAdminWeeklyTrends(7);
  assert.strictEqual(trends.length, 7);
  assert.strictEqual(trends[trends.length - 1].quizzes, 2);
  assert.strictEqual(trends[trends.length - 1].newUsers, 1);

  // 3. buildTrendGeometry includes quizzesPolyline
  const geom = buildTrendGeometry(trends);
  assert.ok(geom.quizzesPolyline.length > 0);
  assert.strictEqual(geom.points[geom.points.length - 1].quizzes, 2);

  // 4. getTopQuizCreators & listUsers with quizCount & getUserQuizzesForAdmin
  let topCreatorSql = '';
  turso.all = async (sql) => {
    if (sql.includes('GROUP BY q.owner_id')) {
      topCreatorSql = sql;
      return [
        { telegramId: 111, firstName: 'Ali', lastName: null, username: 'ali', quizCount: 9, lastQuizAt: nowSec },
      ];
    }
    if (sql.includes('FROM quizzes q') && sql.includes('WHERE q.owner_id = ?')) {
      return [{ id: 10, title: 'Biologiya', questionCount: 50, createdAt: nowSec }];
    }
    if (sql.includes('FROM users u')) {
      return [
        { telegramId: 111, firstName: 'Ali', lastName: null, username: 'ali', isBlocked: 0, createdAt: nowSec, quizCount: 9 },
      ];
    }
    return [];
  };
  const top = await getTopQuizCreators(5);
  assert.strictEqual(top.length, 1);
  assert.strictEqual(top[0].quizCount, 9);
  assert.ok(topCreatorSql.includes('q.owner_id > 0'));

  const userQuizzes = await getUserQuizzesForAdmin(111);
  assert.strictEqual(userQuizzes.length, 1);
  assert.strictEqual(userQuizzes[0].title, 'Biologiya');

  const usersList = await listUsers(0, 20, '', 'quizzes');
  assert.strictEqual(usersList.length, 1);
  assert.strictEqual(usersList[0].quizCount, 9);
} finally {
  CONFIG.TURSO.ENABLED = origTursoEnabled;
  turso.get = origGet;
  turso.all = origAll;
}

console.log('test_admin_quiz_analytics.mjs PASSED');

