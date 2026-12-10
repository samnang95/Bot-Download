import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  bestImage,
  canonicalPinterestUrl,
  createPinterestProvider,
  fetchPin,
  isAllowedPinterestImage,
  isExternalVideo,
  pinApiUrl,
  pinHasVideo,
  pinImages,
  pinText,
} from '../src/providers/pinterest.js';
import { detectPlatform } from '../src/services/platformDetector.js';
import { checkRedirect } from '../src/services/linkResolver.js';
import { DownloadTimeoutError, MediaTooLargeError, NoMediaError, userMessageFor } from '../src/errors/index.js';

const img = (name, size = 'originals', width = 1080) => ({ url: `https://i.pinimg.com/${size}/aa/bb/${name}`, width });
const sizes = (name) => ({ '236x': img(name, '236x', 236), '736x': img(name, '736x', 736), orig: img(name) });
const ok = (data) => ({ status: 200, body: Buffer.from(JSON.stringify({ resource_response: { data } })) });

test('detects pins, pin.it short links and app share links; boards are rejected', () => {
  const pins = [
    'https://www.pinterest.com/pin/664281013778109217/',
    'https://pinterest.com/pin/664281013778109217',
    'https://co.pinterest.com/pin/664281013778109217/',
    'https://www.pinterest.co.uk/pin/664281013778109217/',
    'https://pinterest.com/pin/blue-lagoon-pedi-nails--2885187256207927',
    'https://www.pinterest.com/pin/664281013778109217/sent/?invite_code=abc&sender=1',
  ];
  for (const u of pins) {
    const d = detectPlatform(u);
    assert.equal(d.ok, true, u);
    assert.equal(d.platform, 'pinterest', u);
    assert.equal(d.kind, 'pin', u);
    assert.equal(d.short, false, u);
  }
  assert.equal(detectPlatform('https://pinterest.com/pin/blue-lagoon--2885187256207927').id, '2885187256207927');

  const short = detectPlatform('https://pin.it/4Abc12De');
  assert.equal(short.short, true);
  assert.equal(short.id, '4Abc12De');
  assert.equal(detectPlatform('https://api.pinterest.com/url_shortener/4Abc12De/redirect/').short, true);

  for (const u of ['https://www.pinterest.com/someone/cool-board/', 'https://www.pinterest.com/', 'https://www.pinterest.com/pin/abc/']) {
    assert.equal(detectPlatform(u).reason, 'unsupported_content', u);
  }
  assert.equal(detectPlatform('https://pinterest.com.evil.com/pin/664281013778109217/').reason, 'unsupported_platform');
});

test('pin.it redirects must stay on Pinterest', () => {
  const d = checkRedirect('https://www.pinterest.com/pin/123456789/sent/?invite_code=x', 'https://api.pinterest.com/url_shortener/a/redirect/', 'pinterest');
  assert.equal(d.kind, 'pin');
  assert.equal(d.id, '123456789');
  assert.throws(() => checkRedirect('https://www.pinterest.com', 'https://api.pinterest.com/url_shortener/a/redirect/', 'pinterest'), NoMediaError);
  assert.throws(() => checkRedirect('https://evil.example/pin/1/', 'https://pin.it/a', 'pinterest'));
});

test('image URLs: only i.pinimg.com over https; original first, 736x as fallback, no GIFs', () => {
  assert.equal(isAllowedPinterestImage('https://i.pinimg.com/originals/a.jpg'), true);
  for (const u of ['http://i.pinimg.com/a.jpg', 'https://i.pinimg.com:8443/a.jpg', 'https://evil.com/i.pinimg.com/a.jpg', 'https://x.i.pinimg.com.evil/a.jpg', 'nope']) {
    assert.equal(isAllowedPinterestImage(u), false, u);
  }
  assert.deepEqual(bestImage(sizes('a.jpg')), { url: img('a.jpg').url, fallback: img('a.jpg', '736x').url });
  // GIF original: the JPEG sizes are used instead
  const gif = { orig: img('a.gif'), '736x': img('a.jpg', '736x', 736), '236x': img('a.jpg', '236x', 236) };
  assert.equal(bestImage(gif).url, img('a.jpg', '736x').url);
  assert.equal(bestImage({ orig: { url: 'https://evil.com/a.jpg' } }), null);
  assert.equal(bestImage(null), null);
});

test('pin data: video, external video, carousel, idea pin pages, single image, text', () => {
  assert.equal(pinHasVideo({ videos: { video_list: { V_720P: { url: 'https://v1.pinimg.com/v.mp4' } } } }), true);
  assert.equal(pinHasVideo({ story_pin_data: { pages: [{ blocks: [{ video: { video_list: { V_EXP7: {} } } }] }] } }), true);
  assert.equal(pinHasVideo({ videos: null, images: sizes('a.jpg') }), false);
  assert.equal(isExternalVideo({ domain: 'youtube.com', embed: { src: 'https://www.youtube.com/embed/x' } }), true);
  assert.equal(isExternalVideo({ domain: 'Uploaded by user', embed: { src: 'x' } }), false);

  const carousel = pinImages({ images: sizes('cover.jpg'), carousel_data: { carousel_slots: [{ images: sizes('1.jpg') }, { images: sizes('2.jpg') }] } });
  assert.deepEqual(carousel.images.map((i) => [i.url, i.key]), [[img('1.jpg').url, 0], [img('2.jpg').url, 1]]);
  assert.equal(carousel.total, 2);

  const idea = pinImages({
    images: sizes('cover.jpg'),
    story_pin_data: { pages: [{ blocks: [{ type: 'story_pin_image_block', image: { images: { originals: img('p1.jpg'), '736x': img('p1.jpg', '736x', 736) } } }] }, { blocks: [{ text: 'hi' }] }, { blocks: [{ image: { images: sizes('p2.jpg') } }] }] },
  });
  assert.deepEqual(idea.images.map((i) => i.url), [img('p1.jpg').url, img('p2.jpg').url]);

  assert.deepEqual(pinImages({ images: sizes('one.jpg') }).images.map((i) => i.url), [img('one.jpg').url]);
  assert.equal(pinImages({}).images.length, 0);

  assert.equal(pinText({ title: '  ', grid_title: 'Grid', description: 'Desc' }), 'Grid');
  assert.equal(pinText({ title: '', description: ' Desc ' }), 'Desc');
  assert.equal(pinText({}), null);
});

test('fetchPin: public endpoint, 404 means not found, timeouts are typed', async () => {
  let asked;
  const data = await fetchPin('123', {
    get: async (url, opts) => {
      asked = { url, opts };
      return ok({ id: '123' });
    },
  });
  assert.equal(data.id, '123');
  assert.equal(asked.url, pinApiUrl('123'));
  assert.ok(asked.url.startsWith('https://www.pinterest.com/resource/PinResource/get/'));
  assert.equal(asked.opts.headers['X-Pinterest-PWS-Handler'], 'www/[username].js');

  const nf = await fetchPin('1', { get: async () => ({ status: 404, body: Buffer.from('{}') }) }).catch((e) => e);
  assert.ok(nf instanceof NoMediaError);
  assert.equal(nf.key, 'error.notFound');
  await assert.rejects(fetchPin('1', { get: async () => ok(null) }), NoMediaError);
  await assert.rejects(
    fetchPin('1', {
      get: async () => {
        throw Object.assign(new Error('timeout'), { timedOut: true });
      },
    }),
    DownloadTimeoutError,
  );
});

const pinDetection = detectPlatform('https://www.pinterest.com/pin/664281013778109217/');
const provider = (data, extra = {}) =>
  createPinterestProvider({
    config: { maxFileSizeBytes: 50 * 1024 * 1024, ffmpegPath: 'ffmpeg' },
    resolveShortLink: async (d) => d,
    get: async (url) => (url.startsWith('https://www.pinterest.com/resource/') ? ok(data) : extra.image(url)),
    download: extra.download ?? (async () => assert.fail('no video download expected')),
  });

test('provider: video pins go through yt-dlp with the pin text as caption', async () => {
  const calls = [];
  const p = provider(
    { title: 'Origami', videos: { video_list: { V_720P: {} } } },
    {
      download: async (url, _dir, opts) => {
        calls.push({ url, opts });
        return { items: [{ type: 'video', path: '/t/v.mp4', size: 1 }], reduced: true, height: 480 };
      },
    },
  );
  const items = await p.fetch(pinDetection, '/tmp', { maxHeight: 1080 });
  assert.equal(calls[0].url, canonicalPinterestUrl('664281013778109217'));
  assert.deepEqual(calls[0].opts.extractors, ['Pinterest']);
  assert.equal(calls[0].opts.noPlaylist, true);
  assert.equal(calls[0].opts.maxHeight, 1080);
  assert.equal(items.text, 'Origami');
  assert.match(items.note, /smaller version \(up to 480p\)/);
});

test('provider: photos in order; a failed original is retried at 736 px', async (t) => {
  const { mkdtemp, rm } = await import('node:fs/promises');
  const os = await import('node:os');
  const path = await import('node:path');
  const dir = await mkdtemp(path.join(os.tmpdir(), 'pin-test-'));
  t.after(() => rm(dir, { recursive: true, force: true }));

  const jpeg = { status: 200, contentType: 'image/jpeg', body: Buffer.from([0xff, 0xd8, 0xff]) };
  const asked = [];
  const p = provider(
    { description: 'Two pictures', carousel_data: { carousel_slots: [{ images: sizes('1.jpg') }, { images: sizes('2.jpg') }] } },
    {
      image: async (url) => {
        asked.push(url);
        if (url === img('1.jpg').url) throw Object.assign(new Error('too large'), { tooLarge: true });
        return jpeg;
      },
    },
  );
  const photos = await p.fetch(pinDetection, dir);
  assert.equal(photos.length, 2);
  assert.deepEqual(photos.map((x) => x.key), [0, 1]);
  assert.ok(photos[0].path.includes('photo-small'));
  assert.ok(asked.includes(img('1.jpg', '736x').url));
  assert.equal(photos.text, 'Two pictures');
  assert.equal(photos.note, undefined);
});

test('provider: errors for external videos, non-pins, no media and all images failing', async () => {
  const external = provider({ domain: 'youtube.com', embed: { src: 'https://www.youtube.com/embed/x' }, images: sizes('a.jpg') });
  const e1 = await external.fetch(pinDetection, '/tmp').catch((e) => e);
  assert.ok(e1 instanceof NoMediaError);
  assert.match(userMessageFor(e1, 'en'), /video from another website/);
  assert.match(userMessageFor(e1, 'km'), /Pinterest/);

  const notPin = await provider({}).fetch({ ...pinDetection, kind: 'share' }, '/tmp').catch((e) => e);
  assert.equal(notPin.key, 'error.notAPost.pinterest');

  await assert.rejects(provider({ images: {} }).fetch(pinDetection, '/tmp'), NoMediaError);

  const tooBig = provider(
    { images: sizes('a.jpg') },
    {
      image: async () => {
        throw Object.assign(new Error('too large'), { tooLarge: true });
      },
    },
  );
  await assert.rejects(tooBig.fetch(pinDetection, '/tmp'), MediaTooLargeError);
});
