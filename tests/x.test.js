import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  canonicalXUrl,
  createXProvider,
  isAllowedXImage,
  originalPhotoUrl,
  readTweet,
  tweetSlots,
  tweetText,
} from '../src/providers/x.js';
import { detectPlatform } from '../src/services/platformDetector.js';
import { readRefresh, resolveShortLink } from '../src/services/linkResolver.js';
import { MediaTooLargeError, NoMediaError, PrivateContentError, UnsupportedUrlError } from '../src/errors/index.js';
import { sendMedia } from '../src/services/sender.js';

const fresh = () => mkdtemp(path.join(os.tmpdir(), 'tbot-test-'));
const photo = (id) => ({ type: 'photo', id_str: id, url: 'https://t.co/media', media_url_https: `https://pbs.twimg.com/media/P${id}.jpg` });
const video = (id, type = 'video') => ({ type, id_str: id, url: 'https://t.co/media' });
const tweet = (media, extra = {}) => ({
  __typename: 'Tweet',
  rest_id: '100',
  legacy: { full_text: 'Hello &amp; welcome https://t.co/media', extended_entities: { media }, entities: { urls: [] } },
  ...extra,
});
// What X's logged-out API answers (and yt-dlp saves with --write-pages).
const apiAnswer = (result) => JSON.stringify({ data: { tweetResult: result ? { result } : {} } });

test('detects X / Twitter post links; other pages are rejected', () => {
  const ok = [
    ['https://x.com/someone/status/1577855540407197696', '1577855540407197696'],
    ['https://twitter.com/someone/status/1577855540407197696?s=20&t=abc', '1577855540407197696'],
    ['https://mobile.twitter.com/someone/status/1577855540407197696/photo/1', '1577855540407197696'],
    ['https://x.com/someone/status/1577855540407197696/video/2', '1577855540407197696'],
    ['https://x.com/i/status/1577855540407197696', '1577855540407197696'],
    ['https://twitter.com/i/web/status/910031516746514432', '910031516746514432'],
  ];
  for (const [u, id] of ok) {
    const d = detectPlatform(u);
    assert.equal(d.ok, true, u);
    assert.equal(d.platform, 'x');
    assert.equal(d.kind, 'post');
    assert.equal(d.id, id);
  }
  const short = detectPlatform('https://t.co/cG7XgiINOm');
  assert.equal(short.kind, 'share');
  assert.equal(short.short, true);
  assert.equal(detectPlatform('https://x.com/someone').reason, 'unsupported_content');
  assert.equal(detectPlatform('https://x.com/i/spaces/1abc').reason, 'live');
  assert.equal(detectPlatform('https://x.com.evil.com/a/status/1').reason, 'unsupported_platform');
  assert.equal(detectPlatform('https://notx.com/a/status/1').reason, 'unsupported_platform');
});

test('t.co: follows the meta-refresh page, but only to X', async () => {
  const page = (url) => ({ status: 200, body: Buffer.from(`<head><noscript><META http-equiv="refresh" content="0;URL=${url}"></noscript></head>`) });
  assert.equal(await readRefresh('https://t.co/a', { get: async () => page('https://twitter.com/u/status/123/video/1') }), 'https://twitter.com/u/status/123/video/1');

  const short = detectPlatform('https://t.co/abc');
  const toX = await resolveShortLink(short, { request: async () => ({ status: 200 }), refresh: async () => 'https://twitter.com/u/status/123/video/1' });
  assert.equal(toX.id, '123');
  await assert.rejects(
    resolveShortLink(short, { request: async () => ({ status: 200 }), refresh: async () => 'https://evil.example/x' }),
    UnsupportedUrlError,
  );
  await assert.rejects(resolveShortLink(short, { request: async () => ({ status: 200 }), refresh: async () => null }), NoMediaError);
});

test('photos: only pbs.twimg.com, full size via name=orig', () => {
  assert.equal(originalPhotoUrl('https://pbs.twimg.com/media/FeWrKrMaYAELAxK.jpg'), 'https://pbs.twimg.com/media/FeWrKrMaYAELAxK?format=jpg&name=orig');
  assert.equal(originalPhotoUrl('https://pbs.twimg.com/media/Abc.png'), 'https://pbs.twimg.com/media/Abc?format=png&name=orig');
  for (const bad of ['http://pbs.twimg.com/media/a.jpg', 'https://pbs.twimg.com.evil.com/a.jpg', 'https://evil.example/a.jpg', 'x']) {
    assert.equal(isAllowedXImage(bad), false, bad);
    assert.equal(originalPhotoUrl(bad), null, bad);
  }
});

test('slots keep post order; GIFs are animations; quoted media used only when the post has none', () => {
  const slots = tweetSlots(tweet([photo('1'), video('2'), video('3', 'animated_gif')]));
  assert.deepEqual(slots.map((s) => [s.type, s.key, Boolean(s.animation)]), [['photo', '1', false], ['video', '2', false], ['video', '3', true]]);
  const quoted = { quoted_status_result: { result: { __typename: 'TweetWithVisibilityResults', tweet: tweet([video('9')]) } } };
  assert.deepEqual(tweetSlots(tweet([], quoted)).map((s) => s.key), ['9']);
  assert.deepEqual(tweetSlots(tweet([photo('1')], quoted)).map((s) => s.key), ['1']);
});

test('post text: long-post text, links expanded, media links removed, entities decoded', () => {
  assert.equal(tweetText(tweet([photo('1')])), 'Hello & welcome');
  const t = tweet([], {
    legacy: { full_text: 'see https://t.co/x', entities: { urls: [{ url: 'https://t.co/x', expanded_url: 'https://example.org/page' }] } },
  });
  assert.equal(tweetText(t), 'see https://example.org/page');
  const long = tweet([], { note_tweet: { note_tweet_results: { result: { text: 'the whole long post' } } } });
  assert.equal(tweetText(long), 'the whole long post');
});

test('reads the post; deleted, sensitive or protected posts are "unavailable"', async () => {
  const dir = await fresh();
  await writeFile(path.join(dir, '100_TweetResultByRestId.dump'), apiAnswer({ __typename: 'TweetWithVisibilityResults', tweet: tweet([photo('1')]) }));
  assert.equal((await readTweet(dir, '100')).tweet.rest_id, '100');
  for (const result of [null, { __typename: 'TweetTombstone' }, { __typename: 'TweetUnavailable' }]) {
    const d = await fresh();
    await writeFile(path.join(d, 'x.dump'), apiAnswer(result));
    assert.deepEqual(await readTweet(d, '100'), { unavailable: true });
  }
  assert.equal(await readTweet(path.join(dir, 'missing'), '100'), null);
});

function setup({ result, download, get }) {
  const calls = [];
  const provider = createXProvider({
    config: { ffmpegPath: 'ffmpeg', maxFileSizeBytes: 50 * 1024 * 1024 },
    resolveShortLink: async (d) => d,
    download: async (url, dir, opts) => {
      calls.push({ url, opts });
      if (result !== undefined) await writeFile(path.join(opts.cwd, 'TweetResultByRestId.dump'), apiAnswer(result));
      return download(url, dir, opts);
    },
    get: get ?? (async () => ({ status: 200, contentType: 'image/jpeg', body: Buffer.from('jpg') })),
  });
  return { provider, calls };
}

test('mixed post: photo, video and GIF in order; quoted-post videos are not added', async () => {
  const { provider, calls } = setup({
    result: tweet([photo('1'), video('2'), video('3', 'animated_gif')]),
    download: async () => ({
      items: [
        { type: 'video', path: '/t/3.mp4', size: 1 },
        { type: 'video', path: '/t/2.mp4', size: 1 },
        { type: 'video', path: '/t/999.mp4', size: 1 }, // from a quoted post
      ],
      description: null,
    }),
  });
  const items = await provider.fetch(detectPlatform('https://x.com/u/status/100'), await fresh(), { maxHeight: 480 });
  assert.deepEqual(items.map((i) => (i.type === 'photo' ? 'photo' : `${i.path}${i.animation ? ' gif' : ''}`)), ['photo', '/t/2.mp4', '/t/3.mp4 gif']);
  assert.equal(items.text, 'Hello & welcome');
  assert.equal(items.note, undefined);
  assert.equal(calls[0].url, canonicalXUrl('100'));
  assert.equal(calls[0].opts.maxHeight, 480);
  assert.equal(calls[0].opts.skipNoFormats, true);
});

test('photo-only post, unavailable post, post without media, too-large video', async () => {
  const photos = setup({ result: tweet([photo('1'), photo('2')]), download: async () => ({ items: [], description: null }) });
  const items = await photos.provider.fetch(detectPlatform('https://x.com/u/status/100'), await fresh());
  assert.deepEqual(items.map((i) => i.type), ['photo', 'photo']);

  const gone = setup({ result: { __typename: 'TweetTombstone' }, download: async () => { throw new PrivateContentError(); } });
  await assert.rejects(gone.provider.fetch(detectPlatform('https://x.com/u/status/100'), await fresh()), (e) => e instanceof PrivateContentError && /logged-out/.test(e.userMessage));
  const deleted = setup({ result: null, download: async () => ({ items: [], description: null }) });
  await assert.rejects(deleted.provider.fetch(detectPlatform('https://x.com/u/status/100'), await fresh()), (e) => e instanceof NoMediaError && /logged-out/.test(e.userMessage));

  const textOnly = setup({ result: tweet([]), download: async () => ({ items: [], description: null }) });
  await assert.rejects(textOnly.provider.fetch(detectPlatform('https://x.com/u/status/100'), await fresh()), (e) => /no photo, video or GIF/.test(e.userMessage));

  const big = setup({ result: tweet([video('2')]), download: async () => { throw new MediaTooLargeError(1); } });
  await assert.rejects(big.provider.fetch(detectPlatform('https://x.com/u/status/100'), await fresh()), MediaTooLargeError);
});

test('sender: a single GIF is sent as an animation; in an album it goes in as a video', async () => {
  const calls = [];
  const ctx = {
    replyWithAnimation: async (_f, o) => calls.push(['animation', o.supports_streaming]),
    replyWithVideo: async () => calls.push(['video']),
    replyWithMediaGroup: async (g) => calls.push(['group', g.map((m) => m.type)]),
  };
  await sendMedia(ctx, [{ type: 'video', animation: true, path: '/t/g.mp4', width: 2, height: 2 }]);
  await sendMedia(ctx, [{ type: 'video', animation: true, path: '/t/g.mp4' }, { type: 'photo', path: '/t/p.jpg' }]);
  assert.deepEqual(calls, [['animation', undefined], ['group', ['video', 'photo']]]);
});

test('reply text: the hidden "@user …" prefix is cut using display_text_range (code points)', () => {
  const reply = tweet([], {
    legacy: { full_text: '@alice @bob 😀 real text https://t.co/media', display_text_range: [12, 24], entities: { urls: [] } },
  });
  assert.equal(tweetText(reply), '😀 real text');
});

test('multi-video post: a video skipped as too large is retried alone with the size fallback', async () => {
  const calls = [];
  const provider = createXProvider({
    config: { ffmpegPath: 'ffmpeg', maxFileSizeBytes: 50 * 1024 * 1024 },
    resolveShortLink: async (d) => d,
    download: async (url, _dir, opts) => {
      calls.push([url, Boolean(opts.noPlaylist)]);
      if (!opts.noPlaylist) {
        await writeFile(path.join(opts.cwd, 'TweetResultByRestId.dump'), apiAnswer(tweet([photo('1'), video('2'), video('3')])));
        return { items: [{ type: 'video', path: '/t/2.mp4', size: 1 }], skippedTooLarge: true };
      }
      return { items: [{ type: 'video', path: '/t/3.mp4', size: 1 }], reduced: true, height: 480 };
    },
    get: async () => ({ status: 200, contentType: 'image/jpeg', body: Buffer.from('jpg') }),
  });
  const items = await provider.fetch(detectPlatform('https://x.com/u/status/100'), await fresh());
  assert.deepEqual(calls, [[canonicalXUrl('100'), false], [`${canonicalXUrl('100')}/video/3`, true]]); // 3rd item of the post
  assert.deepEqual(items.map((i) => i.path ?? 'photo').map((p) => (p.startsWith('/t/') ? p : 'photo')), ['photo', '/t/2.mp4', '/t/3.mp4']);
  assert.match(items.note, /smaller version \(up to 480p\)/);
});
