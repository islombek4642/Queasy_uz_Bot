// tgcloud/endpoints/get_user_avatar.js
import { api } from 'sdk';

function bytesToBase64(bytes) {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  let result = '';
  const len = bytes.length;
  for (let i = 0; i < len; i += 3) {
    const b0 = bytes[i];
    const b1 = i + 1 < len ? bytes[i + 1] : 0;
    const b2 = i + 2 < len ? bytes[i + 2] : 0;
    result += chars[b0 >> 2];
    result += chars[((b0 & 3) << 4) | (b1 >> 4)];
    result += i + 1 < len ? chars[((b1 & 15) << 2) | (b2 >> 6)] : '=';
    result += i + 2 < len ? chars[b2 & 63] : '=';
  }
  return result;
}

export default async function (input) {
  const uid = Number(input?.userId);
  if (!Number.isInteger(uid) || uid <= 0) {
    return { success: false, dataUrl: null };
  }

  try {
    const photosRes = await api.getUserProfilePhotos({ user_id: uid, limit: 1 });
    const sizes = photosRes?.photos?.[0];
    if (!Array.isArray(sizes) || sizes.length === 0) {
      return { success: false, dataUrl: null };
    }

    // Pick medium size (index 1 = ~320px, fallback to index 0 = ~160px)
    const chosen = sizes[1] || sizes[0];
    if (!chosen?.file_id) {
      return { success: false, dataUrl: null };
    }

    const bytes = await api.getFileContent(chosen.file_id);
    if (!bytes || bytes.length === 0) {
      return { success: false, dataUrl: null };
    }

    let mime = 'image/jpeg';
    if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
      mime = 'image/png';
    } else if (bytes.length >= 4 && bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46) {
      mime = 'image/webp';
    }

    const b64 = bytesToBase64(bytes);
    return { success: true, dataUrl: `data:${mime};base64,${b64}` };
  } catch (err) {
    return { success: false, dataUrl: null, error: err?.message };
  }
}

