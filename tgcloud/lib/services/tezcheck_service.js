// tgcloud/lib/services/tezcheck_service.js
// TezCheck Merchant API v1 integration (POST /bills, POST /bills/{bill}) with idempotency and atomic grant
import * as sdkModule from 'sdk';
import { CONFIG } from '../constants/config.js';
import turso from '../turso_client.js';
import {
  ensureSubscriptionSchema,
  getSettingValue,
  getSubscriptionTiers,
  grantSubscription,
} from './subscription_service.js';

const api = sdkModule.api || sdkModule.default?.api;
const sdkFetch = sdkModule.fetch || sdkModule.default?.fetch || globalThis.fetch;

function toHex(buffer) {
  return Array.from(new Uint8Array(buffer))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

async function sha256Hex(text) {
  const data = new TextEncoder().encode(String(text || ''));
  const digest = await globalThis.crypto.subtle.digest('SHA-256', data);
  return toHex(digest);
}

async function hmacSha256Hex(secret, message) {
  const enc = new TextEncoder();
  const key = await globalThis.crypto.subtle.importKey(
    'raw',
    enc.encode(String(secret)),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await globalThis.crypto.subtle.sign('HMAC', key, enc.encode(String(message)));
  return toHex(sig);
}

export async function buildTezCheckSignedHeaders({ apiKey, cashDeskCode, method = 'POST', url, bodyText = '', extraHeaders = {} }) {
  const timestamp = String(Math.floor(Date.now() / 1000));
  const parsed = new URL(url);
  const pathWithQuery = `${parsed.pathname}${parsed.search}`;
  const bodyHash = await sha256Hex(bodyText);
  const stringToSign = `${timestamp}.${String(method).toUpperCase()}.${pathWithQuery}.${bodyHash}`;
  const signatureHex = await hmacSha256Hex(apiKey, stringToSign);

  return {
    Authorization: `Bearer ${apiKey}`,
    'X-Cash-Desk-Code': cashDeskCode,
    'X-TezCheck-Timestamp': timestamp,
    'X-TezCheck-Signature': `v1=${signatureHex}`,
    ...extraHeaders,
  };
}

export async function getTezCheckCredentials() {
  const apiKey = (await getSettingValue('tezcheck_api_key', '')) || CONFIG.TEZCHECK?.API_KEY || '';
  const cashDeskCode = (await getSettingValue('tezcheck_cash_desk_code', '')) || CONFIG.TEZCHECK?.CASH_DESK_CODE || '';
  return {
    apiKey: String(apiKey).trim(),
    cashDeskCode: String(cashDeskCode).trim(),
  };
}

export async function createTezCheckBill({ userId, tierDays, returnUrl = '' } = {}, fetchImpl = sdkFetch) {
  const uid = Number(userId || 0);
  const days = Number(tierDays || 0);
  if (!uid || ![1, 3, 7].includes(days)) {
    return { success: false, error: 'INVALID_TIER' };
  }

  await ensureSubscriptionSchema();
  const tiers = await getSubscriptionTiers();
  const tier = tiers[days];
  const amountMinor = Math.round(Number(tier.priceUzs) * 100);
  const aiQuota = Number(tier.aiQuota || 0);

  // Reuse recent pending bill (within 10 minutes) for same user & tier to avoid duplicate TezCheck bills
  const recentCutoff = Math.floor(Date.now() / 1000) - 600;
  const existingPending = await turso.get(
    `SELECT id, bill_id as billId, payment_url as paymentUrl, external_reference as externalReference, amount_minor as amountMinor
     FROM payment_bills
     WHERE user_id = ? AND tier_days = ? AND amount_minor = ? AND status = 'pending' AND created_at > ? AND payment_url IS NOT NULL
     ORDER BY id DESC LIMIT 1`,
    [uid, days, amountMinor, recentCutoff]
  );
  if (existingPending?.paymentUrl && existingPending?.billId) {
    return {
      success: true,
      reused: true,
      billRowId: Number(existingPending.id),
      billId: existingPending.billId,
      paymentUrl: existingPending.paymentUrl,
      externalReference: existingPending.externalReference,
      amountMinor: Number(existingPending.amountMinor),
      amountUzs: Math.round(Number(existingPending.amountMinor) / 100),
      tierDays: days,
      aiQuota,
    };
  }

  const { apiKey, cashDeskCode } = await getTezCheckCredentials();
  if (!apiKey || !cashDeskCode) {
    return { success: false, error: 'TEZCHECK_NOT_CONFIGURED' };
  }

  const nowTs = Date.now();
  const externalRef = `qz_${uid}_${days}d_${nowTs}`;
  const idempotencyKey = `idemp_${uid}_${days}d_${Math.floor(nowTs / 10000)}`;
  const body = {
    amount_minor: amountMinor,
    title: `Queasy Pro (${days} kun)`,
    description: `Cheksiz test yechish + ${aiQuota} ta AI test`,
    external_reference: externalRef,
    return_url: returnUrl || `https://t.me/${CONFIG.BOT.USERNAME}`,
  };

  const billsUrl = `${CONFIG.TEZCHECK.BASE_URL}/bills`;
  const bodyText = JSON.stringify(body);
  const headers = await buildTezCheckSignedHeaders({
    apiKey,
    cashDeskCode,
    method: 'POST',
    url: billsUrl,
    bodyText,
    extraHeaders: {
      'Idempotency-Key': idempotencyKey,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
  });

  const res = await fetchImpl(billsUrl, {
    method: 'POST',
    headers,
    body: bodyText,
  });

  const json = await res.json().catch(() => ({}));
  const data = json?.data || json;
  const billId = data?.id || data?.bill_id || null;
  const paymentUrl = data?.payment_url || null;

  if (!res.ok || !billId || !paymentUrl) {
    return {
      success: false,
      error: json?.message || json?.error || `HTTP_${res.status}`,
    };
  }

  const ins = await turso.run(
    `INSERT INTO payment_bills (user_id, tier_days, ai_quota, amount_minor, external_reference, bill_id, payment_url, status, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', unixepoch())`,
    [uid, days, aiQuota, amountMinor, externalRef, String(billId), String(paymentUrl)]
  );

  return {
    success: true,
    reused: false,
    billRowId: Number(ins?.lastInsertRowid || 0),
    billId: String(billId),
    paymentUrl: String(paymentUrl),
    externalReference: externalRef,
    amountMinor,
    amountUzs: Number(tier.priceUzs),
    tierDays: days,
    aiQuota,
  };
}

export async function verifyTezCheckMe(fetchImpl = sdkFetch) {
  const { apiKey, cashDeskCode } = await getTezCheckCredentials();
  if (!apiKey || !cashDeskCode) {
    return { success: false, error: 'TEZCHECK_NOT_CONFIGURED' };
  }
  const meUrl = `${CONFIG.TEZCHECK.BASE_URL}/me`;
  const headers = await buildTezCheckSignedHeaders({
    apiKey,
    cashDeskCode,
    method: 'GET',
    url: meUrl,
    bodyText: '',
    extraHeaders: { Accept: 'application/json' },
  });
  const res = await fetchImpl(meUrl, { method: 'GET', headers });
  const json = await res.json().catch(() => ({}));
  const data = json?.data || json;
  return {
    success: res.ok,
    status: res.status,
    requestSigned: Boolean(data?.request_signed),
    error: res.ok ? null : (json?.message || json?.error || `HTTP_${res.status}`),
  };
}

export async function verifyTezCheckBill(billIdOrRowId, fetchImpl = sdkFetch) {
  await ensureSubscriptionSchema();
  const billRow = await turso.get(
    'SELECT * FROM payment_bills WHERE bill_id = ? OR id = ? LIMIT 1',
    [String(billIdOrRowId), Number(billIdOrRowId) || 0]
  );
  if (!billRow) {
    return { success: false, status: 'not_found' };
  }
  if (billRow.status === 'paid') {
    return {
      success: true,
      alreadyPaid: true,
      status: 'paid',
      userId: Number(billRow.user_id),
      tierDays: Number(billRow.tier_days),
      aiQuota: Number(billRow.ai_quota),
    };
  }

  const { apiKey, cashDeskCode } = await getTezCheckCredentials();
  if (!apiKey || !cashDeskCode || !billRow.bill_id) {
    return { success: false, status: billRow.status, error: 'TEZCHECK_NOT_CONFIGURED' };
  }

  const checkUrl = `${CONFIG.TEZCHECK.BASE_URL}/bills/${encodeURIComponent(billRow.bill_id)}`;
  const checkHeaders = await buildTezCheckSignedHeaders({
    apiKey,
    cashDeskCode,
    method: 'POST',
    url: checkUrl,
    bodyText: '',
    extraHeaders: {
      Accept: 'application/json',
    },
  });

  const res = await fetchImpl(checkUrl, {
    method: 'POST',
    headers: checkHeaders,
  });
  const json = await res.json().catch(() => ({}));
  const data = json?.data || json;
  const remoteState = String(data?.state || data?.status || '').toLowerCase();

  if (['paid', 'succeeded', 'completed'].includes(remoteState)) {
    const upd = await turso.run(
      "UPDATE payment_bills SET status = 'paid', paid_at = unixepoch() WHERE id = ? AND status = 'pending'",
      [billRow.id]
    );
    if (Number(upd?.rowsAffected || 0) === 1) {
      const granted = await grantSubscription(billRow.user_id, billRow.tier_days, billRow.ai_quota);
      return {
        success: true,
        newlyPaid: true,
        status: 'paid',
        userId: Number(billRow.user_id),
        tierDays: Number(billRow.tier_days),
        aiQuota: Number(billRow.ai_quota),
        expiresAt: granted?.expiresAt || 0,
        aiQuotaRemaining: granted?.aiQuotaRemaining || 0,
      };
    }
    return { success: true, alreadyPaid: true, status: 'paid', userId: Number(billRow.user_id) };
  }

  if (['canceled', 'cancelled', 'expired', 'failed'].includes(remoteState)) {
    await turso.run("UPDATE payment_bills SET status = ? WHERE id = ? AND status = 'pending'", [remoteState, billRow.id]);
    return { success: false, status: remoteState };
  }

  return { success: false, status: remoteState || 'pending' };
}

export async function pollPendingTezCheckBills(fetchImpl = sdkFetch) {
  if (!CONFIG.TURSO?.ENABLED) return { checked: 0, paid: 0 };
  await ensureSubscriptionSchema();
  const cutoff = Math.floor(Date.now() / 1000) - 24 * 3600;
  const rows = await turso.all(
    "SELECT id, bill_id as billId, user_id as userId, tier_days as tierDays, ai_quota as aiQuota FROM payment_bills WHERE status = 'pending' AND created_at > ? ORDER BY id DESC LIMIT 25",
    [cutoff]
  );
  let checked = 0;
  let paid = 0;
  for (const r of rows || []) {
    checked++;
    try {
      const v = await verifyTezCheckBill(r.billId, fetchImpl);
      if (v.newlyPaid) {
        paid++;
        if (api && typeof api.sendMessage === 'function') {
          try {
            await api.sendMessage({
              chat_id: Number(r.userId),
              text: `✅ <b>To'lov tasdiqlandi!</b>\n\n🌟 <b>Queasy Pro</b> (${r.tierDays} kun + ${r.aiQuota} ta AI test) faollashtirildi.`,
              parse_mode: 'HTML',
            });
          } catch {}
        }
      }
    } catch {}
  }
  return { checked, paid };
}
