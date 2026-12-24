// tgcloud/lib/services/tezcheck_service.js
// TezCheck Merchant API v1 integration (POST /bills, POST /bills/{bill}) with idempotency and atomic grant
import * as sdkModule from 'sdk';
import { CONFIG } from '../constants/config.js';
import turso from '../turso_client.js';
import {
  ensureSubscriptionSchema,
  formatSubscriptionTimeVars,
  getSettingValue,
  getSubscriptionStatus,
  getSubscriptionTiers,
  grantSubscription,
} from './subscription_service.js';
import { getMessage } from '../constants/messages.js';

const api = sdkModule.api || sdkModule.default?.api;
const sdkFetch = sdkModule.fetch || sdkModule.default?.fetch || globalThis.fetch;

function utf8Bytes(str) {
  if (typeof TextEncoder !== 'undefined') {
    return new TextEncoder().encode(String(str || ''));
  }
  const s = unescape(encodeURIComponent(String(str || '')));
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i += 1) out[i] = s.charCodeAt(i);
  return out;
}

function bytesToHex(bytes) {
  let out = '';
  for (let i = 0; i < bytes.length; i += 1) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

export function sha256BytesFallback(inputBytes) {
  const len = inputBytes.length;
  const bitLen = len * 8;
  const paddedLen = Math.ceil((len + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLen);
  padded.set(inputBytes);
  padded[len] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(paddedLen - 8, Math.floor(bitLen / 0x100000000), false);
  view.setUint32(paddedLen - 4, bitLen >>> 0, false);

  let h0 = 0x6a09e667, h1 = 0xbb67ae85, h2 = 0x3c6ef372, h3 = 0xa54ff53a;
  let h4 = 0x510e527f, h5 = 0x9b05688c, h6 = 0x1f83d9ab, h7 = 0x5be0cd19;
  const w = new Uint32Array(64);
  const rotr = (n, x) => (x >>> n) | (x << (32 - n));

  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i += 1) w[i] = view.getUint32(offset + i * 4, false);
    for (let i = 16; i < 64; i += 1) {
      const s0 = rotr(7, w[i - 15]) ^ rotr(18, w[i - 15]) ^ (w[i - 15] >>> 3);
      const s1 = rotr(17, w[i - 2]) ^ rotr(19, w[i - 2]) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }
    let a = h0, b = h1, c = h2, d = h3, e = h4, f = h5, g = h6, h = h7;
    for (let i = 0; i < 64; i += 1) {
      const S1 = rotr(6, e) ^ rotr(11, e) ^ rotr(25, e);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + SHA256_K[i] + w[i]) >>> 0;
      const S0 = rotr(2, a) ^ rotr(13, a) ^ rotr(22, a);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;
      h = g; g = f; f = e; e = (d + temp1) >>> 0;
      d = c; c = b; b = a; a = (temp1 + temp2) >>> 0;
    }
    h0 = (h0 + a) >>> 0; h1 = (h1 + b) >>> 0; h2 = (h2 + c) >>> 0; h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0; h5 = (h5 + f) >>> 0; h6 = (h6 + g) >>> 0; h7 = (h7 + h) >>> 0;
  }

  const out = new Uint8Array(32);
  const outView = new DataView(out.buffer);
  [h0, h1, h2, h3, h4, h5, h6, h7].forEach((val, idx) => outView.setUint32(idx * 4, val, false));
  return out;
}

export function hmacSha256HexFallback(secret, message) {
  let keyBytes = utf8Bytes(secret);
  if (keyBytes.length > 64) keyBytes = sha256BytesFallback(keyBytes);
  const blockKey = new Uint8Array(64);
  blockKey.set(keyBytes);
  const oPad = new Uint8Array(64);
  const iPad = new Uint8Array(64);
  for (let i = 0; i < 64; i += 1) {
    oPad[i] = blockKey[i] ^ 0x5c;
    iPad[i] = blockKey[i] ^ 0x36;
  }
  const msgBytes = utf8Bytes(message);
  const innerInput = new Uint8Array(64 + msgBytes.length);
  innerInput.set(iPad);
  innerInput.set(msgBytes, 64);
  const innerHash = sha256BytesFallback(innerInput);
  const outerInput = new Uint8Array(64 + 32);
  outerInput.set(oPad);
  outerInput.set(innerHash, 64);
  return bytesToHex(sha256BytesFallback(outerInput));
}

async function sha256Hex(text) {
  const bytes = utf8Bytes(text);
  if (globalThis.crypto?.subtle) {
    const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
    return bytesToHex(new Uint8Array(digest));
  }
  return bytesToHex(sha256BytesFallback(bytes));
}

async function hmacSha256Hex(secret, message) {
  if (globalThis.crypto?.subtle) {
    const key = await globalThis.crypto.subtle.importKey(
      'raw',
      utf8Bytes(secret),
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['sign']
    );
    const sig = await globalThis.crypto.subtle.sign('HMAC', key, utf8Bytes(message));
    return bytesToHex(new Uint8Array(sig));
  }
  return hmacSha256HexFallback(secret, message);
}

export async function buildTezCheckSignedHeaders({ apiKey, cashDeskCode, method = 'POST', url, bodyText = '', extraHeaders = {} }) {
  const timestamp = String(Math.floor(Date.now() / 1000));
  const pathWithQuery = String(url || '').replace(/^https?:\/\/[^/]+/, '') || '/';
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
     WHERE user_id = ? AND tier_days = ? AND amount_minor = ? AND status = 'pending' AND created_at > ? AND payment_url IS NOT NULL AND bill_id IS NOT NULL AND bill_id != '[object Object]'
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
  const safeReturnUrl =
    returnUrl && /^https:\/\/t\.me\/[a-zA-Z0-9_/?=&-]+$/.test(returnUrl) && returnUrl.length <= 200
      ? returnUrl
      : `https://t.me/${CONFIG.BOT.USERNAME}`;
  const body = {
    amount_minor: amountMinor,
    title: `Queasy Pro (${days} kun)`,
    description: `Cheksiz test yechish + ${aiQuota} ta AI test`,
    external_reference: externalRef,
    return_url: safeReturnUrl,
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
  const billObj = data?.bill && typeof data.bill === 'object' ? data.bill : null;
  const billId =
    billObj?.id ||
    billObj?.bill_id ||
    (typeof data?.bill === 'string' ? data.bill : null) ||
    data?.id ||
    data?.bill_id ||
    null;
  const paymentUrl = data?.payment_url || data?.checkout_url || billObj?.payment_url || null;

  if (!res.ok || !billId || !paymentUrl) {
    return {
      success: false,
      error: json?.message || json?.error || (res.ok ? 'MISSING_BILL_FIELDS' : `HTTP_${res.status}`),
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

function extractRequestSigned(obj) {
  if (!obj || typeof obj !== 'object') return false;
  if (typeof obj.request_signed === 'boolean') return obj.request_signed;
  for (const val of Object.values(obj)) {
    if (val && typeof val === 'object') {
      const found = extractRequestSigned(val);
      if (found) return true;
    }
  }
  return false;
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
    requestSigned: extractRequestSigned(data),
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
  const billObj = data?.bill && typeof data.bill === 'object' ? data.bill : data;
  const remoteState = String(billObj?.state || billObj?.status || data?.state || data?.status || '').toLowerCase();
  const unavailabilityReason = String(billObj?.unavailability_reason || data?.unavailability_reason || '').toLowerCase();
  const isPaidRemote = billObj?.paid === true || data?.paid === true || ['paid', 'succeeded', 'completed'].includes(remoteState);

  if (isPaidRemote) {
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

  const terminalReason = ['canceled', 'cancelled', 'expired', 'failed'].includes(unavailabilityReason)
    ? unavailabilityReason
    : ['canceled', 'cancelled', 'expired', 'failed'].includes(remoteState)
      ? remoteState
      : null;

  if (terminalReason) {
    await turso.run("UPDATE payment_bills SET status = ? WHERE id = ? AND status = 'pending'", [terminalReason, billRow.id]);
    return { success: false, status: terminalReason };
  }

  return { success: false, status: remoteState || 'pending' };
}

export async function pollPendingTezCheckBills(fetchImpl = sdkFetch) {
  if (!CONFIG.TURSO?.ENABLED) return { checked: 0, paid: 0 };
  await ensureSubscriptionSchema();
  const nowSec = Math.floor(Date.now() / 1000);
  const cutoff = nowSec - 24 * 3600;
  // Auto-expire stale unverified bills older than 24h or legacy broken '[object Object]' rows older than 20m
  await turso.run(
    "UPDATE payment_bills SET status = 'expired' WHERE status = 'pending' AND (created_at <= ? OR (bill_id = '[object Object]' AND created_at <= ?))",
    [cutoff, nowSec - 1200]
  );
  const rows = await turso.all(
    "SELECT id, bill_id as billId, user_id as userId, tier_days as tierDays, ai_quota as aiQuota FROM payment_bills WHERE status = 'pending' AND created_at > ? AND bill_id IS NOT NULL AND bill_id != '[object Object]' ORDER BY id DESC LIMIT 25",
    [cutoff]
  );
  let checked = 0;
  let paid = 0;
  for (const r of rows || []) {
    checked++;
    try {
      const v = await verifyTezCheckBill(r.id, fetchImpl);
      if (v.newlyPaid) {
        paid++;
        if (api && typeof api.sendMessage === 'function') {
          try {
            const uRow = await turso.get('SELECT lang FROM users WHERE telegram_id = ?', [Number(r.userId)]);
            const uLang = String(uRow?.lang || 'UZ').toUpperCase();
            const st = await getSubscriptionStatus(Number(r.userId));
            const tv = formatSubscriptionTimeVars(st, uLang);
            await api.sendMessage({
              chat_id: Number(r.userId),
              text: getMessage('SUB_ACTIVATED', uLang, { ...tv, ai: st.aiQuotaRemaining }),
              parse_mode: 'HTML',
            });
          } catch {}
        }
      }
    } catch {}
  }
  return { checked, paid };
}
