// tgcloud/lib/services/group_service.js
// Connected groups registry and monitoring

import { db } from 'sdk';
import { eq, desc } from 'sdk/db';
import { groups } from '../../schema.js';
import { CONFIG } from '../constants/config.js';
import turso from '../turso_client.js';

export async function upsertGroup(groupId, title, username = null, addedBy = null) {
  if (!groupId) return;
  const numId = Number(groupId);
  const numAddedBy = addedBy ? Number(addedBy) : null;

  if (CONFIG.TURSO?.ENABLED) {
    try {
      await turso.run(
        'INSERT INTO "groups" (group_id, title, username, added_by, is_active, created_at) VALUES (?, ?, ?, ?, 1, unixepoch()) ON CONFLICT(group_id) DO UPDATE SET title = excluded.title, username = excluded.username, is_active = 1, added_by = COALESCE("groups".added_by, excluded.added_by)',
        [numId, title, username, numAddedBy]
      );
      return;
    } catch (err) {
      console.warn('[group_service] Turso upsertGroup fallback to local db:', err.message);
    }
  }

  const existing = await db
    .select()
    .from(groups)
    .where(eq(groups.groupId, numId))
    .get();

  if (existing) {
    await db
      .update(groups)
      .set({
        title,
        username,
        isActive: true,
      })
      .where(eq(groups.groupId, numId))
      .run();
  } else {
    await db
      .insert(groups)
      .values({
        groupId: numId,
        title,
        username,
        addedBy: numAddedBy,
        isActive: true,
      })
      .run();
  }

  // Telegram converts a basic group into a supergroup when the bot is promoted to admin.
  // Supergroup IDs start with '-100'. When a supergroup is upserted, deactivate any older
  // basic group duplicate that shares the same title or migrated ID suffix.
  const idStr = String(numId);
  if (idStr.startsWith('-100')) {
    const allActive = await db
      .select()
      .from(groups)
      .where(eq(groups.isActive, true))
      .all();

    const expectedOldId = '-' + idStr.slice(4);
    for (const g of allActive) {
      const gIdStr = String(g.groupId);
      if (!gIdStr.startsWith('-100')) {
        if (g.title === title || gIdStr === expectedOldId) {
          await db
            .update(groups)
            .set({ isActive: false })
            .where(eq(groups.groupId, g.groupId))
            .run();
        }
      }
    }
  }
}

export async function getGroup(groupId) {
  if (!groupId) return null;
  const numId = Number(groupId);

  if (CONFIG.TURSO?.ENABLED) {
    try {
      const g = await turso.get('SELECT * FROM "groups" WHERE group_id = ?', [numId]);
      if (g) {
        return {
          groupId: Number(g.group_id),
          title: g.title,
          username: g.username,
          addedBy: g.added_by ? Number(g.added_by) : null,
          isActive: Boolean(g.is_active),
          createdAt: g.created_at,
        };
      }
      return null;
    } catch (err) {
      console.warn('[group_service] Turso getGroup fallback to local db:', err.message);
    }
  }

  return await db
    .select()
    .from(groups)
    .where(eq(groups.groupId, numId))
    .get();
}

export async function deactivateGroup(groupId) {
  if (!groupId) return;
  const numId = Number(groupId);

  if (CONFIG.TURSO?.ENABLED) {
    try {
      await turso.run('UPDATE "groups" SET is_active = 0 WHERE group_id = ?', [numId]);
      return;
    } catch (err) {
      console.warn('[group_service] Turso deactivateGroup fallback to local db:', err.message);
    }
  }

  await db
    .update(groups)
    .set({ isActive: false })
    .where(eq(groups.groupId, numId))
    .run();
}

/**
 * Helper to deduplicate active groups so that basic groups upgraded to supergroups
 * never show up twice in the listing even if historical rows remain.
 */
function deduplicateGroups(allActiveList) {
  const supergroupTitles = new Set();
  const supergroupIdSuffixes = new Set();

  for (const g of allActiveList) {
    const s = String(g.groupId);
    if (s.startsWith('-100')) {
      supergroupTitles.add(g.title);
      supergroupIdSuffixes.add('-' + s.slice(4));
    }
  }

  const seenGroupIds = new Set();
  return allActiveList.filter((g) => {
    const s = String(g.groupId);
    if (seenGroupIds.has(s)) return false;
    if (!s.startsWith('-100')) {
      if (supergroupTitles.has(g.title) || supergroupIdSuffixes.has(s)) {
        return false;
      }
    }
    seenGroupIds.add(s);
    return true;
  });
}

/**
 * Filters a list of group objects by title, username, or groupId (case-insensitive).
 */
export function filterGroupsBySearch(list, search) {
  const trimmed = String(search || '').trim();
  if (!trimmed) return list;
  const needle = trimmed.toLowerCase();
  return list.filter((g) => (
    (g.title || '').toLowerCase().includes(needle) ||
    (g.username || '').toLowerCase().includes(needle) ||
    String(g.groupId ?? '').toLowerCase().includes(needle)
  ));
}

export async function getGroupsCount(search = '') {
  if (CONFIG.TURSO?.ENABLED) {
    try {
      const allActive = await turso.all('SELECT group_id, title, username FROM "groups" WHERE is_active = 1');
      const deduplicated = deduplicateGroups(
        (allActive || []).map((g) => ({ groupId: g.group_id, title: g.title, username: g.username }))
      );
      return filterGroupsBySearch(deduplicated, search).length;
    } catch (err) {
      console.warn('[group_service] Turso getGroupsCount fallback to local db:', err.message);
    }
  }

  const allActive = await db
    .select()
    .from(groups)
    .where(eq(groups.isActive, true))
    .all();

  const deduplicated = deduplicateGroups(allActive);
  return filterGroupsBySearch(deduplicated, search).length;
}

export async function listGroups(page = 0, pageSize = CONFIG.PAGINATION.GROUPS || 20, search = '') {
  const safePage = Math.max(0, Number(page) || 0);
  const actualPageSize = pageSize > 0 ? pageSize : 20;
  const offset = safePage * actualPageSize;

  if (CONFIG.TURSO?.ENABLED) {
    try {
      const allActive = await turso.all('SELECT group_id, title, username, added_by, is_active, created_at FROM "groups" WHERE is_active = 1 ORDER BY created_at DESC');
      const formatted = (allActive || []).map(g => ({
        groupId: Number(g.group_id),
        title: g.title,
        username: g.username,
        addedBy: g.added_by ? Number(g.added_by) : null,
        isActive: Boolean(g.is_active),
        createdAt: g.created_at,
      }));
      const filtered = filterGroupsBySearch(deduplicateGroups(formatted), search);
      return filtered.slice(offset, offset + actualPageSize);
    } catch (err) {
      console.warn('[group_service] Turso listGroups fallback to local db:', err.message);
    }
  }

  const allActive = await db
    .select()
    .from(groups)
    .where(eq(groups.isActive, true))
    .orderBy(desc(groups.createdAt))
    .all();

  const filtered = filterGroupsBySearch(deduplicateGroups(allActive), search);
  return filtered.slice(offset, offset + actualPageSize);
}

export async function listUserGroups(userId, recentLimit = 50) {
  const uid = Number(userId);
  let ownedRows = [];

  if (uid > 0 && CONFIG.TURSO?.ENABLED) {
    try {
      const rows = await turso.all(
        'SELECT group_id, title, username, added_by, is_active, created_at FROM "groups" WHERE is_active = 1 AND added_by = ? ORDER BY created_at DESC',
        [uid]
      );
      ownedRows = (rows || []).map((g) => ({
        groupId: Number(g.group_id),
        title: g.title,
        username: g.username,
        addedBy: g.added_by ? Number(g.added_by) : null,
        isActive: Boolean(g.is_active),
        createdAt: g.created_at,
      }));
    } catch (err) {
      console.warn('[group_service] Turso listUserGroups fallback:', err.message);
    }
  }

  if (uid > 0 && ownedRows.length === 0) {
    try {
      ownedRows = await db
        .select()
        .from(groups)
        .where(and(eq(groups.isActive, true), eq(groups.addedBy, uid)))
        .orderBy(desc(groups.createdAt))
        .all();
    } catch {}
  }

  const recentRows = await listGroups(0, recentLimit);
  return deduplicateGroups([...ownedRows, ...recentRows]);
}

export default {
  upsertGroup,
  deactivateGroup,
  getGroup,
  getGroupsCount,
  listGroups,
  listUserGroups,
  filterGroupsBySearch,
};

