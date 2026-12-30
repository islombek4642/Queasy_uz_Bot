// tgcloud/tasks/cleanupStaleRooms.js
// Scheduled daily task (03:00 Tashkent / 22:00 UTC) to close abandoned live rooms
// and prune stale bot_settings cache/room entries.
import { db } from 'sdk';
import { and, inArray, lt, sql } from 'sdk/db';
import { liveRooms, botSettings, quizSessions, groupAnswers } from '../schema.js';
import { CONFIG } from '../lib/constants/config.js';
import turso from '../lib/turso_client.js';
import { pruneExpiredDraftBatchJobs } from '../lib/services/ai_batch_service.js';

export default async function (_input, _ctx) {
  const nowSec = Math.floor(Date.now() / 1000);
  const staleCutoff = nowSec - 6 * 3600; // 6 hours

  let closedRooms = 0;

  if (CONFIG.TURSO?.ENABLED) {
    try {
      const res = await turso.run(
        `UPDATE live_rooms
         SET status = 'cancelled'
         WHERE status IN ('waiting', 'active') AND created_at < ?`,
        [staleCutoff]
      );
      closedRooms = Number(res?.rowsAffected || 0);

      // Remove stale room_cfg / room_game / live_ready entries for rooms older than 24h or non-active
      const oldCutoff = nowSec - 24 * 3600;
      await turso.run(
        `DELETE FROM bot_settings
         WHERE (key LIKE 'live_room_cfg:%' OR key LIKE 'live_room_game:%' OR key LIKE 'live_ready:%')
           AND NOT EXISTS (
             SELECT 1 FROM live_rooms lr
             WHERE lr.status IN ('waiting', 'active')
               AND lr.created_at >= ?
               AND (
                 bot_settings.key = ('live_room_cfg:' || lr.room_code)
                 OR bot_settings.key = ('live_room_game:' || lr.room_code)
                 OR bot_settings.key LIKE ('live_ready:' || lr.room_code || ':%')
               )
           )`,
        [oldCutoff]
      );
      // Purge group_answers and heavy selected_questions_json for inactive sessions older than 14 days
      const sessionCutoff = nowSec - 14 * 24 * 3600;
      await turso.run(
        `DELETE FROM group_answers
         WHERE session_id IN (
           SELECT id FROM quiz_sessions WHERE is_active = 0 AND started_at < ?
         )`,
        [sessionCutoff]
      );
      await turso.run(
        `UPDATE quiz_sessions
         SET selected_questions_json = '[]'
         WHERE is_active = 0 AND started_at < ? AND selected_questions_json != '[]'`,
        [sessionCutoff]
      );
      await turso.run(
        'CREATE INDEX IF NOT EXISTS idx_group_answers_lookup ON group_answers (session_id, question_index, user_id)'
      );
      await pruneExpiredDraftBatchJobs(24 * 3600).catch(() => 0);
    } catch (err) {
      console.warn('[cleanupStaleRooms] Turso cleanup warning:', err?.message || err);
    }
  }

  try {
    await db
      .update(liveRooms)
      .set({ status: 'cancelled' })
      .where(and(inArray(liveRooms.status, ['waiting', 'active']), lt(liveRooms.createdAt, new Date(staleCutoff * 1000))))
      .run();
  } catch (err) {
    console.warn('[cleanupStaleRooms] Local db cleanup warning:', err?.message || err);
  }

  console.info('[cleanupStaleRooms] completed', { closedRooms, nowSec });
}

