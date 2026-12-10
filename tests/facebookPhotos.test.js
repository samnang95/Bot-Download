import { addNote, note } from '../src/i18n/index.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readdir } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  downloadPhotos,
  extractPhotoUrls,
  decodeEntities,
  extractSetPhotoIds,
  fetchFacebookAlbum,
  fetchFacebookPhotos,
  fetchPostPage,
  isAllowedImageUrl,
  MAX_PHOTOS,
  mapLimit,
  photoKeyOf,
  planPhotos,
  readPostInfo,
  readPostText,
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

test('planPhotos: caps at MAX_PHOTOS', async () => {
  const html = Array.from({ length: 40 }, (_, i) => viewer(String(i + 1))).join(',');
  const { photos, total } = await planPhotos(html, { get: async () => assert.fail('no requests') });
  assert.equal(photos.length, MAX_PHOTOS);
  assert.equal(total, 40);
});

test('planPhotos typedOnly: ignores images not typed as Photo (e.g. video thumbnails)', async () => {
  const thumb = `"image":{"height":2048,"width":2048,"uri":"${esc(POST('5_55_5'))}"}`;
  const html = [viewer('1'), thumb].join(',');
  assert.equal((await planPhotos(html, {})).photos.length, 2);
  assert.deepEqual((await planPhotos(html, {}, { typedOnly: true })).photos.map((p) => p.fbid), ['1']);
});

test('single photo is upgraded via photo.php using the fbid after "__isNode":"Photo"', async () => {
  const post = `"media":{"__typename":"Photo","image":{"uri":"${esc(POST('9_1_9', 'p526x296'))}"},"url":"x","__isNode":"Photo","id":"42"}`;
  const get = async (u) => (u === 'https://www.facebook.com/photo.php?fbid=42' ? page(viewer('42', 2048)) : assert.fail(u));
  const { photos } = await planPhotos(post, { get });
  assert.deepEqual(photos.map((p) => [p.fbid, p.width]), [['42', 2048]]);
});

test('retries once when Facebook serves a lighter page', async () => {
  const light = `<meta property="og:image" content="${POST('9_1_9', 's600')}" />`;
  const full = [viewer('1'), viewer('2')].join(',');
  let calls = 0;
  const get = async (u, opts) => {
    if (u.includes('fbcdn')) return { status: 200, contentType: 'image/jpeg', body: Buffer.from('jpg') };
    calls++;
    return page(calls === 1 ? light : full);
  };
  const dir = await mkdtemp(path.join(os.tmpdir(), 'tbot-test-'));
  const items = await fetchFacebookPhotos('https://www.facebook.com/a/posts/1', dir, { get });
  assert.equal(items.length, 2);
  assert.equal(calls, 2);
});

test('album: all photos of the set, with the album title as text', async () => {
  const album = ['<meta property="og:title" content="Trip &amp; friends" />', 'photo\\/?fbid=1', 'photo\\/?fbid=2', small('1'), small('2')].join(',');
  const get = async (u) => {
    if (u.includes('fbcdn')) return { status: 200, contentType: 'image/jpeg', body: Buffer.from('jpg') };
    if (u.includes('media/set')) return page(album);
    const id = u.match(/fbid=(\d+)/)[1];
    return page(viewer(id, 2048));
  };
  const dir = await mkdtemp(path.join(os.tmpdir(), 'tbot-test-'));
  const items = await fetchFacebookAlbum('https://www.facebook.com/media/set/?set=a.1&type=3', dir, { get });
  assert.equal(items.length, 2);
  assert.equal(items.text, 'Trip & friends');
});

test('post text comes from og:description, entities decoded', () => {
  assert.equal(readPostText('<meta property="og:description" content="Hi &amp; &#x1f44b; &quot;x&quot;" />'), 'Hi & 👋 "x"');
  assert.equal(readPostText('nothing'), null);
  assert.equal(decodeEntities('&#xd83d;&bogus; &#9999999;'), '\ud83d&bogus; &#9999999;');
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

let lastPhotoOpts;
function provider({ video, photos }) {
  const calls = [];
  const p = createFacebookProvider({
    config: {},
    resolveShortLink: async (d) => d,
    downloadVideo: async (url) => {
      calls.push('video');
      return video(url);
    },
    fetchPhotos: async (url, _dir, opts) => {
      calls.push('photos');
      lastPhotoOpts = opts;
      return photos(url);
    },
    fetchAlbum: async () => {
      calls.push('album');
      return PHOTOS;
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

test('posts: video and photos are combined; photos alone when there is no video', async () => {
  const mixed = provider({ video: () => Object.assign([...VIDEO], { text: 'from video' }), photos: () => addNote(Object.assign([...PHOTOS], { text: 'from page' }), note('note.someOfPhotos', { n: 1, total: 2 })) });
  const items = await mixed.p.fetch(detectPlatform('https://www.facebook.com/a/posts/pfbid0x'), '/x');
  assert.deepEqual(items.map((i) => i.type), ['video', 'photo']);
  assert.equal(items.text, 'from page');
  assert.equal(items.note, '1 of 2 photos');
  assert.deepEqual(mixed.calls, ['video', 'photos']);

  const videoOnly = provider({ video: () => VIDEO, photos: () => { throw new NoMediaError(); } });
  assert.deepEqual(await videoOnly.p.fetch(detectPlatform('https://www.facebook.com/a/posts/pfbid0x'), '/x'), VIDEO);

  const photoPost = provider({ video: () => { throw new NoMediaError(); }, photos: () => PHOTOS });
  assert.equal(await photoPost.p.fetch(detectPlatform('https://www.facebook.com/a/posts/pfbid0x'), '/x'), PHOTOS);
  assert.deepEqual(photoPost.calls, ['video', 'photos']);
});

test('photo links go straight to photos; empty posts get the combined message', async () => {
  const { p, calls } = provider({ video: () => VIDEO, photos: () => PHOTOS });
  assert.equal(await p.fetch(detectPlatform('https://www.facebook.com/photo/?fbid=1'), '/x'), PHOTOS);
  assert.deepEqual(calls, ['photos']);

  const empty = provider({ video: () => { throw new NoMediaError(); }, photos: () => { throw new NoMediaError(); } });
  await assert.rejects(empty.p.fetch(detectPlatform('https://www.facebook.com/a/posts/1'), '/x'), (err) => err.key === NO_MEDIA_MESSAGE && /couldn't find a public video or photo in that post/.test(err.userMessage));
});

test('with a video present, photos are fetched typed-only; albums use the album fetcher', async () => {
  const { p, calls } = provider({ video: () => VIDEO, photos: () => PHOTOS });
  await p.fetch(detectPlatform('https://www.facebook.com/a/posts/1'), '/x');
  assert.deepEqual(lastPhotoOpts, { typedOnly: true });
  calls.length = 0;
  await p.fetch(detectPlatform('https://www.facebook.com/media/set/?set=a.123&type=3'), '/x');
  assert.deepEqual(calls, ['album']);
});

test('other video errors (e.g. private) do not trigger the photo fallback', async () => {
  const { p, calls } = provider({ video: () => { throw new PrivateContentError(); }, photos: () => PHOTOS });
  await assert.rejects(p.fetch(detectPlatform('https://www.facebook.com/a/posts/1'), '/x'), PrivateContentError);
  assert.deepEqual(calls, ['video']);
});

test('mapLimit keeps order and limits concurrency', async () => {
  let active = 0;
  let peak = 0;
  const out = await mapLimit([30, 10, 20, 5, 15], 2, async (ms, i) => {
    peak = Math.max(peak, ++active);
    await new Promise((r) => setTimeout(r, ms));
    active--;
    return i;
  });
  assert.deepEqual(out, [0, 1, 2, 3, 4]);
  assert.equal(peak, 2);
});

test('mapLimit stops starting new items after a failure', async () => {
  const started = [];
  await assert.rejects(
    mapLimit([0, 1, 2, 3, 4, 5, 6, 7], 2, async (x) => {
      started.push(x);
      await new Promise((r) => setTimeout(r, 5));
      if (x === 0) throw new Error('boom');
    }),
    /boom/,
  );
  await new Promise((r) => setTimeout(r, 30));
  assert.ok(started.length <= 3, `started ${started}`);
});

test('no retry for posts whose photos are just small', async () => {
  const smallOnly = `"image":{"height":960,"width":720,"uri":"${esc(POST('9_1_9'))}"},"__isMedia":"Photo","id":"1"`;
  let pages = 0;
  const get = async (u) => {
    if (u.includes('fbcdn')) return { status: 200, contentType: 'image/jpeg', body: Buffer.from('jpg') };
    pages++;
    return page(smallOnly); // post page and photo.php both only have the small version
  };
  const dir = await mkdtemp(path.join(os.tmpdir(), 'tbot-test-'));
  const items = await fetchFacebookPhotos('https://www.facebook.com/a/posts/1', dir, { get });
  assert.equal(items.length, 1);
  assert.equal(pages, 2, 'post page + one photo.php upgrade attempt, no retry');
});

test('a random login wall on the first load is retried once', async () => {
  let pages = 0;
  const get = async (u) => {
    if (u.includes('fbcdn')) return { status: 200, contentType: 'image/jpeg', body: Buffer.from('jpg') };
    pages++;
    return page(pages === 1 ? '<form id="login_form">' : viewer('1'));
  };
  const dir = await mkdtemp(path.join(os.tmpdir(), 'tbot-test-'));
  assert.equal((await fetchFacebookPhotos('https://www.facebook.com/a/posts/1', dir, { get })).length, 1);
  assert.equal(pages, 2);
});
