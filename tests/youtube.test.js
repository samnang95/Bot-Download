import { test } from 'node:test';
import assert from 'node:assert/strict';
import { canonicalYouTubeUrl, createYouTubeProvider } from '../src/providers/youtube.js';
import { detectPlatform } from '../src/services/platformDetector.js';
import { classifyError, formatSelector, parseBestRes } from '../src/engines/ytdlp.js';
import { DownloadError, LiveStreamError, MediaTooLargeError, NoMediaError, PrivateContentError } from '../src/errors/index.js';
import { userMessageFor } from '../src/errors/index.js';

test('detects YouTube videos and Shorts; other pages are rejected', () => {
  const ok = [
    ['https://www.youtube.com/watch?v=dQw4w9WgXcQ', 'video'],
    ['https://m.youtube.com/watch?v=dQw4w9WgXcQ&list=PL123&index=2', 'video'],
    ['https://youtu.be/dQw4w9WgXcQ?si=abc&t=42', 'video'],
    ['https://www.youtube.com/shorts/sSM9J5YH_60', 'short'],
    ['https://youtube.com/shorts/sSM9J5YH_60?feature=share', 'short'],
    ['https://www.youtube.com/live/dQw4w9WgXcQ', 'video'],
    ['https://www.youtube.com/embed/dQw4w9WgXcQ', 'video'],
    ['https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ', 'video'],
    ['https://music.youtube.com/watch?v=dQw4w9WgXcQ', 'video'],
  ];
  for (const [u, kind] of ok) {
    const d = detectPlatform(u);
    assert.equal(d.ok, true, u);
    assert.equal(d.platform, 'youtube', u);
    assert.equal(d.kind, kind, u);
    assert.equal(d.short, false, u);
  }
  assert.equal(detectPlatform('https://www.youtube.com/watch?v=dQw4w9WgXcQ').id, 'dQw4w9WgXcQ');
  for (const u of ['https://www.youtube.com/watch?v=bad', 'https://www.youtube.com/@someone', 'https://www.youtube.com/playlist?list=PL1', 'https://www.youtube.com/']) {
    assert.equal(detectPlatform(u).reason, 'unsupported_content', u);
  }
  assert.equal(detectPlatform('https://youtube.com.evil.com/watch?v=dQw4w9WgXcQ').reason, 'unsupported_platform');
});

test('provider: one video (never a playlist), title as caption, smaller-version note', async () => {
  const calls = [];
  const provider = createYouTubeProvider({
    config: { maxFileSizeBytes: 50 * 1024 * 1024 },
    download: async (url, _dir, opts) => {
      calls.push({ url, opts });
      return { items: [{ type: 'video', path: '/t/v.mp4', size: 1 }], title: 'My video', description: 'long text', reduced: true, height: 480 };
    },
  });
  const items = await provider.fetch(detectPlatform('https://youtu.be/dQw4w9WgXcQ'), '/tmp', { maxHeight: 1080 });
  assert.equal(calls[0].url, canonicalYouTubeUrl('dQw4w9WgXcQ'));
  assert.equal(calls[0].opts.noPlaylist, true);
  assert.equal(calls[0].opts.maxItems, 1);
  assert.equal(calls[0].opts.directOnly, true);
  assert.equal(calls[0].opts.maxHeight, 1080);
  assert.equal(items.text, 'My video');
  assert.match(items.note, /smaller version \(up to 480p\)/);

  const empty = createYouTubeProvider({ config: {}, download: async () => ({ items: [] }) });
  await assert.rejects(empty.fetch(detectPlatform('https://youtu.be/dQw4w9WgXcQ'), '/tmp'), NoMediaError);
});

test('YouTube errors: bot check, age/private/members-only, premieres, too large', () => {
  const bot = classifyError("ERROR: [youtube] x: Sign in to confirm you're not a bot. Use --cookies-from-browser or --cookies");
  assert.ok(bot instanceof DownloadError);
  assert.match(userMessageFor(bot, 'en'), /YouTube is asking this bot to sign in/);
  assert.match(userMessageFor(bot, 'km'), /YouTube/);
  for (const msg of ['Sign in to confirm your age', 'Private video. Sign in if you\'ve been granted access', 'Join this channel to get access to members-only content']) {
    assert.ok(classifyError(`ERROR: [youtube] x: ${msg}`) instanceof PrivateContentError, msg);
  }
  assert.ok(classifyError('ERROR: [youtube] x: Premieres in 3 hours') instanceof LiveStreamError);
  assert.ok(classifyError('ERROR: [youtube] x: This live event will begin in 2 days') instanceof LiveStreamError);
  assert.ok(classifyError('ERROR: [youtube] x: Requested format is not available', { maxBytes: 1 }) instanceof MediaTooLargeError);
});

test('direct-only format selection (YouTube): streams of unknown size are never picked', () => {
  assert.equal(
    formatSelector(1000, { directOnly: true }),
    'bv*[protocol^=http][filesize<?800][filesize_approx<?800]+ba[protocol^=http][filesize<?200][filesize_approx<?200]/' +
      'bv*[protocol^=http][filesize<?600][filesize_approx<?600]+ba[protocol^=http][filesize<?400][filesize_approx<?400]/' +
      'b[protocol^=http][filesize<?1000][filesize_approx<?1000]',
  );
});

test('a lower quality picked up front (size limit) is reported; the best available is never a downgrade', async () => {
  assert.equal(parseBestRes('x\nTBOT_DIMS:[1280, 720, 1920] [720, 1280, 1080]\n'), 1080);
  assert.equal(parseBestRes('TBOT_DIMS:NA NA'), null);
  const run = (sourceRes, best) =>
    createYouTubeProvider({
      config: { maxFileSizeBytes: 50 * 1024 * 1024 },
      download: async () => ({
        items: [{ type: 'video', path: '/t/v.mp4', size: 1, sourceRes }],
        stdout: `TBOT_DIMS:[${best * 2}] [${best}]`,
        height: 720,
        reduced: false,
      }),
    }).fetch(detectPlatform('https://youtu.be/dQw4w9WgXcQ'), '/tmp', { maxHeight: 720 });
  assert.match((await run(480, 2160)).note, /smaller version \(up to 480p\)/);
  assert.equal((await run(720, 2160)).note, undefined); // got what was asked
  assert.equal((await run(480, 480)).note, undefined); // the video only exists in 480p
});
