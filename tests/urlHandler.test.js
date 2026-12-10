import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createUrlHandler, dedupeResults } from '../src/bot/handlers/url.js';
import { detectPlatform } from '../src/services/platformDetector.js';
import { createProviderRegistry } from '../src/providers/index.js';
import { BusyError } from '../src/errors/index.js';

test('same post with and without tracking params is processed once', () => {
  const inputs = [
    'https://www.facebook.com/share/p/1GevfuKFGe/?mibextid=abc',
    'https://www.facebook.com/share/p/1GevfuKFGe/',
    'https://www.myspace.com/123456',
  ];
  const out = dedupeResults(inputs.map((input) => ({ input, r: detectPlatform(input) })));
  assert.equal(out.length, 2);
  assert.equal(out[0].platform, 'facebook');
  assert.equal(out[1].reason, 'unsupported_platform');
});

function setup({ enqueueError } = {}) {
  const enqueued = [];
  const replies = [];
  const handler = createUrlHandler({
    logger: { info() {} },
    providers: createProviderRegistry({ config: {} }),
    mediaService: {
      async enqueue(_ctx, ds) {
        if (enqueueError) throw enqueueError;
        enqueued.push(...ds);
      },
    },
  });
  const ctx = (text) => ({ from: { id: 1 }, message: { text, entities: [] }, reply: async (t) => replies.push(t) });
  return { handler, ctx, enqueued, replies };
}

test('links of supported platforms are queued', async () => {
  const s = setup();
  await s.handler(s.ctx('https://fb.watch/abc123/ https://www.tiktok.com/@u/video/7234567890123456789 https://www.instagram.com/p/C1a2B3c4D5e/'));
  assert.deepEqual(s.enqueued.map((d) => d.platform), ['facebook', 'tiktok', 'instagram']);
  const s2 = setup();
  await s2.handler(s2.ctx('https://www.linkedin.com/posts/jane-doe_topic-activity-7123456789012345678-AbCd https://www.threads.com/@zuck/post/DgfgliqGxvH'));
  assert.deepEqual(s2.enqueued.map((d) => d.platform), ['linkedin', 'threads']);
});

test('busy user gets a friendly message', async () => {
  const s = setup({ enqueueError: new BusyError() });
  await s.handler(s.ctx('https://www.facebook.com/reel/1195289147628387'));
  assert.match(s.replies.at(-1), /still working on your previous link/);
});

test('message without links gets usage hint', async () => {
  const s = setup();
  await s.handler(s.ctx('hello'));
  assert.match(s.replies[0], /public Facebook, TikTok, Instagram, X \(Twitter\), YouTube, Pinterest, Threads, LinkedIn, Snapchat, Tumblr, Vimeo, Dailymotion, Twitch, Kick, Rumble, Streamable, VK, 9GAG, Imgur, SoundCloud or Mixcloud post/);
});

test('caption: post text + source, within Telegram limit, emoji never split', async () => {
  const { buildCaption } = await import('../src/services/mediaService.js');
  assert.equal(buildCaption('Facebook'), 'Saved from Facebook');
  assert.equal(buildCaption('Facebook', { text: 'Hi', note: '10 of 15 photos' }), 'Hi\n\nSaved from Facebook (10 of 15 photos)');
  const long = buildCaption('Facebook', { text: '😀'.repeat(2000) });
  assert.ok(long.length <= 1024, String(long.length));
  assert.ok(long.endsWith('…\n\nSaved from Facebook'));
  assert.ok(!/[\ud800-\udbff](?![\udc00-\udfff])/.test(long), 'no lone surrogate');
});
