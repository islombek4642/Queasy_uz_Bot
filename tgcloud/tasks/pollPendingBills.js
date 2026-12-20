// tgcloud/tasks/pollPendingBills.js
// Scheduled every 2 minutes to verify pending TezCheck bills and activate paid subscriptions.
import { pollPendingTezCheckBills } from '../lib/services/tezcheck_service.js';

export default async function (_input, _ctx) {
  return await pollPendingTezCheckBills();
}

