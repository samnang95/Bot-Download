import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readdir, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  canonicalTikTokUrl,
  createTikTokProvider,
  isAllowedTikTokImage,
  parseItemStruct,
  slideshowImages,
} from '../src/providers/tiktok.js';
import { detectPlatform } from '../src/services/platformDetector.js';
import { NoMediaError, RegionBlockedError } from '../src/errors/index.js';

const page = (item) =>
  `<html><script id="__UNIVERSAL_DATA_FOR_REHYDRATION__" type="application/json">${JSON.stringify({
    __DEFAULT_SCOPE__: { 'webapp.video-detail': { statusCode: 0, itemInfo: { itemStruct: item } } },
  })}</script></html>`;
const IMG = (n) => `https://p16-sign-va.tiktokcdn.com/obj/img${n}~tplv-photomode-image.jpeg?x=1`;

test('image urls from page data must be https on TikTok CDNs', () => {
  assert.ok(isAllowedTikTokImage(IMG(1)));
  assert.ok(isAllowedTikTokImage('https://p19-pu-sign-useast8.tiktokcdn-us.com/a.webp'));
  for (const bad of ['http://p16.tiktokcdn.com/a.jpg', 'https://tiktokcdn.com.evil.com/a.jpg', 'https://eviltiktokcdn.com/a.jpg', 'https://169.254.169.254/', 'x']) {
    assert.equal(isAllowedTikTokImage(bad), false, bad);
  }
});

test('parses itemStruct and picks one allowed (preferably JPEG) url per slideshow image', () => {
  const item = {
    id: '1',
    desc: 'hi',
    imagePost: {
      images: [
        { imageURL: { urlList: ['https://evil.example/a.jpeg', IMG(1).replace('.jpeg', '.webp'), IMG(1)] } },
        { imageURL: { urlList: [IMG(2).replace('.jpeg', '.webp')] } },
        { imageURL: { urlList: ['https://evil.example/only.jpeg'] } },
      ],
    },
  };
  assert.equal(parseItemStruct(page(item)).id, '1');
  assert.equal(parseItemStruct('<html>challenge</html>'), null);
  assert.deepEqual(slideshowImages(item).map((i) => i.url), [IMG(1), IMG(2).replace('.jpeg', '.webp')]);
});

test('canonical url works for both video and photo ids', () => {
  assert.equal(canonicalTikTokUrl('123'), 'https://www.tiktok.com/@/video/123');
});

function setup({ item, download }) {
  const calls = [];
  const provider = createTikTokProvider({
    config: { ffmpegPath: 'ffmpeg' },
    resolveShortLink: async (d) => d,
    download: async (url, dir, opts) => {
      calls.push({ url, opts });
      if (item) await writeFile(path.join(opts.cwd, `${item.id}_page.dump`), page(item));
      return download(url, dir, opts);
    },
    get: async () => ({ status: 200, contentType: 'image/jpeg', body: Buffer.from('jpg') }),
  });
  return { provider, calls };
}

test('video: yt-dlp result with the post text as caption text', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'tbot-test-'));
  const { provider, calls } = setup({
    item: { id: '777', desc: 'caption here' },
    download: async () => ({ items: [{ type: 'video', path: '/x.mp4', size: 1 }], description: null }),
  });
  const items = await provider.fetch(detectPlatform('https://www.tiktok.com/@u/video/777'), dir);
  assert.equal(items[0].type, 'video');
  assert.equal(items.text, 'caption here');
  assert.equal(calls[0].url, 'https://www.tiktok.com/@/video/777');
  assert.equal(calls[0].opts.writePages, true);
});

test('photo slideshow: images from page data instead of the audio-only yt-dlp result', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'tbot-test-'));
  const item = { id: '888', desc: 'slides', imagePost: { images: [1, 2, 3].map((n) => ({ imageURL: { urlList: [IMG(n)] } })) } };
  const { provider } = setup({ item, download: async () => ({ items: [], description: null }) });
  const items = await provider.fetch(detectPlatform('https://www.tiktok.com/@u/photo/888'), dir);
  assert.deepEqual(items.map((i) => i.type), ['photo', 'photo', 'photo']);
  assert.equal(items.text, 'slides');
  assert.deepEqual((await readdir(dir)).filter((f) => f.endsWith('.jpg')).length, 3);
});

test('errors: yt-dlp error is passed on when there is no slideshow; empty result -> NoMediaError', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'tbot-test-'));
  const blocked = setup({ item: null, download: async () => { throw new RegionBlockedError(); } });
  await assert.rejects(blocked.provider.fetch(detectPlatform('https://www.tiktok.com/@u/video/1'), dir), RegionBlockedError);
  const empty = setup({ item: null, download: async () => ({ items: [], description: null }) });
  await assert.rejects(empty.provider.fetch(detectPlatform('https://www.tiktok.com/@u/video/2'), dir), NoMediaError);
});

test('one failed image is skipped; the slideshow still arrives with an "N of M" note', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'tbot-test-'));
  const item = { id: '999', desc: '', imagePost: { images: [1, 2, 3].map((n) => ({ imageURL: { urlList: [IMG(n)] } })) } };
  const provider = createTikTokProvider({
    config: { ffmpegPath: 'ffmpeg' },
    resolveShortLink: async (d) => d,
    download: async (_u, _d, opts) => {
      await writeFile(path.join(opts.cwd, '999.dump'), page(item));
      return { items: [], description: null };
    },
    get: async (u) => {
      if (u.includes('img2')) throw new Error('ECONNRESET');
      return { status: 200, contentType: 'image/jpeg', body: Buffer.from('jpg') };
    },
  });
  const items = await provider.fetch(detectPlatform('https://www.tiktok.com/@u/photo/999'), dir);
  assert.equal(items.length, 2);
  assert.equal(items.note, '2 of 3 photos');
});
