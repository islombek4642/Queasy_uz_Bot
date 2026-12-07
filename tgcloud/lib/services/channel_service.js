// tgcloud/lib/services/channel_service.js
// Forced channel subscription management & verification

import { db } from 'sdk';
import { eq } from 'sdk/db';
import { requiredChannels } from '../../schema.js';
import { CONFIG } from '../constants/config.js';
import turso from '../turso_client.js';

let _cachedChannels = null;
let _cachedChannelsTime = 0;
const CHANNELS_CACHE_TTL = 3 * 60 * 1000; // 3 minutes

export function invalidateChannelsCache() {
  _cachedChannels = null;
  _cachedChannelsTime = 0;
}

export async function getRequiredChannels() {
  const now = Date.now();
  if (_cachedChannels && (now - _cachedChannelsTime < CHANNELS_CACHE_TTL)) {
    return _cachedChannels;
  }

  let channels = [];
  if (CONFIG.TURSO?.ENABLED) {
    try {
      const rows = await turso.all('SELECT * FROM required_channels WHERE is_active = 1');
      channels = (rows || []).map(r => ({
        id: r.id,
        channelId: r.channel_id,
        channelUsername: r.channel_username,
        title: r.title,
        inviteLink: r.invite_link,
        isActive: Boolean(r.is_active),
      }));
      _cachedChannels = channels;
      _cachedChannelsTime = now;
      return channels;
    } catch (err) {
      console.warn('[channel_service] Turso fallback to local db:', err.message);
    }
  }

  channels = await db
    .select()
    .from(requiredChannels)
    .where(eq(requiredChannels.isActive, true))
    .all();

  _cachedChannels = channels;
  _cachedChannelsTime = now;
  return channels;
}

/**
 * Parses admin input (forwarded channel post, @username, t.me/username, or -100... ID)
 * into a Telegram `chat_id` suitable for `api.getChat`.
 */
export function parseChannelInput(messageOrText) {
  if (messageOrText && typeof messageOrText === 'object') {
    if (messageOrText.forward_from_chat?.id) {
      return messageOrText.forward_from_chat.id;
    }
    if (messageOrText.forward_origin?.chat?.id) {
      return messageOrText.forward_origin.chat.id;
    }
  }

  const raw =
    typeof messageOrText === 'string'
      ? messageOrText.trim()
      : String(messageOrText?.text || '').trim();

  if (!raw) {
    throw new Error('Kanal @username, ID (-100...) yoki kanaldan forward xabar yuboring');
  }

  // Handle t.me/username links (reject t.me/+invite since Bot API getChat cannot resolve invite hashes)
  const tmeMatch = raw.match(/^(?:https?:\/\/)?(?:t\.me|telegram\.me)\/([^/?#\s]+)/i);
  if (tmeMatch) {
    const slug = tmeMatch[1];
    if (slug.startsWith('+') || slug.toLowerCase() === 'joinchat') {
      throw new Error('Yopiq kanal uchun havola emas, kanal ID (-100...) yuboring yoki kanaldan xabar forward qiling');
    }
    return `@${slug.replace(/^@/, '')}`;
  }

  if (/^-?\d+$/.test(raw)) {
    return raw;
  }

  return raw.startsWith('@') ? raw : `@${raw}`;
}

export async function addRequiredChannel({ channelId, channelUsername, title, inviteLink }) {
  const cleanUsername = channelUsername ? String(channelUsername).replace(/^@/, '') : null;
  const safeInviteLink = inviteLink || (cleanUsername ? `https://t.me/${cleanUsername}` : null);
  if (!safeInviteLink) {
    throw new Error('Kanal havolasi (invite_link) olinmadi');
  }

  invalidateChannelsCache();
  if (CONFIG.TURSO?.ENABLED) {
    await turso.run(
      'INSERT INTO required_channels (channel_id, channel_username, title, invite_link, is_active, created_at) VALUES (?, ?, ?, ?, 1, unixepoch())',
      [String(channelId), cleanUsername, title || 'Kanal', safeInviteLink]
    );
    return;
  }

  await db
    .insert(requiredChannels)
    .values({
      channelId: String(channelId),
      channelUsername: cleanUsername,
      title: title || 'Kanal',
      inviteLink: safeInviteLink,
      isActive: true,
    })
    .run();
}

export async function deleteRequiredChannel(id) {
  invalidateChannelsCache();
  if (CONFIG.TURSO?.ENABLED) {
    await turso.run('DELETE FROM required_channels WHERE id = ?', [Number(id)]);
    return;
  }

  await db
    .delete(requiredChannels)
    .where(eq(requiredChannels.id, id))
    .run();
}

export async function checkUserSubscribed(api, userId) {
  const channels = await getRequiredChannels();
  if (channels.length === 0) {
    return { isSubscribed: true, missingChannels: [] };
  }

  const missing = [];
  const allowedStatuses = ['creator', 'administrator', 'member'];

  for (const ch of channels) {
    try {
      const member = await api.getChatMember({
        chat_id: ch.channelId,
        user_id: userId,
      });

      const isAllowed =
        member &&
        (allowedStatuses.includes(member.status) ||
          (member.status === 'restricted' && member.is_member === true));
      if (!isAllowed) {
        missing.push(ch);
      }
    } catch {
      // If bot cannot verify or user not found, treat as missing
      missing.push(ch);
    }
  }

  return {
    isSubscribed: missing.length === 0,
    missingChannels: missing,
  };
}

export default {
  parseChannelInput,
  getRequiredChannels,
  addRequiredChannel,
  deleteRequiredChannel,
  checkUserSubscribed,
};
