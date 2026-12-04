import { test } from 'node:test';
import assert from 'node:assert/strict';
import { accessControl } from '../src/bot/middleware/accessControl.js';

const silentLogger = { warn() {} };

function fakeCtx(userId, chatType = 'private') {
  const replies = [];
  return { from: { id: userId }, chat: { type: chatType }, replies, reply: async (t) => replies.push(t) };
}

test('empty allowlist lets everyone through', async () => {
  let called = false;
  await accessControl([], silentLogger)(fakeCtx(1), async () => { called = true; });
  assert.equal(called, true);
});

test('allowed user passes', async () => {
  let called = false;
  await accessControl([42], silentLogger)(fakeCtx(42), async () => { called = true; });
  assert.equal(called, true);
});

test('other users are blocked with a reply in private chat', async () => {
  let called = false;
  const ctx = fakeCtx(7);
  await accessControl([42], silentLogger)(ctx, async () => { called = true; });
  assert.equal(called, false);
  assert.deepEqual(ctx.replies, ['Sorry, this bot is private.']);
});

test('blocked users in groups get no reply', async () => {
  const ctx = fakeCtx(7, 'group');
  await accessControl([42], silentLogger)(ctx, async () => {});
  assert.deepEqual(ctx.replies, []);
});
