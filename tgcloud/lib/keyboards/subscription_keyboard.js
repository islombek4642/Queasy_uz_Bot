// tgcloud/lib/keyboards/subscription_keyboard.js
import { ACTIONS } from '../constants/actions.js';
import { getMessage } from '../constants/messages.js';

export function getSubscriptionKeyboard(lang = 'UZ') {
  return {
    inline_keyboard: [
      [{ text: getMessage('SUB_BTN_1D', lang), callback_data: `${ACTIONS.SUB_BUY_PREFIX}1` }],
      [{ text: getMessage('SUB_BTN_3D', lang), callback_data: `${ACTIONS.SUB_BUY_PREFIX}3` }],
      [{ text: getMessage('SUB_BTN_7D', lang), callback_data: `${ACTIONS.SUB_BUY_PREFIX}7` }],
      [{ text: getMessage('SUB_BTN_PROMO', lang), callback_data: ACTIONS.SUB_PROMO }],
      [{ text: getMessage('BTN_BACK', lang), callback_data: ACTIONS.BACK_TO_MENU }],
    ],
  };
}

export function getBillPaymentKeyboard(paymentUrl, billId, lang = 'UZ') {
  return {
    inline_keyboard: [
      [{ text: getMessage('SUB_BTN_PAY', lang), url: paymentUrl }],
      [{ text: getMessage('SUB_BTN_CHECK', lang), callback_data: `${ACTIONS.SUB_CHECK_PREFIX}${billId}` }],
      [{ text: getMessage('BTN_BACK', lang), callback_data: ACTIONS.SUB_OPEN }],
    ],
  };
}

