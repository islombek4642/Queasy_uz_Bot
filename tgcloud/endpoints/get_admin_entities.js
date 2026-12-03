// tgcloud/endpoints/get_admin_entities.js
import { EndpointError } from 'sdk';
import {
  isUserAdmin,
  listUsers,
  getUsersCount,
} from '../lib/services/admin_service.js';
import {
  listGroups,
  getGroupsCount,
} from '../lib/services/group_service.js';

/**
 * Returns paginated, searchable users or groups for the admin panel.
 * Restricted to bot admins configured in CONFIG.ADMINS.
 */
export default async function (input, ctx) {
  const callerId = ctx?.initData?.user?.id ? Number(ctx.initData.user.id) : 0;
  if (!isUserAdmin(callerId)) {
    throw new EndpointError('Access denied', { code: 'FORBIDDEN' });
  }

  const type = input?.type === 'groups' ? 'groups' : 'users';
  const page = Math.max(0, parseInt(input?.page, 10) || 0);
  const pageSize = Math.min(50, Math.max(1, parseInt(input?.pageSize, 10) || 20));
  const search = typeof input?.search === 'string' ? input.search.trim() : '';

  const [items, total] = type === 'groups'
    ? await Promise.all([listGroups(page, pageSize, search), getGroupsCount(search)])
    : await Promise.all([listUsers(page, pageSize, search), getUsersCount(search)]);

  return {
    items,
    total,
    page,
    pageSize,
    hasMore: (page + 1) * pageSize < total,
  };
}
