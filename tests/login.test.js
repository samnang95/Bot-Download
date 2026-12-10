import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, stat, writeFile, mkdir } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { cookieHeader, createCookieStore, needsLogin, parseCookies, withLogin } from '../src/services/cookies.js';
import { fetchWithLogin } from '../src/services/mediaService.js';
import { buildAudioArgs, buildDownloadArgs } from '../src/engines/ytdlp.js';
import { parseConfig } from '../src/config/index.js';
import { detectPlatform } from '../src/services/platformDetector.js';
import { createInstagramProvider, readStoryItems } from '../src/providers/instagram.js';
import { createRedditProvider, redditMedia } from '../src/providers/reddit.js';
import { createCookiesCommand } from '../src/bot/handlers/cookies.js';
import { DownloadError, LiveStreamError, MediaTooLargeError, NoMediaError, PrivateContentError } from '../src/errors/index.js';

const FUTURE = Math.floor(Date.now() / 1000) + 86400 * 30;
const COOKIES = [
  '# Netscape HTTP Cookie File',
  '# a comment',
  `.reddit.com\tTRUE\t/\tTRUE\t${FUTURE}\treddit_session\tSECRET1`,
  `#HttpOnly_.reddit.com\tTRUE\t/\tTRUE\t${FUTURE}\ttoken_v2\tSECRET\twith tab`,
  `.reddit.com\tTRUE\t/\tFALSE\t100\told\tEXPIRED`,
  `www.reddit.com\tFALSE\t/api\tTRUE\t0\tapi_only\tAPI`,
  '',
].join('\n');

async function tempDir(t) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'login-test-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

test('cookies.txt: parsed (HttpOnly lines, tabs in values); header only for its site, path, scheme, not expired', () => {
  const c = parseCookies(COOKIES);
  assert.equal(c.length, 4);
  assert.equal(c[1].value, 'SECRET\twith tab');
  assert.equal(cookieHeader(c, 'https://www.reddit.com/comments/abc/.json'), 'reddit_session=SECRET1; token_v2=SECRET\twith tab');
  assert.match(cookieHeader(c, 'https://www.reddit.com/api/x'), /api_only=API/);
  assert.equal(cookieHeader(c, 'http://www.reddit.com/'), '', 'secure cookies never over http');
  for (const u of ['https://i.redd.it/a.jpg', 'https://evilreddit.com/', 'https://reddit.com.evil.com/', 'nope']) {
    assert.equal(cookieHeader(c, u), '', u);
  }
});

test('withLogin: Cookie only for the site, browser headers kept', async () => {
  const seen = [];
  const get = async (url, opts) => seen.push({ url, headers: opts.headers });
  const authGet = withLogin(get, { header: (u) => (u.includes('reddit.com') ? 'a=1' : '') });
  await authGet('https://www.reddit.com/x', {});
  await authGet('https://i.redd.it/y.jpg', { headers: { Accept: 'image/*' } });
  assert.equal(seen[0].headers.Cookie, 'a=1');
  assert.match(seen[0].headers['User-Agent'], /Mozilla/);
  assert.deepEqual(seen[1].headers, { Accept: 'image/*' });
  assert.equal(withLogin(get, null), get);
});

test('needsLogin: login-only, not found, bot check and rate limits; not size or live errors', () => {
  assert.equal(needsLogin(new PrivateContentError()), true);
  assert.equal(needsLogin(new NoMediaError('error.notFound')), true);
  assert.equal(needsLogin(new DownloadError('x', { upstream: 'bot-check' })), true);
  assert.equal(needsLogin(new DownloadError('x', { upstream: 429 })), true);
  assert.equal(needsLogin(new DownloadError('x')), false);
  assert.equal(needsLogin(new NoMediaError('error.textOnly')), false);
  assert.equal(needsLogin(new MediaTooLargeError(1)), false);
  assert.equal(needsLogin(new LiveStreamError()), false);
});

test('cookie store: per platform files, private copy for yt-dlp, status without values', async (t) => {
  const dir = await tempDir(t);
  await writeFile(path.join(dir, 'reddit.txt'), COOKIES, { mode: 0o600 });
  await writeFile(path.join(dir, 'youtube.txt'), `.youtube.com\tTRUE\t/\tTRUE\t100\tSID\told\n`, { mode: 0o600 });
  await writeFile(path.join(dir, 'tiktok.txt'), COOKIES, { mode: 0o600 });
  const warnings = [];
  const store = createCookieStore({ dir, loginUserIds: [1], logger: { warn: (o, m) => warnings.push(m) } });

  assert.equal(store.canUse(1), true);
  assert.equal(store.canUse(2), false);
  assert.equal(await store.forPlatform('tiktok'), null, 'only login platforms');
  assert.equal(await store.forPlatform('instagram'), null, 'no file');

  const jar = await store.forPlatform('reddit');
  assert.match(jar.header('https://www.reddit.com/'), /reddit_session=SECRET1/);
  const copy = await jar.writeTo(path.join(dir, 'copy.txt'));
  const text = await readFile(copy, 'utf8');
  assert.ok(text.startsWith('# Netscape HTTP Cookie File\n'));
  assert.equal(parseCookies(text).length, 4);
  assert.equal((await stat(copy)).mode & 0o777, 0o600);

  const status = Object.fromEntries((await store.status()).map((s) => [s.platform, s]));
  assert.equal(status.reddit.loggedIn, true);
  assert.ok(status.reddit.expiresAt instanceof Date);
  assert.equal(status.youtube.expired, true);
  assert.equal(status.instagram.present, false);
  assert.ok(!JSON.stringify(status).includes('SECRET'));

  await writeFile(path.join(dir, 'x.txt'), COOKIES, { mode: 0o644 });
  await store.forPlatform('x');
  assert.equal(warnings.length, 1, 'world-readable cookies are reported');
});

test('LOGIN_USER_IDS and COOKIES_DIR config', () => {
  const base = { BOT_TOKEN: '123456789:AAFakeTokenForTestsOnly_abcdefghijkl' };
  const c = parseConfig(base);
  assert.deepEqual(c.loginUserIds, []);
  assert.ok(c.cookiesDir.endsWith(path.join('data', 'cookies')));
  assert.deepEqual(parseConfig({ ...base, LOGIN_USER_IDS: '1, 2' }).loginUserIds, [1, 2]);
  assert.throws(() => parseConfig({ ...base, LOGIN_USER_IDS: 'abc' }));
});

test('yt-dlp gets --cookies only with a login', () => {
  const base = { outDir: '/t', maxBytes: 1, extractors: ['youtube'] };
  assert.ok(!buildDownloadArgs('https://x', base).includes('--cookies'));
  const args = buildDownloadArgs('https://x', { ...base, cookies: '/t/cookies.txt', skipDownload: true });
  assert.equal(args[args.indexOf('--cookies') + 1], '/t/cookies.txt');
  assert.ok(args.includes('--skip-download'));
  assert.ok(args.indexOf('--cookies') < args.indexOf('--'));
  const audio = buildAudioArgs('https://x', { outDir: '/t', extractors: ['youtube'], maxSourceBytes: 1, cookies: '/t/c.txt' });
  assert.equal(audio[audio.indexOf('--cookies') + 1], '/t/c.txt');
});

test('fetchWithLogin: public first; login retry only for login users, fixable errors and existing cookies', async (t) => {
  const dir = await tempDir(t);
  const jar = { header: () => 'a=1', writeTo: async (file) => (await writeFile(file, 'x'), file) };
  const store = (has = true) => ({ canUse: (id) => id === 1, forPlatform: async () => (has ? jar : null) });
  const calls = [];
  const provider = (fail) => ({
    id: 'reddit',
    async fetch(_d, sub, options) {
      calls.push({ sub: path.basename(sub), login: options.login });
      if (!options.login && fail) throw fail;
      return [{ type: 'photo', path: path.join(sub, 'a.jpg') }];
    },
  });
  const run = (p, userId, cookieStore = store()) => fetchWithLogin({ provider: p, detection: {}, dir, userId, cookieStore, maxHeight: 720 });

  await run(provider(null), 1);
  assert.deepEqual(calls.splice(0).map((c) => c.sub), ['public']);

  const items = await run(provider(new PrivateContentError()), 1);
  assert.deepEqual(calls.map((c) => c.sub), ['public', 'login']);
  assert.equal(calls[1].login.file, path.join(dir, 'cookies.txt'));
  assert.equal(path.basename(path.dirname(items[0].path)), 'login');
  calls.length = 0;

  await assert.rejects(run(provider(new PrivateContentError()), 2), PrivateContentError, 'not a login user');
  await assert.rejects(run(provider(new MediaTooLargeError(1)), 1), MediaTooLargeError, 'login cannot help');
  await assert.rejects(run(provider(new PrivateContentError()), 1, store(false)), PrivateContentError, 'no cookies for it');
  assert.ok(calls.every((c) => !c.login));
});

test('Instagram stories: login required; items read from the saved answers, in order', async (t) => {
  const dir = await tempDir(t);
  const provider = createInstagramProvider({ config: {}, resolveShortLink: async (d) => d });
  const err = await provider.fetch(detectPlatform('https://www.instagram.com/stories/someone/'), dir).catch((e) => e);
  assert.ok(err instanceof PrivateContentError);
  assert.match(err.userMessage, /Instagram stories/);

  const pages = path.join(dir, 'pages');
  await mkdir(pages, { recursive: true });
  const item = (pk, video) => ({
    pk,
    taken_at: 1,
    image_versions2: { candidates: [{ url: `https://x.cdninstagram.com/${pk}-s.jpg`, width: 320 }, { url: `https://x.cdninstagram.com/${pk}.jpg`, width: 1080 }] },
    ...(video && { video_versions: [{ url: `https://x.cdninstagram.com/${pk}.mp4`, width: 720 }] }),
  });
  await writeFile(path.join(pages, 'a.dump'), JSON.stringify({ reels_media: [{ items: [item('111'), item('222', true), item('111')] }] }));
  await writeFile(path.join(pages, 'b.dump'), '<html>not json</html>');
  assert.deepEqual((await readStoryItems(pages)).map((i) => i.pk), ['111', '222']);
  assert.deepEqual((await readStoryItems(pages, '222')).map((i) => i.pk), ['222']);
});

test('Reddit: links, login needed, media from the post JSON, cookies only for reddit.com', async (t) => {
  assert.deepEqual(
    ['https://www.reddit.com/r/aww/comments/90bu6w/heat_index/', 'https://old.reddit.com/comments/90bu6w', 'https://redd.it/90bu6w', 'https://www.reddit.com/r/aww/comments/90bu6w/x/e2abc/'].map((u) => detectPlatform(u).id),
    ['90bu6w', '90bu6w', '90bu6w', '90bu6w'],
  );
  assert.equal(detectPlatform('https://www.reddit.com/r/aww/s/AbCdEf12').short, true);
  assert.equal(detectPlatform('https://i.redd.it/abc123.jpeg').kind, 'image');
  assert.equal(detectPlatform('https://www.reddit.com/r/aww/').reason, 'unsupported_content');

  const gallery = {
    is_gallery: true,
    gallery_data: { items: [{ media_id: 'a' }, { media_id: 'b' }, { media_id: 'c' }] },
    media_metadata: {
      a: { status: 'valid', e: 'Image', s: { u: 'https://preview.redd.it/a.jpg?w=1' } },
      b: { status: 'valid', e: 'AnimatedImage', s: { mp4: 'https://preview.redd.it/b.gif?format=mp4', gif: 'https://preview.redd.it/b.gif' } },
      c: { status: 'failed' },
    },
  };
  assert.deepEqual(redditMedia(gallery).entries.map((e) => e.type), ['photo', 'gif-video']);
  assert.equal(redditMedia(gallery).total, 3);
  assert.equal(redditMedia({ is_video: true }).video, true);
  assert.deepEqual(redditMedia({ crosspost_parent_list: [{ url: 'https://i.redd.it/x.png' }], url: '/r/x' }).entries, [{ type: 'photo', url: 'https://i.redd.it/x.png' }]);
  assert.deepEqual(redditMedia({ url: 'https://i.redd.it/x.gif' }).entries, [{ type: 'gif', url: 'https://i.redd.it/x.gif' }]);
  assert.deepEqual(redditMedia({ url: 'https://youtube.com/watch?v=1' }).entries, []);

  const detection = detectPlatform('https://www.reddit.com/r/aww/comments/90bu6w/heat_index/');
  const noLogin = await createRedditProvider({ config: {} }).fetch(detection, '/tmp').catch((e) => e);
  assert.ok(noLogin instanceof PrivateContentError);
  assert.equal(noLogin.key, 'error.reddit.login');

  const dir = await tempDir(t);
  const sent = [];
  const get = async (url, opts = {}) => {
    sent.push({ url, cookie: opts.headers?.Cookie });
    if (url.startsWith('https://www.reddit.com/comments/90bu6w/.json')) {
      return { status: 200, body: Buffer.from(JSON.stringify([{ data: { children: [{ data: { title: ' Hot dog ', url: 'https://i.redd.it/dog.jpg' } }] } }])) };
    }
    return { status: 200, contentType: 'image/jpeg', body: Buffer.from([0xff, 0xd8, 0xff]) };
  };
  const login = { file: '/t/c.txt', header: (u) => (new URL(u).hostname.endsWith('reddit.com') ? 'reddit_session=S' : '') };
  const items = await createRedditProvider({ config: { maxFileSizeBytes: 1e8 }, get, resolveShortLink: async (d) => d }).fetch(detection, dir, { login });
  assert.equal(items.length, 1);
  assert.equal(items.text, 'Hot dog');
  assert.equal(sent[0].cookie, 'reddit_session=S');
  assert.equal(sent[1].url, 'https://i.redd.it/dog.jpg');
  assert.equal(sent[1].cookie, undefined, 'no cookies to the image CDN');

  const expired = createRedditProvider({ config: {}, get: async () => ({ status: 403, body: Buffer.alloc(0) }), resolveShortLink: async (d) => d });
  await assert.rejects(expired.fetch(detection, dir, { login }), PrivateContentError);
});

test('/cookies: only for login users; shows status, never cookie values', async () => {
  const replies = [];
  const ctx = (id) => ({ lang: 'en', from: { id }, reply: async (text) => replies.push(text) });
  const cookieStore = {
    canUse: (id) => id === 1,
    status: async () => [
      { platform: 'reddit', present: true, loggedIn: true, expired: false, expiresAt: new Date('2027-01-31T00:00:00Z') },
      { platform: 'youtube', present: true, loggedIn: false, expired: true, expiresAt: null },
      { platform: 'instagram', present: false, loggedIn: false, expired: false, expiresAt: null },
    ],
  };
  const cmd = createCookiesCommand({ cookieStore });
  await cmd(ctx(2));
  assert.match(replies.pop(), /only for the bot owner/);
  await cmd(ctx(1));
  const text = replies.pop();
  assert.match(text, /🟢 Reddit: logged in \(until 2027-01-31\)/);
  assert.match(text, /🔴 YouTube: the login expired/);
  assert.match(text, /⚪ Instagram: no cookies \(add data\/cookies\/instagram.txt\)/);
  assert.match(text, /Get cookies.txt LOCALLY/);
});
