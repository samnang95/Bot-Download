import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  bestImageUrl,
  canonicalInstagramUrl,
  createInstagramProvider,
  isAllowedInstagramImage,
  postItems,
  readPostMedia,
} from '../src/providers/instagram.js';
import { detectPlatform } from '../src/services/platformDetector.js';
import { checkRedirect } from '../src/services/linkResolver.js';
import { classifyError } from '../src/engines/ytdlp.js';
import { MediaTooLargeError, NoMediaError, PrivateContentError } from '../src/errors/index.js';

const CDN = 'https://instagram.fpnh10-1.fna.fbcdn.net/v/t51.2885-15/123_456_n.jpg';
const img = (stp, extra = {}) => ({ url: `${CDN}?stp=${stp}&_nc_ht=x`, ...extra });
const photoNode = (code) => ({
  code,
  media_type: 1,
  image_versions2: {
    candidates: [img(`dst-jpegr_e35_p1080x1080_${code}`), img(`dst-jpegr_e35_${code}`), img(`c0.240.1440.1440a_dst-jpegr_e35_s1080x1080_${code}`)],
  },
});
const videoNode = (code) => ({ code, media_type: 2, video_versions: [{ type: 101 }], image_versions2: { candidates: [img('x', { width: 720, height: 960 })] } });
// What Instagram's logged-out API answers (and yt-dlp saves with --write-pages).
const apiAnswer = (media) => JSON.stringify({ data: { xig_polaris_media: { if_not_gated_logged_out: media } } });

test('image urls from post data must be https on Instagram/Facebook CDNs', () => {
  assert.ok(isAllowedInstagramImage(CDN));
  assert.ok(isAllowedInstagramImage('https://scontent.cdninstagram.com/v/a.jpg'));
  for (const bad of ['http://scontent.cdninstagram.com/a.jpg', 'https://cdninstagram.com.evil.com/a.jpg', 'https://evilfbcdn.net/a.jpg', 'https://169.254.169.254/', 'x']) {
    assert.equal(isAllowedInstagramImage(bad), false, bad);
  }
});

test('picks the original, uncropped photo (no size in its URL) over resized or square-cropped ones', () => {
  assert.match(bestImageUrl(photoNode('A')), /stp=dst-jpegr_e35_A&/);
  // known sizes: largest wins
  const sized = { image_versions2: { candidates: [img('a', { width: 480, height: 640 }), img('b', { width: 720, height: 960 })] } };
  assert.match(bestImageUrl(sized), /stp=b&/);
  // disallowed hosts are never used
  assert.equal(bestImageUrl({ image_versions2: { candidates: [{ url: 'https://evil.example/a.jpg' }] } }), null);
});

test('post items keep carousel order and tell photos from videos', () => {
  const items = postItems({ code: 'P', media_type: 8, carousel_media: [photoNode('a'), videoNode('b'), photoNode('c')] });
  assert.deepEqual(items.map((i) => [i.type, i.key]), [['photo', 'a'], ['video', 'b'], ['photo', 'c']]);
  assert.deepEqual(postItems(photoNode('single')).map((i) => i.type), ['photo']);
});

test('reads the post from the API answer or from JSON in the post page', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'tbot-test-'));
  await writeFile(path.join(dir, 'P_api_graphql.dump'), apiAnswer({ code: 'P', media_type: 1 }));
  assert.equal((await readPostMedia(dir, 'P')).code, 'P');

  const dir2 = await mkdtemp(path.join(os.tmpdir(), 'tbot-test-'));
  const page = `<html><script type="application/json" data-sjs>{"require":[["x",{"__bbox":{"result":${apiAnswer({ code: 'Q', media_type: 1 })}}}]]}</script></html>`;
  await writeFile(path.join(dir2, 'page.dump'), page);
  assert.equal((await readPostMedia(dir2, 'Q')).code, 'Q');
  assert.equal(await readPostMedia(path.join(dir2, 'missing'), 'Q'), null);
});

function setup({ media, download, get }) {
  const calls = [];
  const provider = createInstagramProvider({
    config: { ffmpegPath: 'ffmpeg', maxFileSizeBytes: 50 * 1024 * 1024 },
    resolveShortLink: async (d) => d,
    download: async (url, dir, opts) => {
      calls.push({ url, opts });
      if (media) await writeFile(path.join(opts.cwd, 'graphql.dump'), apiAnswer(media));
      return download(url, dir, opts);
    },
    get: get ?? (async () => ({ status: 200, contentType: 'image/jpeg', body: Buffer.from('jpg') })),
  });
  return { provider, calls };
}

test('reel: the yt-dlp video with the caption from post data', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'tbot-test-'));
  const { provider, calls } = setup({
    media: { ...videoNode('R1'), caption: { text: ' hello ' } },
    download: async () => ({ items: [{ type: 'video', path: '/t/R1.mp4', size: 1 }], description: null }),
  });
  const items = await provider.fetch(detectPlatform('https://www.instagram.com/reel/R1/?igsh=x'), dir, { maxHeight: 480 });
  assert.deepEqual(items.map((i) => i.path), ['/t/R1.mp4']);
  assert.equal(items.text, 'hello');
  assert.equal(calls[0].url, canonicalInstagramUrl('R1'));
  assert.equal(calls[0].opts.maxHeight, 480);
  assert.equal(calls[0].opts.skipNoFormats, true);
  assert.equal(calls[0].opts.writePages, true);
});

test('single photo post: yt-dlp finds no video, the photo comes from post data', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'tbot-test-'));
  const { provider } = setup({ media: photoNode('P1'), download: async () => ({ items: [], description: null }) });
  const items = await provider.fetch(detectPlatform('https://www.instagram.com/p/P1/'), dir);
  assert.deepEqual(items.map((i) => i.type), ['photo']);
  assert.equal(items[0].key, undefined); // internal matching key is not passed on
});

test('mixed carousel: photos and videos in the post order; a failed photo gives an "N of M" note', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'tbot-test-'));
  const media = { code: 'C', media_type: 8, carousel_media: [photoNode('a'), videoNode('b'), photoNode('c'), videoNode('d'), photoNode('e')] };
  const { provider } = setup({
    media,
    download: async () => ({
      items: [
        { type: 'video', path: '/t/d.h264.mp4', size: 1 },
        { type: 'video', path: '/t/b.mp4', size: 1 },
      ],
      description: null,
    }),
    get: async (u) => {
      if (u.includes('_e&')) throw new Error('ECONNRESET');
      return { status: 200, contentType: 'image/jpeg', body: Buffer.from('jpg') };
    },
  });
  const items = await provider.fetch(detectPlatform('https://www.instagram.com/p/C/'), dir);
  assert.deepEqual(items.map((i) => (i.type === 'video' ? i.path : i.type)), ['photo', '/t/b.mp4', 'photo', '/t/d.h264.mp4']);
  assert.equal(items.note, '4 of 5 items');
});

test('errors: video-only post passes on the download error; photos still sent when a video is too large', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'tbot-test-'));
  const tooLarge = async () => { throw new MediaTooLargeError(1); };
  const reel = setup({ media: videoNode('V'), download: tooLarge });
  await assert.rejects(reel.provider.fetch(detectPlatform('https://www.instagram.com/reel/V/'), dir), MediaTooLargeError);

  const mixed = setup({ media: { code: 'M', carousel_media: [photoNode('a'), videoNode('b')] }, download: tooLarge });
  const items = await mixed.provider.fetch(detectPlatform('https://www.instagram.com/p/M/'), await mkdtemp(path.join(os.tmpdir(), 'tbot-test-')));
  assert.deepEqual(items.map((i) => i.type), ['photo']);
  assert.equal(items.note, '1 of 2 items');

  const fresh = () => mkdtemp(path.join(os.tmpdir(), 'tbot-test-')); // each job has its own folder
  const priv = setup({ media: null, download: async () => { throw new PrivateContentError(); } });
  await assert.rejects(priv.provider.fetch(detectPlatform('https://www.instagram.com/p/X/'), await fresh()), PrivateContentError);
  const empty = setup({ media: null, download: async () => ({ items: [], description: null }) });
  await assert.rejects(empty.provider.fetch(detectPlatform('https://www.instagram.com/p/Y/'), await fresh()), NoMediaError);
});

test('stories and highlights are recognized (the provider asks for a login); shared /s/ links need one', () => {
  const kinds = [
    ['https://www.instagram.com/stories/someone/3570766765028588805/', 'story', '3570766765028588805'],
    ['https://www.instagram.com/stories/highlights/18090946048123978/', 'highlight', '18090946048123978'],
    ['https://www.instagram.com/stories/some.one/', 'stories', 'some.one'],
  ];
  for (const [u, kind, id] of kinds) {
    const d = detectPlatform(u);
    assert.deepEqual([d.ok, d.kind, d.id], [true, kind, id], u);
  }
  assert.equal(detectPlatform('https://www.instagram.com/s/aGlnaGxpZ2h0OjE4MDkw').reason, 'login_required');
  assert.throws(() => checkRedirect('https://www.instagram.com/accounts/login/?next=x', 'https://www.instagram.com/share/abc', 'instagram'), PrivateContentError);
  const err = classifyError('ERROR: [Instagram] X: The webpage request was redirected to the login page. You have exceeded the rate-limit for accessing posts anonymously');
  assert.match(err.userMessage, /Instagram is limiting downloads/);
});

test('a failed photo never throws away the videos that downloaded', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'tbot-test-'));
  const { provider } = setup({
    media: { code: 'F', carousel_media: [photoNode('a'), videoNode('b')] },
    download: async () => ({ items: [{ type: 'video', path: '/t/b.mp4', size: 1 }], description: null }),
    get: async () => { throw Object.assign(new Error('too big'), { tooLarge: true }); },
  });
  const items = await provider.fetch(detectPlatform('https://www.instagram.com/p/F/'), dir);
  assert.deepEqual(items.map((i) => i.path), ['/t/b.mp4']);
  assert.equal(items.note, '1 of 2 items');
});
