import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readdir } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  downloadPhotos,
  extractPhotoUrls,
  extractSetPhotoIds,
  fetchFacebookPhotos,
  fetchPostPage,
  isAllowedImageUrl,
  MAX_PHOTOS,
  photoKeyOf,
  planPhotos,
  readPostInfo,
} from '../src/providers/facebookPhotos.js';
import { createFacebookProvider, NO_MEDIA_MESSAGE } from '../src/providers/facebook.js';
import { detectPlatform } from '../src/services/platformDetector.js';
import { DownloadError, DownloadTimeoutError, NoMediaError, PrivateContentError, UnsupportedUrlError } from '../src/errors/index.js';

// JSON inside Facebook pages escapes "/" as "\/".
const esc = (u) => u.replace(/\//g, '\\/');
const POST = (id, q = 's2048') => `https://scontent.xx.fbcdn.net/v/t39.30808-6/${id}_n.jpg?stp=${q}&oh=1`;
const page = (body) => ({ status: 200, contentType: 'text/html', body: Buffer.from(body) });
const AVATAR = 'https://scontent.xx.fbcdn.net/v/t39.30808-1/111_222_333_n.jpg?stp=s40';

test('extracts full-size viewer_image photos, deduped, in order, avatars ignored', () => {
  const html = [
    `"profile_picture":{"uri":"${esc(AVATAR)}"}`,
    `"image":{"uri":"${esc(POST('1_2_3', 's600'))}"}`,
    `"viewer_image":{"height":2048,"width":1366,"uri":"${esc(POST('1_2_3'))}"}`,
    `"viewer_image":{"height":2048,"width":1365,"uri":"${esc(POST('4_5_6'))}"}`,
    `"viewer_image":{"height":2048,"width":1366,"uri":"${esc(POST('1_2_3'))}"}`,
  ].join(',');
  const photos = extractPhotoUrls(html);
  assert.deepEqual(photos.map((p) => [p.width, p.height]), [[1366, 2048], [1365, 2048]]);
  assert.ok(photos.every((p) => p.url.startsWith('https://scontent.xx.fbcdn.net/v/t39.30808-6/')));
});

test('falls back to post "image" entries, then og:image', () => {
  assert.equal(extractPhotoUrls(`"image":{"uri":"${esc(POST('7_8_9'))}"},"image":{"uri":"${esc(AVATAR)}"}`).length, 1);
  const og = `<meta property="og:image" content="${POST('7_8_9').replace(/&/g, '&amp;')}" />`;
  assert.equal(extractPhotoUrls(og)[0].url, POST('7_8_9'));
  // A page whose only image is a profile picture has no post photos.
  assert.deepEqual(extractPhotoUrls(`<meta property="og:image" content="${AVATAR}" />`), []);
});

test('same photo at different sizes has the same key', () => {
  assert.equal(photoKeyOf(POST('1_2_3', 's600')), photoKeyOf(POST('1_2_3')));
  assert.notEqual(photoKeyOf(POST('1_2_3')), photoKeyOf(POST('1_2_4')));
});

test('reads the real photo id (fbid) that follows the image objects', () => {
  const html = `{"__typename":"Photo","image":{"uri":"${esc(POST('1_2_3', 's600'))}"},"viewer_image":{"height":2048,"width":1366,"uri":"${esc(POST('1_2_3'))}"},"__isMedia":"Photo","id":"777"}`;
  assert.deepEqual(extractPhotoUrls(html).map((p) => [p.fbid, p.width]), [['777', 1366]]);
});

test('reads photo count and set token from the post page', () => {
  const html = '"frame_sublayout_subattachments":{"count":15,"nodes":[]},"five_photos_subattachments":{"count":15},"mediaset_token":"pcb.123"';
  assert.deepEqual(readPostInfo(html), { total: 15, setToken: 'pcb.123' });
  assert.deepEqual(readPostInfo('nothing'), { total: 0, setToken: null });
  assert.deepEqual(extractSetPhotoIds('"url":"https:\\/\\/www.facebook.com\\/photo\\/?fbid=11&set=x" photo/?fbid=22 photo\\/?fbid=11'), ['11', '22']);
});

const viewer = (id, w = 1366) => `"viewer_image":{"height":2048,"width":${w},"uri":"${esc(POST(`9_${id}_9`))}"},"__isMedia":"Photo","id":"${id}"`;
const small = (id) => `"image":{"uri":"${esc(POST(`9_${id}_9`, 'p526x296'))}"},"__isMedia":"Photo","id":"${id}"`;

test('planPhotos: adds the rest of the set and upgrades small photos via their photo page', async () => {
  const post = [viewer('1'), viewer('2'), '"five_photos_subattachments":{"count":4}', '"mediaset_token":"pcb.7"'].join(',');
  const pages = {
    'https://www.facebook.com/media/set/?set=pcb.7&type=3': ['photo\\/?fbid=1', 'photo\\/?fbid=2', 'photo\\/?fbid=3', 'photo\\/?fbid=4', small('3'), small('4')].join(','),
    'https://www.facebook.com/photo.php?fbid=3': viewer('3', 1500),
    // photo 4's page fails: keep the small version
  };
  const requested = [];
  const get = async (u) => {
    requested.push(u);
    return pages[u] ? page(pages[u]) : { status: 500, body: Buffer.alloc(0) };
  };
  const { photos, total } = await planPhotos(post, { get });
  assert.equal(total, 4);
  assert.deepEqual(photos.map((p) => [p.fbid, p.width]), [['1', 1366], ['2', 1366], ['3', 1500], ['4', 0]]);
  assert.ok(!requested.some((u) => u.includes('fbid=1') || u.includes('fbid=2')), 'full-size photos are not re-fetched');
});

test('planPhotos: caps at one Telegram album', async () => {
  const html = Array.from({ length: 15 }, (_, i) => viewer(String(i + 1))).join(',');
  const { photos, total } = await planPhotos(html, { get: async () => assert.fail('no requests') });
  assert.equal(photos.length, MAX_PHOTOS);
  assert.equal(total, 15);
});

test('whole photo job has one time budget', async () => {
  const slow = (u, opts) => new Promise((_, reject) => setTimeout(() => reject(Object.assign(new Error('t'), { timedOut: true })), opts.deadlineMs));
  const started = Date.now();
  await assert.rejects(
    fetchFacebookPhotos('https://www.facebook.com/a/posts/1', '/tmp', { budgetMs: 100, get: slow }),
    DownloadTimeoutError,
  );
  assert.ok(Date.now() - started < 1000);
});

test('image urls from page content must be https on fbcdn.net', () => {
  assert.ok(isAllowedImageUrl(POST('1_2_3')));
  for (const bad of [
    'http://scontent.xx.fbcdn.net/v/t39.30808-6/1_2_3_n.jpg',
    'https://fbcdn.net.evil.com/v/t39.30808-6/1_2_3_n.jpg',
    'https://evilfbcdn.net/v/t39.30808-6/1_2_3_n.jpg',
    'https://scontent.fbcdn.net:8443/v/t39.30808-6/1_2_3_n.jpg',
    'https://169.254.169.254/latest/meta-data',
    'not a url',
  ]) {
    assert.equal(isAllowedImageUrl(bad), false, bad);
  }
  // Disallowed hosts are dropped even when they look like post photos.
  const html = `"viewer_image":{"height":1,"width":1,"uri":"${esc('https://evil.example/v/t39.30808-6/1_2_3_n.jpg')}"}`;
  assert.deepEqual(extractPhotoUrls(html), []);
});

test('post page: follows redirects only within Facebook', async () => {
  const start = 'https://www.facebook.com/someone/posts/123';
  const html = await fetchPostPage(start, {
    get: async (u) =>
      u === start ? { status: 302, location: '/permalink.php?story_fbid=123&id=4', body: Buffer.alloc(0) } : page('ok'),
  });
  assert.equal(html, 'ok');

  await assert.rejects(
    fetchPostPage(start, { get: async () => ({ status: 302, location: 'https://evil.example/', body: Buffer.alloc(0) }) }),
    UnsupportedUrlError,
  );
  await assert.rejects(
    fetchPostPage(start, { get: async () => ({ status: 302, location: '/login/?next=x', body: Buffer.alloc(0) }) }),
    PrivateContentError,
  );
  await assert.rejects(fetchPostPage(start, { get: async () => ({ status: 404, body: Buffer.alloc(0) }) }), NoMediaError);
  await assert.rejects(fetchPostPage(start, { get: async () => page('<form id="login_form">') }), PrivateContentError);
  await assert.rejects(fetchPostPage(start, { get: async () => { throw new Error('net'); } }), DownloadError);
});

test('downloadPhotos writes only real images from allowed hosts', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'tbot-test-'));
  const items = await downloadPhotos(
    [
      { url: POST('1_2_3') },
      { url: POST('4_5_6') },
      { url: 'https://evil.example/x.jpg' },
    ],
    dir,
    {
      get: async (u) =>
        u.includes('1_2_3')
          ? { status: 200, contentType: 'image/jpeg', body: Buffer.from('jpg') }
          : { status: 200, contentType: 'text/html', body: Buffer.from('<html>') },
    },
  );
  assert.deepEqual(items.map((i) => path.basename(i.path)), ['photo-01.jpg']);
  assert.deepEqual(await readdir(dir), ['photo-01.jpg']);
});

function provider({ video, photos }) {
  const calls = [];
  const p = createFacebookProvider({
    config: {},
    resolveShortLink: async (d) => d,
    downloadVideo: async (url) => {
      calls.push('video');
      return video(url);
    },
    fetchPhotos: async (url) => {
      calls.push('photos');
      return photos(url);
    },
  });
  return { p, calls };
}

const VIDEO = [{ type: 'video', path: '/x/v.mp4', size: 1 }];
const PHOTOS = [{ type: 'photo', path: '/x/p.jpg', size: 1 }];

test('reels and videos never fall back to photos', async () => {
  const { p, calls } = provider({ video: () => { throw new NoMediaError(); }, photos: () => PHOTOS });
  await assert.rejects(p.fetch(detectPlatform('https://www.facebook.com/reel/1'), '/x'), NoMediaError);
  assert.deepEqual(calls, ['video']);
});

test('posts: video first, then photos when there is no video', async () => {
  const withVideo = provider({ video: () => VIDEO, photos: () => PHOTOS });
  assert.equal(await withVideo.p.fetch(detectPlatform('https://www.facebook.com/a/posts/pfbid0x'), '/x'), VIDEO);
  assert.deepEqual(withVideo.calls, ['video']);

  const photoPost = provider({ video: () => { throw new NoMediaError(); }, photos: () => PHOTOS });
  assert.equal(await photoPost.p.fetch(detectPlatform('https://www.facebook.com/a/posts/pfbid0x'), '/x'), PHOTOS);
  assert.deepEqual(photoPost.calls, ['video', 'photos']);
});

test('photo links go straight to photos; empty posts get the combined message', async () => {
  const { p, calls } = provider({ video: () => VIDEO, photos: () => PHOTOS });
  assert.equal(await p.fetch(detectPlatform('https://www.facebook.com/photo/?fbid=1'), '/x'), PHOTOS);
  assert.deepEqual(calls, ['photos']);

  const empty = provider({ video: () => { throw new NoMediaError(); }, photos: () => { throw new NoMediaError(); } });
  await assert.rejects(empty.p.fetch(detectPlatform('https://www.facebook.com/a/posts/1'), '/x'), (err) => err.userMessage === NO_MEDIA_MESSAGE);
});

test('other video errors (e.g. private) do not trigger the photo fallback', async () => {
  const { p, calls } = provider({ video: () => { throw new PrivateContentError(); }, photos: () => PHOTOS });
  await assert.rejects(p.fetch(detectPlatform('https://www.facebook.com/a/posts/1'), '/x'), PrivateContentError);
  assert.deepEqual(calls, ['video']);
});
