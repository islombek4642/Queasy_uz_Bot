import { db } from 'sdk';
import { sql } from 'sdk/db';
import turso from '../lib/turso_client.js';

export default async function (input, ctx) {
  const status = { ok: true, timestamp: Math.floor(Date.now() / 1000), turso: false, recentLogs: [] };
  try {
    const tRes = await turso.get('SELECT count(*) as count FROM quizzes');
    status.turso = true;
    status.totalQuizzes = tRes?.count;
  } catch (err) {
    status.tursoError = err.message;
  }
  try {
    const rows = await db.all(sql`SELECT * FROM app_logs ORDER BY id DESC LIMIT 5`);
    status.recentLogs = rows || [];
    const counts = {};
    for (const tbl of ['quiz_sessions', 'quizzes', 'questions', 'group_answers', 'user_mistakes', 'app_logs', 'users', 'categories']) {
      try {
        const c = await db.get(sql.raw(`SELECT count(*) as c FROM ${tbl}`));
        counts[tbl] = c?.c ?? 0;
      } catch {}
    }
    const inactiveSessions = await db.get(sql`SELECT count(*) as c, coalesce(sum(length(selected_questions_json)),0) as bytes FROM quiz_sessions WHERE is_active = 0`);
    status.dbCounts = counts;
    status.inactiveSessions = inactiveSessions;
  } catch (err) {
    status.logsError = err.message;
  }
  return status;
}















