// tgcloud/endpoints/get_admin_entities.js
import { EndpointError } from 'sdk';
import {
  isUserAdmin,
  listUsers,
  getUsersCount,
  getUserQuizzesForAdmin,
  getUserDetailForAdmin,
  getActiveSessionsByCategory,
} from '../lib/services/admin_service.js';
import {
  listGroups,
  getGroupsCount,
} from '../lib/services/group_service.js';
import { getSubscriptionStatus } from '../lib/services/subscription_service.js';

/**
 * Returns paginated, searchable users/groups or a specific user's quizzes for the admin panel.
 * Restricted to bot admins configured in CONFIG.ADMINS.
 */
export default async function (input, ctx) {
  const callerId = ctx?.initData?.user?.id ? Number(ctx.initData.user.id) : 0;
  if (!isUserAdmin(callerId)) {
    throw new EndpointError('Access denied', { code: 'FORBIDDEN' });
  }

  if (input?.type === 'active_sessions') {
    const items = await getActiveSessionsByCategory(input?.category);
    return {
      items,
      total: items.length,
      page: 0,
      pageSize: items.length,
      hasMore: false,
    };
  }

  if (input?.type === 'user_quizzes') {
    const targetUserId = Number(input?.userId);
    const [profile, items, subscription] = await Promise.all([
      getUserDetailForAdmin(targetUserId),
      getUserQuizzesForAdmin(targetUserId, 50),
      getSubscriptionStatus(targetUserId).catch(() => null),
    ]);
    return {
      profile: profile ? { ...profile, subscription } : profile,
      subscription,
      items,
      total: items.length,
      page: 0,
      pageSize: items.length,
      hasMore: false,
    };
  }

  const type = input?.type === 'groups' ? 'groups' : 'users';
  const page = Math.max(0, parseInt(input?.page, 10) || 0);
  const pageSize = Math.min(50, Math.max(1, parseInt(input?.pageSize, 10) || 20));
  const search = typeof input?.search === 'string' ? input.search.trim() : '';
  const sortBy = input?.sortBy === 'quizzes' ? 'quizzes' : 'recent';

  const [items, total] = type === 'groups'
    ? await Promise.all([listGroups(page, pageSize, search), getGroupsCount(search)])
    : await Promise.all([listUsers(page, pageSize, search, sortBy), getUsersCount(search)]);

  return {
    items,
    total,
    page,
    pageSize,
    hasMore: (page + 1) * pageSize < total,
  };
}
