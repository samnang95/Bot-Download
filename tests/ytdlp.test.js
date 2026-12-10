import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildDownloadArgs, childEnv, classifyError, formatSelector, onlyNoFormatErrors, parseDescription, parseDuration, parseOutputFiles, runYtDlp, sanitizeForLog } from '../src/engines/ytdlp.js';
import { runProcess } from '../src/engines/process.js';
import {
  DownloadError,
  DownloadTimeoutError,
  LiveStreamError,
  MediaTooLargeError,
  NoMediaError,
  PrivateContentError,
  RegionBlockedError,
  UnsupportedUrlError,
} from '../src/errors/index.js';

const opts = { outDir: '/tmp/x', maxBytes: 1000, extractors: ['facebook', 'facebook:reel'] };

test('url is always the last argument, after --', () => {
  const args = buildDownloadArgs('-o/etc/evil', opts);
  assert.equal(args.at(-1), '-o/etc/evil');
  assert.equal(args.at(-2), '--');
  assert.ok(args.includes('--ignore-config'));
  assert.equal(args[args.indexOf('--max-filesize') + 1], '1000');
});

test('only the given extractors may run (no generic redirect-following extractor)', () => {
  const args = buildDownloadArgs('https://www.facebook.com/reel/1', opts);
  assert.equal(args[args.indexOf('--use-extractors') + 1], 'facebook,facebook:reel');
  assert.equal(args[args.indexOf('--match-filter') + 1], '!is_live');
  assert.ok(args.indexOf('--no-quiet') > args.lastIndexOf('--print'), '--no-quiet must come after --print');
});

test('child env never contains BOT_TOKEN or other secrets', () => {
  const env = childEnv({ PATH: '/bin', HOME: '/h', BOT_TOKEN: 'secret', AWS_SECRET_ACCESS_KEY: 'x' });
  assert.deepEqual(env, { PATH: '/bin', HOME: '/h' });
});

test('parseOutputFiles keeps only marked paths inside outDir', () => {
  const out = 'noise\nTBOT_FILE:/tmp/x/1.mp4\nTBOT_FILE:/tmp/x/../evil.mp4\nTBOT_FILE:/etc/passwd\n';
  assert.deepEqual(parseOutputFiles(out, '/tmp/x'), ['/tmp/x/1.mp4']);
});

test('classifies yt-dlp errors', () => {
  const cases = [
    ['ERROR: [facebook] 123: No video found. Check if this post is accessible in your browser without being logged-in', NoMediaError],
    ['ERROR: This video is only available for registered users. Use --cookies', PrivateContentError],
    ['ERROR: Unsupported URL: https://x', UnsupportedUrlError],
    ['ERROR: No suitable extractor found for URL https://x', UnsupportedUrlError],
    ['ERROR: HTTP Error 429: Too Many Requests', DownloadError],
    ['ERROR: [facebook] pfbid0x: Unable to download webpage: HTTP Error 404: Not Found', NoMediaError],
    ['File is larger than max-filesize (100 bytes > 10 bytes). Aborting.', MediaTooLargeError],
    ['[facebook] 1: Live stream does not pass filter (!is_live), skipping ..', LiveStreamError],
    ['ERROR: [TikTok] 7139980461132074283: Your IP address is blocked from accessing this post', RegionBlockedError],
    ['ERROR: something else broke', DownloadError],
  ];
  for (const [out, Type] of cases) assert.ok(classifyError(out, { maxBytes: 10 }) instanceof Type, out);
});

test('log detail hides urls and content ids', () => {
  const s = sanitizeForLog('ERROR: [facebook] pfbid0abc: Unable to download webpage: https://www.facebook.com/x/posts/pfbid0abc HTTP Error 404');
  assert.ok(!s.includes('pfbid0abc'), s);
  assert.match(s, /\[facebook\] <id>:.*<url>/);
});

test('missing binary -> DownloadError', async () => {
  await assert.rejects(runYtDlp(['--version'], { binary: 'definitely-not-yt-dlp-xyz' }), DownloadError);
});

test('timeout -> DownloadTimeoutError', async () => {
  await assert.rejects(runYtDlp(['5'], { binary: 'sleep', timeoutMs: 200 }), DownloadTimeoutError);
});

test('timeout also kills grandchildren (e.g. ffmpeg started by yt-dlp) and does not hang', async () => {
  const started = Date.now();
  // The shell starts a background "sleep 30" grandchild that inherits stdout.
  await assert.rejects(runProcess('sh', ['-c', 'sleep 30 & sleep 30'], { timeoutMs: 300 }), { timedOut: true });
  assert.ok(Date.now() - started < 3000, `took ${Date.now() - started}ms`);
});

test('parseDescription reads the JSON-encoded description line', () => {
  assert.equal(parseDescription('TBOT_FILE:/x\nTBOT_DESC:"Line 1\\nLine 2 \\ud83d\\ude00"\n'), 'Line 1\nLine 2 😀');
  assert.equal(parseDescription('TBOT_DESC:null'), null);
  assert.equal(parseDescription('TBOT_DESC:NA'), null);
  assert.equal(parseDescription('nothing'), null);
});

test('format selector keeps known sizes under the limit (unknown sizes allowed)', () => {
  assert.equal(
    formatSelector(1000),
    'bv*[filesize<?800][filesize_approx<?800]+ba[filesize<?200][filesize_approx<?200]/' +
      'bv*[filesize<?600][filesize_approx<?600]+ba[filesize<?400][filesize_approx<?400]/' +
      'b[filesize<?1000][filesize_approx<?1000]',
  );
  assert.ok(classifyError('ERROR: [facebook] 1: Requested format is not available', { maxBytes: 1 }) instanceof MediaTooLargeError);
});

test('duration marker is parsed (unknown -> null)', () => {
  assert.equal(parseDuration('x\nTBOT_DUR:55.122\n'), 55.122);
  assert.equal(parseDuration('TBOT_DUR:NA'), null);
  assert.equal(parseDuration(''), null);
});

test('photo items in a carousel ("no video") are the only tolerated yt-dlp errors', () => {
  assert.equal(onlyNoFormatErrors('ERROR: [Instagram] a: No video formats found!\nERROR: [Instagram] b: There is no video in this post\n'), true);
  assert.equal(onlyNoFormatErrors('ERROR: [Instagram] a: No video formats found!\nERROR: [Instagram] b: HTTP Error 429\n'), false);
  assert.equal(onlyNoFormatErrors('ERROR: [Instagram] c: Requested format is not available\n'), true);
  assert.equal(onlyNoFormatErrors('ERROR: No suitable extractor found for URL <url>\n'), true); // X link-preview card
  assert.equal(onlyNoFormatErrors('WARNING: x\n'), false);
});

// A stand-in for yt-dlp: prints what we tell it and exits with the given code.
async function fakeYtDlp(stdout, stderr, code) {
  const { mkdtemp, writeFile, chmod } = await import('node:fs/promises');
  const os = await import('node:os');
  const path = await import('node:path');
  const dir = await mkdtemp(path.join(os.tmpdir(), 'tbot-fake-'));
  const bin = path.join(dir, 'yt-dlp');
  await writeFile(bin, `#!/bin/sh\nprintf '%s' '${stdout}'\nprintf '%s' '${stderr}' >&2\nexit ${code}\n`);
  await chmod(bin, 0o755);
  return bin;
}

test('multi-item runs: photo items and one too-large item do not fail the run', async () => {
  const bin = await fakeYtDlp('TBOT_DUR:5\nTBOT_FILE:/x/a.mp4\nTBOT_DUR:90\n', 'ERROR: [Instagram] p: No video formats found!\nERROR: [Instagram] v: Requested format is not available\n', 1);
  const r = await runYtDlp([], { binary: bin, maxBytes: 10, allowNoFormats: true });
  assert.ok(r.tooLarge instanceof MediaTooLargeError);
  assert.equal(r.tooLarge.duration, 90); // the longest item decides
  // single-item runs still fail
  await assert.rejects(runYtDlp([], { binary: bin, maxBytes: 10 }), MediaTooLargeError);
  // a real error is never hidden
  const bad = await fakeYtDlp('', 'ERROR: [Instagram] p: No video formats found!\nERROR: [Instagram] v: HTTP Error 429: Too Many Requests\n', 1);
  await assert.rejects(runYtDlp([], { binary: bad, maxBytes: 10, allowNoFormats: true }), (e) => !(e instanceof MediaTooLargeError));
});

test('--no-playlist only when asked (one item of a post)', () => {
  const base = { outDir: '/tmp/x', maxBytes: 1, extractors: ['twitter'] };
  assert.ok(buildDownloadArgs('https://x.com/i/status/1/video/2', { ...base, noPlaylist: true }).includes('--no-playlist'));
  assert.ok(!buildDownloadArgs('https://x.com/i/status/1', base).includes('--no-playlist'));
});
