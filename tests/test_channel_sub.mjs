// tests/test_channel_sub.mjs
import assert from 'node:assert';
import {
  parseChannelInput,
  addRequiredChannel,
  checkUserSubscribed,
  invalidateChannelsCache,
} from '../tgcloud/lib/services/channel_service.js';
import { CONFIG } from '../tgcloud/lib/constants/config.js';
import turso from '../tgcloud/lib/turso_client.js';

// 1. parseChannelInput variants
assert.strictEqual(parseChannelInput('@my_channel'), '@my_channel');
assert.strictEqual(parseChannelInput('my_channel'), '@my_channel');
assert.strictEqual(parseChannelInput('https://t.me/my_channel'), '@my_channel');
assert.strictEqual(parseChannelInput('t.me/my_channel/123'), '@my_channel');
assert.strictEqual(parseChannelInput('-1003979150339'), '-1003979150339');
assert.strictEqual(
  parseChannelInput({ forward_from_chat: { id: -100999888777 } }),
  -100999888777
);
assert.strictEqual(
  parseChannelInput({ forward_origin: { chat: { id: -100111222333 } } }),
  -100111222333
);
assert.throws(() => parseChannelInput('https://t.me/+ldOgwOdfYgUyZDRh'), /Yopiq kanal/);
assert.throws(() => parseChannelInput('   '));

// 2. addRequiredChannel with private channel (channelUsername: null) & Turso mock
const origTursoEnabled = CONFIG.TURSO.ENABLED;
const origRun = turso.run;
const origAll = turso.all;
try {
  CONFIG.TURSO.ENABLED = true;
  let capturedInsert = null;
  turso.run = async (sql, params) => {
    capturedInsert = { sql, params };
    return { rowsAffected: 1, lastInsertRowid: 1 };
  };

  await addRequiredChannel({
    channelId: -1001234567890,
    channelUsername: null,
    title: 'Private Test Channel',
    inviteLink: 'https://t.me/+secretHash',
  });
  assert.ok(capturedInsert);
  assert.deepStrictEqual(capturedInsert.params, [
    '-1001234567890',
    null,
    'Private Test Channel',
    'https://t.me/+secretHash',
  ]);

  await assert.rejects(
    () =>
      addRequiredChannel({
        channelId: -1001234567890,
        channelUsername: null,
        title: 'No Link',
        inviteLink: null,
      }),
    /invite_link/
  );

  // 3. checkUserSubscribed statuses
  invalidateChannelsCache();
  turso.all = async () => [
    {
      id: 1,
      channel_id: '-1001',
      channel_username: 'pub',
      title: 'Pub',
      invite_link: 'https://t.me/pub',
      is_active: 1,
    },
    {
      id: 2,
      channel_id: '-1002',
      channel_username: null,
      title: 'Priv',
      invite_link: 'https://t.me/+priv',
      is_active: 1,
    },
  ];

  const mockApiPass = {
    getChatMember: async ({ chat_id }) =>
      chat_id === '-1001' ? { status: 'member' } : { status: 'restricted', is_member: true },
  };
  const passRes = await checkUserSubscribed(mockApiPass, 42);
  assert.strictEqual(passRes.isSubscribed, true);
  assert.strictEqual(passRes.missingChannels.length, 0);

  const mockApiFail = {
    getChatMember: async ({ chat_id }) => {
      if (chat_id === '-1001') return { status: 'member' };
      throw new Error('user not found');
    },
  };
  const failRes = await checkUserSubscribed(mockApiFail, 42);
  assert.strictEqual(failRes.isSubscribed, false);
  assert.strictEqual(failRes.missingChannels.length, 1);
  assert.strictEqual(failRes.missingChannels[0].channelId, '-1002');
} finally {
  CONFIG.TURSO.ENABLED = origTursoEnabled;
  turso.run = origRun;
  turso.all = origAll;
  invalidateChannelsCache();
}

console.log('test_channel_sub.mjs PASSED');

