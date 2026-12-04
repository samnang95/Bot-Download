import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ConfigError, parseConfig, safeSummary } from '../src/config/index.js';
import { scrubSecrets } from '../src/utils/logger.js';

const TOKEN = '123456789:AAFakeTokenForTestsOnly_abcdefghijkl';

test('valid config applies defaults', () => {
  const c = parseConfig({ BOT_TOKEN: TOKEN, ALLOWED_USER_IDS: '' });
  assert.equal(c.env, 'development');
  assert.equal(c.maxFileSizeBytes, 50 * 1024 * 1024);
  assert.deepEqual(c.allowedUserIds, []);
  assert.ok(Object.isFrozen(c));
});

test('missing token fails fast', () => {
  assert.throws(() => parseConfig({}), ConfigError);
});

test('malformed token is rejected', () => {
  assert.throws(() => parseConfig({ BOT_TOKEN: 'not-a-token' }), /valid Telegram bot token/);
});

test('allowed user IDs are parsed and validated', () => {
  assert.deepEqual(parseConfig({ BOT_TOKEN: TOKEN, ALLOWED_USER_IDS: '1, 22 ,333' }).allowedUserIds, [1, 22, 333]);
  assert.throws(() => parseConfig({ BOT_TOKEN: TOKEN, ALLOWED_USER_IDS: '1,abc' }), ConfigError);
});

test('safe summary and log scrubbing hide the token', () => {
  const c = parseConfig({ BOT_TOKEN: TOKEN });
  assert.ok(!JSON.stringify(safeSummary(c)).includes(TOKEN.split(':')[1]));
  assert.ok(!scrubSecrets(`GET https://api.telegram.org/bot${TOKEN}/getMe failed`).includes(TOKEN));
});
