// tgcloud/endpoints/get_admin_dashboard.js
import { EndpointError } from 'sdk';
import {
  isUserAdmin,
  getBotStatistics,
  getAdminWeeklyTrends,
  getTopQuizCreators,
} from '../lib/services/admin_service.js';
import { getAdminSubscriptionOverview } from '../lib/services/subscription_service.js';

/**
 * Returns admin dashboard statistics, 7-day weekly trends, and top quiz creators.
 * Restricted to bot admins configured in CONFIG.ADMINS.
 */
export default async function (input, ctx) {
  const callerId = ctx?.initData?.user?.id ? Number(ctx.initData.user.id) : 0;
  if (!isUserAdmin(callerId)) {
    throw new EndpointError('Access denied', { code: 'FORBIDDEN' });
  }

  const [stats, weeklyTrends, topCreators, subOverview] = await Promise.all([
    getBotStatistics(),
    getAdminWeeklyTrends(7),
    getTopQuizCreators(5),
    getAdminSubscriptionOverview().catch(() => ({ activeProCount: 0, totalPaidCount: 0, totalRevenueUzs: 0 })),
  ]);

  return {
    stats,
    weeklyTrends,
    topCreators,
    subscriptionStats: {
      activeProCount: Number(subOverview?.activeProCount || 0),
      totalPaidCount: Number(subOverview?.totalPaidCount || 0),
      totalRevenueUzs: Number(subOverview?.totalRevenueUzs || 0),
    },
  };
}
