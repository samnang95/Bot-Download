import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { cacheKey, createMediaCache } from '../src/services/mediaCache.js';
import { createMediaService } from '../src/services/mediaService.js';
import { sendMedia, sentFileId } from '../src/services/sender.js';
import { detectPlatform } from '../src/services/platformDetector.js';
import { parseConfig } from '../src/config/index.js';

const tmp = () => mkdtemp(path.join(os.tmpdir(), 'mc-'));

test('cache key: same post and request -> same key; MP3, quality and post change it; no IDs inside', () => {
  const a = detectPlatform('https://www.youtube.com/watch?v=dQw4w9WgXcQ');
  const b = detectPlatform('https://youtu.be/dQw4w9WgXcQ?si=tracking');
  assert.equal(cacheKey(a, { maxHeight: 720 }), cacheKey(b, { maxHeight: 720 }));
  assert.notEqual(cacheKey(a, { maxHeight: 720 }), cacheKey(a, { maxHeight: 480 }));
  assert.notEqual(cacheKey(a, { maxHeight: 720 }), cacheKey(a, { audio: true }));
  assert.notEqual(cacheKey(a, {}), cacheKey(detectPlatform('https://youtu.be/aaaaaaaaaaa'), {}));
  assert.match(cacheKey(a, {}), /^[0-9a-f]{32}$/);
});

test('MEDIA_CACHE_DAYS: 7 by default, 0 turns it off', () => {
  const T = '123456789:AAFakeTokenForTestsOnly_abcdefghijkl';
  assert.equal(parseConfig({ BOT_TOKEN: T }).mediaCacheDays, 7);
  assert.equal(parseConfig({ BOT_TOKEN: T, MEDIA_CACHE_DAYS: '0' }).mediaCacheDays, 0);
});

test('stores file_ids with caption text and notes; survives a restart; private file', async () => {
  const dir = await tmp();
  try {
    const c = createMediaCache({ dataDir: dir });
    const items = [
      { type: 'video', path: '/x/a.mp4', width: 720, height: 1280, duration: 9 },
      { type: 'photo', path: '/x/b.jpg' },
    ];
    items.text = 'hello';
    items.notes = [{ key: 'note.reduced', params: { height: 480, mb: 50 } }];
    assert.equal(c.set('k1', items, ['VID', 'PHO']), true);
    const got = c.get('k1');
    assert.deepEqual(
      got.map((i) => ({ ...i })),
      [
        { type: 'video', fileId: 'VID', width: 720, height: 1280, duration: 9 },
        { type: 'photo', fileId: 'PHO' },
      ],
    );
    assert.equal(got.text, 'hello');
    assert.deepEqual(got.notes, items.notes);
    await c.flush();
    assert.equal((await stat(path.join(dir, 'media-cache.json'))).mode & 0o777, 0o600);
    const saved = await readFile(path.join(dir, 'media-cache.json'), 'utf8');
    assert.ok(!saved.includes('/x/a.mp4'), 'local paths are not stored');

    const again = createMediaCache({ dataDir: dir });
    await again.load();
    assert.equal(again.get('k1')[0].fileId, 'VID');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('nothing stored when an item has no file_id; old entries expire; oldest dropped past the limit', async () => {
  let now = 0;
  const c = createMediaCache({ dataDir: '/nonexistent', days: 1, maxEntries: 2, now: () => now });
  assert.equal(c.set('a', [{ type: 'photo' }, { type: 'photo' }], ['X', null]), false);
  assert.equal(c.get('a'), null);
  c.set('a', [{ type: 'photo' }], ['A']);
  c.set('b', [{ type: 'photo' }], ['B']);
  c.set('c', [{ type: 'photo' }], ['C']);
  assert.equal(c.get('a'), null);
  assert.equal(c.get('c')[0].fileId, 'C');
  now = 25 * 60 * 60 * 1000;
  assert.equal(c.get('c'), null);
  assert.equal(createMediaCache({ dataDir: '/x', days: 0 }).enabled, false);
});

test('sender: returns messages in order, sends a file_id instead of a file', async () => {
  const ctx = {
    replyWithMediaGroup: async (g) => g.map((m, i) => ({ photo: [{ file_id: `small${i}` }, { file_id: `${m.media}` }] })),
    replyWithPhoto: async (f) => ({ photo: [{ file_id: `single:${f}` }] }),
    replyWithAnimation: async (f) => ({ animation: { file_id: `anim:${f}` } }),
  };
  const items = Array.from({ length: 11 }, (_, i) => ({ type: 'photo', fileId: `F${i}` }));
  const sent = await sendMedia(ctx, items);
  assert.deepEqual(sent.map(sentFileId), [...Array.from({ length: 10 }, (_, i) => `F${i}`), 'single:F10']);
  const [gif] = await sendMedia(ctx, [{ type: 'video', animation: true, fileId: 'G' }]);
  assert.equal(sentFileId(gif), 'anim:G');
  assert.equal(sentFileId({ audio: { file_id: 'AU' } }), 'AU');
  assert.equal(sentFileId({ text: 'hi' }), null);
});

function setup({ cacheFails = false } = {}) {
  const calls = { fetch: 0, sent: [] };
  const provider = {
    id: 'tiktok',
    name: 'TikTok',
    async fetch() {
      calls.fetch++;
      const items = [{ type: 'video', path: '/nope/v.mp4' }];
      items.text = 'caption';
      return items;
    },
  };
  const ctx = {
    from: { id: 1 },
    lang: 'en',
    reply: async () => ({ chat: { id: 1 }, message_id: 5 }),
    replyWithChatAction: async () => {},
    replyWithVideo: async (file, opts) => {
      const fromCache = typeof file === 'string';
      calls.sent.push([fromCache ? `id:${file}` : 'upload', opts.caption]);
      if (fromCache && cacheFails) throw Object.assign(new Error('Bad Request: wrong file identifier'), { name: 'GrammyError' });
      return { video: { file_id: 'TG_FILE_1' } };
    },
    api: { deleteMessage: async () => {}, editMessageText: async () => {} },
  };
  return { calls, provider, ctx };
}

async function run(service, ctx, d) {
  await service.enqueue(ctx, [d]);
  await new Promise((r) => setTimeout(r, 30));
}

test('same link twice: the second is sent from the cache with no download', async () => {
  const dir = await tmp();
  try {
    const { calls, provider, ctx } = setup();
    const mediaCache = createMediaCache({ dataDir: dir });
    const { createJobQueue } = await import('../src/services/jobQueue.js');
    const service = createMediaService({
      config: { tempDir: dir, maxVideoHeight: 720, maxConcurrentDownloads: 2 },
      logger: { info() {}, warn() {}, error() {}, debug() {} },
      providers: { get: () => provider },
      queue: createJobQueue({ concurrency: 1 }),
      rateLimiter: { check: () => ({ ok: true }) },
      mediaCache,
    });
    const d = detectPlatform('https://www.tiktok.com/@a/video/7234567890123456789');
    await run(service, ctx, d);
    await run(service, ctx, detectPlatform('https://www.tiktok.com/@other/video/7234567890123456789?is_from_webapp=1'));
    assert.equal(calls.fetch, 1);
    assert.deepEqual(calls.sent.map((s) => s[0]), ['upload', 'id:TG_FILE_1']);
    assert.equal(calls.sent[0][1], calls.sent[1][1], 'same caption');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('a saved file Telegram refuses is forgotten and the link is downloaded again', async () => {
  const dir = await tmp();
  try {
    const { calls, provider, ctx } = setup({ cacheFails: true });
    const mediaCache = createMediaCache({ dataDir: dir });
    const d = detectPlatform('https://www.tiktok.com/@a/video/7234567890123456789');
    mediaCache.set(cacheKey(d, { maxHeight: 720 }), [{ type: 'video' }], ['OLD']);
    const { createJobQueue } = await import('../src/services/jobQueue.js');
    const service = createMediaService({
      config: { tempDir: dir, maxVideoHeight: 720, maxConcurrentDownloads: 2 },
      logger: { info() {}, warn() {}, error() {}, debug() {} },
      providers: { get: () => provider },
      queue: createJobQueue({ concurrency: 1 }),
      rateLimiter: { check: () => ({ ok: true }) },
      mediaCache,
    });
    await run(service, ctx, d);
    assert.equal(calls.fetch, 1);
    assert.deepEqual(calls.sent.map((s) => s[0]), ['id:OLD', 'upload']);
    assert.equal(mediaCache.get(cacheKey(d, { maxHeight: 720 }))[0].fileId, 'TG_FILE_1');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
