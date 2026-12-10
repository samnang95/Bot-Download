import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { detectPlatform } from '../src/services/platformDetector.js';
import { downloadMediaList, fetchPage, hostAllowed } from '../src/providers/common/direct.js';
import { findThreadsPost, isAllowedThreadsMedia, threadsMedia } from '../src/providers/threads.js';
import { linkedInImages, linkedInText, linkedInVideo, mainCard } from '../src/providers/linkedin.js';
import { findTumblrPost, tumblrBlog, tumblrMedia, tumblrState, tumblrText } from '../src/providers/tumblr.js';
import { createSnapchatProvider, spotlightVideo, storySnaps } from '../src/providers/snapchat.js';
import { DownloadTimeoutError, NoMediaError, PrivateContentError, UnsupportedUrlError } from '../src/errors/index.js';

test('detects Threads, LinkedIn, Snapchat and Tumblr links', () => {
  const cases = [
    ['https://www.threads.com/@zuck/post/DgfgliqGxvH', 'threads', 'post', 'DgfgliqGxvH'],
    ['https://www.threads.net/@some.user/post/DgqUeutEh_9/media', 'threads', 'post', 'DgqUeutEh_9'],
    ['https://www.threads.com/t/DgqUeutEh_9', 'threads', 'post', 'DgqUeutEh_9'],
    ['https://www.linkedin.com/posts/nasa_seven-images-activity-7535803143893430273-N9hy', 'linkedin', 'post', '7535803143893430273'],
    ['https://www.snapchat.com/spotlight/W7_EDlXWTBiXAEEniNoMPwAAYYWtidGhudGZp', 'snapchat', 'spotlight', 'W7_EDlXWTBiXAEEniNoMPwAAYYWtidGhudGZp'],
    ['https://www.snapchat.com/@nasa/spotlight/W7_EDlXWTBiXAEEniNoMPwAAYYWtidGhudGZp', 'snapchat', 'spotlight', 'W7_EDlXWTBiXAEEniNoMPwAAYYWtidGhudGZp'],
    ['https://www.snapchat.com/@nasa/highlight/ddf02468-ae16-4fc6-b1bc-bde7e1e22218', 'snapchat', 'highlight', 'ddf02468-ae16-4fc6-b1bc-bde7e1e22218'],
    ['https://www.snapchat.com/add/nasa', 'snapchat', 'profile', 'nasa'],
    ['https://maskofthedragon.tumblr.com/post/626907179849564160/mona-talking', 'tumblr', 'post', '626907179849564160'],
    ['https://www.tumblr.com/staff/828009069026721792', 'tumblr', 'post', '828009069026721792'],
    ['https://www.tumblr.com/staff/828009069026721792/some-slug?source=share', 'tumblr', 'post', '828009069026721792'],
  ];
  for (const [u, platform, kind, id] of cases) {
    const d = detectPlatform(u);
    assert.equal(d.ok, true, u);
    assert.deepEqual([d.platform, d.kind, d.id], [platform, kind, id], u);
  }
  assert.equal(detectPlatform('https://t.snapchat.com/AbC123').short, true);
  assert.equal(detectPlatform('https://tmblr.co/ZAbC123').short, true);
  for (const u of ['https://www.threads.com/@zuck', 'https://www.tumblr.com/staff', 'https://www.snapchat.com/']) {
    assert.equal(detectPlatform(u).reason, 'unsupported_content', u);
  }
  assert.equal(tumblrBlog('https://maskofthedragon.tumblr.com/post/1'), 'maskofthedragon');
  assert.equal(tumblrBlog('https://www.tumblr.com/staff/1/slug'), 'staff');
});

test('media hosts: https only, exact domain or subdomain', () => {
  assert.equal(hostAllowed('https://scontent.cdninstagram.com/a.jpg', ['cdninstagram.com']), true);
  assert.equal(hostAllowed('https://instagram.fpnh10-1.fna.fbcdn.net/v.mp4', ['fbcdn.net']), true);
  for (const u of ['http://x.fbcdn.net/a', 'https://fbcdn.net.evil.com/a', 'https://evilfbcdn.net/a', 'https://x.fbcdn.net:444/a', 'nope']) {
    assert.equal(hostAllowed(u, ['fbcdn.net']), false, u);
  }
  assert.equal(isAllowedThreadsMedia('https://evil.com/fbcdn.net/x.jpg'), false);
});

test('fetchPage: follows redirects on the same platform only; 404 is not found', async () => {
  const pages = {
    'https://www.threads.com/t/AbCdE1': { status: 301, location: '/@u/post/AbCdE1' },
    'https://www.threads.com/@u/post/AbCdE1': { status: 200, body: Buffer.from('ok') },
  };
  const get = async (url) => pages[url] ?? { status: 404, body: Buffer.alloc(0) };
  const page = await fetchPage('https://www.threads.com/t/AbCdE1', { platform: 'threads', get });
  assert.equal(page.html, 'ok');
  assert.equal(page.url, 'https://www.threads.com/@u/post/AbCdE1');

  const away = async () => ({ status: 302, location: 'https://evil.example/x' });
  await assert.rejects(fetchPage('https://www.threads.com/t/AbCdE1', { platform: 'threads', get: away }), UnsupportedUrlError);
  const login = async () => ({ status: 302, location: 'https://www.linkedin.com/login?x=1' });
  await assert.rejects(fetchPage('https://www.linkedin.com/posts/a-activity-1-x', { platform: 'linkedin', get: login }), PrivateContentError);
  const nf = await fetchPage('https://www.threads.com/t/Missing1', { platform: 'threads', get }).catch((e) => e);
  assert.equal(nf.key, 'error.notFound');
});

const script = (obj) => `<script type="application/json" data-sjs>${JSON.stringify(obj)}</script>`;
const cand = (name, width) => ({ url: `https://x.cdninstagram.com/${name}`, width, height: width });

test('Threads: finds the post by code; videos, largest images and carousels', () => {
  const post = {
    code: 'ABCDE',
    image_versions2: { candidates: [cand('small.jpg', 320), cand('big.jpg', 1080)] },
    caption: { text: 'hi' },
    carousel_media: [
      { image_versions2: { candidates: [cand('1.jpg', 1080)] }, video_versions: null },
      { image_versions2: { candidates: [cand('poster.jpg', 720)] }, video_versions: [{ url: 'https://x.fbcdn.net/v.mp4', width: 720 }] },
      { image_versions2: { candidates: [{ url: 'https://evil.com/x.jpg', width: 9999 }] } },
    ],
  };
  const html = script({ related: [{ code: 'OTHER', image_versions2: {} }] }) + script({ data: { media: post } }) + '<script type="application/json">not json</script>';
  const found = findThreadsPost(html, 'ABCDE');
  assert.equal(found.caption.text, 'hi');
  const { entries, total } = threadsMedia(found);
  assert.deepEqual(entries, [
    { type: 'photo', url: cand('1.jpg').url },
    { type: 'video', url: 'https://x.fbcdn.net/v.mp4' },
  ]);
  assert.equal(total, 3);
  assert.deepEqual(threadsMedia({ image_versions2: { candidates: [cand('a.jpg', 100), cand('b.jpg', 900)] } }).entries, [{ type: 'photo', url: cand('b.jpg').url }]);
  assert.deepEqual(threadsMedia({ image_versions2: { candidates: [] } }).entries, []);
  assert.equal(findThreadsPost(html, 'NOPE'), null);
});

test('LinkedIn: main card only, text, best video with fallbacks, images with "+N"', () => {
  const sources = JSON.stringify([
    { src: 'https://dms.licdn.com/v/360.mp4', type: 'video/mp4', 'data-bitrate': 58062 },
    { src: 'https://dms.licdn.com/v/720.mp4', type: 'video/mp4', 'data-bitrate': 142650 },
    { src: 'https://evil.com/v.mp4', type: 'video/mp4', 'data-bitrate': 999999 },
  ]).replace(/"/g, '&quot;');
  const html =
    '<img data-delayed-url="https://media.licdn.com/before.jpg">' +
    '<div data-test-id="main-feed-activity-card__entity-lockup">' +
    '<p class="x" data-test-id="main-feed-activity-card__commentary">Hello &amp; <a href="#">https://lnkd.in/x</a><br>bye</p>' +
    `<video data-sources="${sources}"></video>` +
    '<ul data-test-id="feed-images-content"><li><img data-delayed-url="https://media.licdn.com/dms/image/1.jpg?e=1&amp;t=2"></li>' +
    '<li><img data-delayed-url="https://media.licdn.com/dms/image/2.jpg"><div data-test-id="feed-images-content__overlay"> +3 </div></li></ul>' +
    '<div data-test-id="social-actions__reactions"></div><img data-delayed-url="https://media.licdn.com/comment.jpg">';
  const card = mainCard(html);
  assert.ok(!card.includes('before.jpg') && !card.includes('comment.jpg'));
  assert.equal(linkedInText(card), 'Hello & https://lnkd.in/x\nbye');
  assert.deepEqual(linkedInVideo(card), { type: 'video', url: 'https://dms.licdn.com/v/720.mp4', fallbacks: ['https://dms.licdn.com/v/360.mp4'] });
  const { entries, total } = linkedInImages(card);
  assert.deepEqual(entries.map((e) => e.url), ['https://media.licdn.com/dms/image/1.jpg?e=1&t=2', 'https://media.licdn.com/dms/image/2.jpg']);
  assert.equal(total, 5);
  assert.equal(mainCard('<html>login wall</html>'), null);
});

test('Tumblr: state JSON, reblog trail first, GIFs as animations, only Tumblr-hosted videos', () => {
  const img = (n, extra = {}) => ({ type: 'image/jpeg', width: 1280, url: `https://64.media.tumblr.com/${n}`, ...extra });
  const post = {
    id: '123456789',
    content: [
      { type: 'text', text: 'added' },
      { type: 'image', media: [img('mine.jpg'), img('mine-small.jpg', { width: 500 })] },
      { type: 'video', provider: 'youtube', media: null, url: 'https://youtube.com/x' },
    ],
    trail: [
      {
        content: [
          { type: 'text', text: 'original' },
          { type: 'image', media: [img('anim.gifv', { type: 'image/webp', poster: {} })] },
          { type: 'video', provider: 'tumblr', media: { url: 'https://va.media.tumblr.com/v.mp4', type: 'video/mp4' } },
          { type: 'image', media: [{ url: 'https://evil.com/x.jpg' }] },
        ],
      },
    ],
  };
  const html = `<script type="application/json" id="___INITIAL_STATE___">${JSON.stringify({ PeeprRoute: { initialTimeline: { objects: [post] } } })}</script>`;
  const found = findTumblrPost(tumblrState(html), '123456789');
  const { entries, total } = tumblrMedia(found);
  assert.deepEqual(entries, [
    { type: 'gif', url: 'https://64.media.tumblr.com/anim.gifv' },
    { type: 'video', url: 'https://va.media.tumblr.com/v.mp4' },
    { type: 'photo', url: 'https://64.media.tumblr.com/mine.jpg' },
  ]);
  assert.equal(total, 3);
  assert.equal(tumblrText(found), 'original\nadded');
  assert.equal(tumblrState('<html></html>'), null);
});

test('Snapchat: own Spotlight video from schema.org; Story snaps from the page stream, in order', async () => {
  const ld = (o) => `<script type="application/ld+json">${JSON.stringify(o)}</script>`;
  const html =
    ld({ '@type': 'VideoObject', contentUrl: 'https://cf-st.sc-cdn.net/other.mp4', name: 'Other', mainEntityOfPage: { '@id': 'https://www.snapchat.com/@a/spotlight/OTHERID1234' } }) +
    ld({ '@type': 'VideoObject', contentUrl: 'https://cf-st.sc-cdn.net/mine.mp4', name: 'Spotlight Snap', description: 'Nice', mainEntityOfPage: { '@id': 'https://www.snapchat.com/@a/spotlight/MYID1234567' } });
  assert.deepEqual(spotlightVideo(html, 'MYID1234567'), { url: 'https://cf-st.sc-cdn.net/mine.mp4', text: 'Nice' });
  assert.equal(spotlightVideo(html, 'NOTHERE1234'), null);

  const stream = '0:{"x":1}\n5:{"sequence":{"items":[{"kind":"video","id":"a1","src":"https://cf-st.sc-cdn.net/a.mp4?x=1\\u0026y=2"},{"kind":"image","id":"b2","src":"https://cf-st.sc-cdn.net/b.jpg"},{"kind":"video","id":"c3","src":"https://evil.com/c.mp4"},{"kind":"video","id":"a1","src":"https://cf-st.sc-cdn.net/a.mp4"}]}}';
  const page = `<script>self.__next_f.push(${JSON.stringify([1, stream.slice(0, 40)])})</script><script>self.__next_f.push(${JSON.stringify([1, stream.slice(40)])})</script>`;
  assert.deepEqual(storySnaps(page), [
    { type: 'video', url: 'https://cf-st.sc-cdn.net/a.mp4?x=1&y=2' },
    { type: 'photo', url: 'https://cf-st.sc-cdn.net/b.jpg' },
  ]);
  assert.deepEqual(storySnaps('<html></html>'), []);

  const provider = createSnapchatProvider({ config: {}, resolveShortLink: async (d) => d, get: async () => assert.fail('no request expected') });
  const err = await provider.fetch(detectPlatform('https://www.snapchat.com/add/nasa'), '/tmp').catch((e) => e);
  assert.equal(err.key, 'error.snapchat.profile');
});

test('downloadMediaList: keeps order, skips a failed item with a note, fails only when nothing works', async (t) => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'direct-test-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const jpeg = { status: 200, contentType: 'image/jpeg', body: Buffer.from([0xff, 0xd8, 0xff]) };
  const get = async (url) => (url.includes('bad') ? { status: 403, contentType: 'text/html', body: Buffer.from('no') } : jpeg);
  const ok = (url) => url.startsWith('https://ok.example/');
  const config = { maxFileSizeBytes: 50 * 1024 * 1024 };

  const items = await downloadMediaList(
    [
      { type: 'photo', url: 'https://ok.example/1.jpg' },
      { type: 'photo', url: 'https://ok.example/bad.jpg' },
      { type: 'photo', url: 'https://ok.example/3.jpg' },
    ],
    dir,
    config,
    { get, isAllowed: ok, total: 4 },
  );
  assert.deepEqual(items.map((i) => path.basename(i.path)), ['photo-01.jpg', 'photo-03.jpg']);
  assert.ok(items.every((i) => !('key' in i)));
  assert.match(items.note, /2 of 4 photos/);

  await assert.rejects(downloadMediaList([{ type: 'video', url: 'https://ok.example/bad.mp4' }], dir, config, { get, isAllowed: ok }), /HTTP 403/);
  await assert.rejects(
    downloadMediaList([{ type: 'video', url: 'https://other.example/v.mp4' }], dir, config, { get, isAllowed: ok }),
    /not allowed/,
  );
  const slow = async () => {
    throw Object.assign(new Error('timeout'), { timedOut: true });
  };
  await assert.rejects(downloadMediaList([{ type: 'video', url: 'https://ok.example/v.mp4' }], dir, config, { get: slow, isAllowed: ok }), DownloadTimeoutError);
  await assert.rejects(downloadMediaList([], dir, config, { get, isAllowed: ok }), NoMediaError);
});
