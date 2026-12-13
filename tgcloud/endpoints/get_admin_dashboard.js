// tgcloud/endpoints/get_admin_dashboard.js
import { EndpointError } from 'sdk';
import {
  isUserAdmin,
  getBotStatistics,
  getAdminWeeklyTrends,
  getTopQuizCreators,
} from '../lib/services/admin_service.js';

/**
 * Returns admin dashboard statistics, 7-day weekly trends, and top quiz creators.
 * Restricted to bot admins configured in CONFIG.ADMINS.
 */
export default async function (input, ctx) {
  const callerId = ctx?.initData?.user?.id ? Number(ctx.initData.user.id) : 0;
  if (!isUserAdmin(callerId)) {
    throw new EndpointError('Access denied', { code: 'FORBIDDEN' });
  }

  const [stats, weeklyTrends, topCreators] = await Promise.all([
    getBotStatistics(),
    getAdminWeeklyTrends(7),
    getTopQuizCreators(5),
  ]);

  return { stats, weeklyTrends, topCreators };
}
