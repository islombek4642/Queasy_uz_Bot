// tgcloud/endpoints/subscription.js
import * as sdkModule from 'sdk';
const api = sdkModule.api || sdkModule.default?.api;
import { CONFIG } from '../lib/constants/config.js';
import { isUserAdmin } from '../lib/services/admin_service.js';
import {
  getSubscriptionStatus,
  getSubscriptionTiers,
  getRolloutMode,
  setRolloutMode,
  getSettingValue,
  setSettingValue,
  createPromoCode,
  listPromoCodes,
  deactivatePromoCode,
  togglePromoCode,
  deletePromoCode,
  redeemPromoCode,
  grantSubscription,
  revokeSubscription,
  getAdminSubscriptionOverview,
  findUsersForSubscriptionAdmin,
} from '../lib/services/subscription_service.js';
import {
  createTezCheckBill,
  verifyTezCheckBill,
  verifyTezCheckMe,
} from '../lib/services/tezcheck_service.js';

export default async function (input, ctx) {
  const userId = ctx?.initData?.user?.id ? Number(ctx.initData.user.id) : 0;
  if (!userId) {
    return { success: false, error: 'UNAUTHORIZED' };
  }

  const action = String(input?.action || 'status').trim();

  try {
    switch (action) {
      case 'status': {
        const status = await getSubscriptionStatus(userId);
        return {
          success: true,
          status,
          tiers: getSubscriptionTiers(),
        };
      }

      case 'create_bill': {
        const tierDays = Number(input?.tierDays || 0);
        const returnUrl = input?.returnUrl ? String(input.returnUrl) : '';
        const bill = await createTezCheckBill({ userId, tierDays, returnUrl });
        if (!bill.success) {
          return { success: false, error: bill.error || 'BILL_CREATE_FAILED' };
        }
        return {
          success: true,
          billId: bill.billId,
          paymentUrl: bill.paymentUrl,
          amountUzs: bill.amountUzs,
          tierDays: bill.tierDays,
          reused: Boolean(bill.reused),
        };
      }

      case 'check_bill': {
        const billId = String(input?.billId || '').trim();
        if (!billId) {
          return { success: false, error: 'BILL_ID_REQUIRED' };
        }
        const check = await verifyTezCheckBill(billId);
        const status = await getSubscriptionStatus(userId);
        return {
          success: Boolean(check?.success),
          paid: Boolean(check?.paid),
          alreadyProcessed: Boolean(check?.alreadyProcessed),
          billStatus: check?.status || 'pending',
          error: check?.error || null,
          status,
        };
      }

      case 'redeem_promo': {
        const code = String(input?.code || '').trim();
        const res = await redeemPromoCode(userId, code);
        const status = await getSubscriptionStatus(userId);
        return {
          ...res,
          status,
        };
      }

      case 'admin_get_config': {
        if (!isUserAdmin(userId)) {
          return { success: false, error: 'FORBIDDEN' };
        }
        const rolloutMode = await getRolloutMode();
        const dbKey = await getSettingValue('tezcheck_api_key', '');
        const hasTezCheckKey = Boolean((dbKey && dbKey.trim()) || CONFIG.TEZCHECK?.API_KEY);
        return {
          success: true,
          rolloutMode,
          hasTezCheckKey,
        };
      }

      case 'admin_set_rollout': {
        if (!isUserAdmin(userId)) {
          return { success: false, error: 'FORBIDDEN' };
        }
        const mode = String(input?.mode || '').trim();
        const updated = await setRolloutMode(mode);
        return {
          success: true,
          rolloutMode: updated,
        };
      }

      case 'admin_set_tezcheck_key': {
        if (!isUserAdmin(userId)) {
          return { success: false, error: 'FORBIDDEN' };
        }
        const apiKey = String(input?.apiKey || '').trim();
        await setSettingValue('tezcheck_api_key', apiKey);
        return {
          success: true,
          hasTezCheckKey: Boolean(apiKey || CONFIG.TEZCHECK?.API_KEY),
        };
      }

      case 'admin_test_tezcheck': {
        if (!isUserAdmin(userId)) {
          return { success: false, error: 'FORBIDDEN' };
        }
        return await verifyTezCheckMe();
      }

      case 'admin_list_promos': {
        if (!isUserAdmin(userId)) {
          return { success: false, error: 'FORBIDDEN' };
        }
        const promos = await listPromoCodes();
        return {
          success: true,
          promos,
        };
      }

      case 'admin_create_promo': {
        if (!isUserAdmin(userId)) {
          return { success: false, error: 'FORBIDDEN' };
        }
        const promo = await createPromoCode({
          code: input?.code,
          days: input?.days,
          aiQuota: input?.aiQuota,
          maxUses: input?.maxUses,
          expiresInDays: input?.expiresInDays,
        });
        return {
          success: true,
          promo,
        };
      }

      case 'admin_deactivate_promo': {
        if (!isUserAdmin(userId)) {
          return { success: false, error: 'FORBIDDEN' };
        }
        const code = String(input?.code || '').trim();
        await deactivatePromoCode(code);
        return {
          success: true,
        };
      }

      case 'admin_toggle_promo': {
        if (!isUserAdmin(userId)) {
          return { success: false, error: 'FORBIDDEN' };
        }
        const code = String(input?.code || '').trim();
        await togglePromoCode(code, Boolean(input?.isActive));
        return { success: true };
      }

      case 'admin_delete_promo': {
        if (!isUserAdmin(userId)) {
          return { success: false, error: 'FORBIDDEN' };
        }
        const code = String(input?.code || '').trim();
        await deletePromoCode(code);
        return { success: true };
      }

      case 'admin_overview': {
        if (!isUserAdmin(userId)) {
          return { success: false, error: 'FORBIDDEN' };
        }
        const overview = await getAdminSubscriptionOverview();
        return { success: true, ...overview };
      }

      case 'admin_lookup_user': {
        if (!isUserAdmin(userId)) {
          return { success: false, error: 'FORBIDDEN' };
        }
        const users = await findUsersForSubscriptionAdmin(input?.query);
        return { success: true, users };
      }

      case 'admin_grant_sub': {
        if (!isUserAdmin(userId)) {
          return { success: false, error: 'FORBIDDEN' };
        }
        const targetId = Number(input?.telegramId || 0);
        const days = Math.max(1, Number(input?.days || 1));
        const aiQuota = Math.max(0, Number(input?.aiQuota || 0));
        if (!targetId) return { success: false, error: 'INVALID_USER_ID' };
        const granted = await grantSubscription(targetId, days, aiQuota);
        let notified = false;
        if (api && typeof api.sendMessage === 'function' && granted?.expiresAt) {
          const fmtTashkent = (unixSec) => {
            if (!unixSec) return '-';
            const d = new Date((Number(unixSec) + 5 * 3600) * 1000);
            const pad = (n) => String(n).padStart(2, '0');
            return `${pad(d.getUTCDate())}.${pad(d.getUTCMonth() + 1)}.${d.getUTCFullYear()} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
          };
          try {
            await api.sendMessage({
              chat_id: targetId,
              text:
                `👑 <b>Queasy Pro faollashtirildi!</b>\n\n` +
                `🎁 Admin tomonidan <b>+${days} kun</b>` +
                (aiQuota > 0 ? ` va <b>+${aiQuota} ta AI test</b>` : '') +
                ` berildi.\n` +
                `🟢 Olingan: <b>${fmtTashkent(granted.startedAt)}</b>\n` +
                `📅 Tugash vaqti: <b>${fmtTashkent(granted.expiresAt)}</b>\n` +
                `🤖 Jami AI limit: <b>${granted.aiQuotaRemaining} ta</b>`,
              parse_mode: 'HTML',
            });
            notified = true;
          } catch {}
        }
        const [users, overview] = await Promise.all([
          findUsersForSubscriptionAdmin(String(targetId)),
          getAdminSubscriptionOverview(),
        ]);
        return { success: true, granted, notified, user: users[0] || null, overview };
      }

      case 'admin_revoke_sub': {
        if (!isUserAdmin(userId)) {
          return { success: false, error: 'FORBIDDEN' };
        }
        const targetId = Number(input?.telegramId || 0);
        if (!targetId) return { success: false, error: 'INVALID_USER_ID' };
        await revokeSubscription(targetId);
        const [users, overview] = await Promise.all([
          findUsersForSubscriptionAdmin(String(targetId)),
          getAdminSubscriptionOverview(),
        ]);
        return { success: true, user: users[0] || null, overview };
      }

      default:
        return { success: false, error: 'UNKNOWN_ACTION' };
    }
  } catch (err) {
    console.error('[endpoints/subscription] Error:', err);
    return { success: false, error: err?.message || 'INTERNAL_ERROR' };
  }
}

