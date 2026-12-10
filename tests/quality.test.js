import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { bitrateCap, downloadVideoAdaptive, outputFiles, QUALITY_LEVELS, videoSort } from '../src/providers/common/media.js';
import { createUserPrefs } from '../src/services/userPrefs.js';
import { createQualityCallback, createQualityCommand, QUALITY_CALLBACK } from '../src/bot/handlers/quality.js';
import { parseConfig } from '../src/config/index.js';
import { MediaTooLargeError, PrivateContentError } from '../src/errors/index.js';

const config = { maxVideoHeight: 720, maxFileSizeBytes: 50 * 1024 * 1024 };
const sortFor = (h, cap) => `res:${h}${cap ? `,tbr:${cap}` : ''}`;

test('uses the chosen quality when it fits', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'tbot-test-'));
  const sorts = [];
  const r = await downloadVideoAdaptive('u', dir, config, {
    maxHeight: 1080,
    sortFor,
    download: async (_u, _d, _c, opts) => (sorts.push(opts.sort), { items: [1] }),
  });
  assert.deepEqual(sorts, ['res:1080']);
  assert.equal(r.height, 1080);
  assert.equal(r.reduced, false);
});

test('falls back to lower qualities when too large, each in its own folder', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'tbot-test-'));
  const tried = [];
  const r = await downloadVideoAdaptive('u', dir, config, {
    maxHeight: 720,
    sortFor,
    download: async (_u, attemptDir, _c, opts) => {
      tried.push([opts.sort, path.basename(attemptDir)]);
      if (opts.sort !== 'res:360') throw new MediaTooLargeError(1);
      return { items: [1] };
    },
  });
  assert.deepEqual(tried, [['res:720', 'a0-720'], ['res:480', 'a1-480'], ['res:360', 'a2-360']]);
  assert.equal(r.height, 360);
  assert.equal(r.reduced, true);
  assert.deepEqual((await readdir(dir)).sort(), ['a2-360']); // failed attempts are deleted
});

test('too large even at 360p -> MediaTooLargeError; other errors are not retried', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'tbot-test-'));
  await assert.rejects(
    downloadVideoAdaptive('u', dir, config, { sortFor, download: async () => { throw new MediaTooLargeError(1); } }),
    MediaTooLargeError,
  );
  let calls = 0;
  await assert.rejects(
    downloadVideoAdaptive('u', dir, config, { sortFor, download: async () => { calls++; throw new PrivateContentError(); } }),
    PrivateContentError,
  );
  assert.equal(calls, 1);
});

test('prefs: defaults, saved to disk, survive a reload', async () => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), 'tbot-test-'));
  const a = createUserPrefs({ dataDir, defaults: { quality: 720 } });
  await a.load();
  assert.equal(a.get(1).quality, 720);
  await a.set(1, { quality: 480 });
  assert.deepEqual(JSON.parse(await readFile(path.join(dataDir, 'prefs.json'), 'utf8')), { 1: { quality: 480 } });
  const b = createUserPrefs({ dataDir, defaults: { quality: 720 } });
  await b.load();
  assert.equal(b.get(1).quality, 480);
  assert.equal(b.get(2).quality, 720);
});

test('/quality shows buttons; pressing one saves it', async () => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), 'tbot-test-'));
  const prefs = createUserPrefs({ dataDir, defaults: { quality: 720 } });
  const replies = [];
  await createQualityCommand({ prefs })({ from: { id: 5 }, reply: async (t, o) => replies.push([t, o]) });
  const buttons = replies[0][1].reply_markup.inline_keyboard.flat();
  assert.deepEqual(buttons.map((b) => b.text), ['1080p', '✅ 720p', '480p', '360p']);
  assert.ok(buttons.every((b) => QUALITY_CALLBACK.test(b.callback_data)));

  const answers = [];
  const ctx = {
    from: { id: 5 },
    callbackQuery: { data: 'quality:1080' },
    answerCallbackQuery: async (o) => answers.push(o.text),
    editMessageText: async () => {},
  };
  await createQualityCallback({ prefs, logger: { info() {} } })(ctx);
  assert.equal(prefs.get(5).quality, 1080);
  assert.match(answers[0], /1080p/);

  await createQualityCallback({ prefs, logger: { info() {} } })({ ...ctx, callbackQuery: { data: 'quality:9999' } });
  assert.equal(prefs.get(5).quality, 1080, 'unknown values are ignored');
});

test('MAX_VIDEO_HEIGHT config: default 720, only allowed values', () => {
  const T = '123456789:AAFakeTokenForTestsOnly_abcdefghijkl';
  assert.equal(parseConfig({ BOT_TOKEN: T }).maxVideoHeight, 720);
  assert.equal(parseConfig({ BOT_TOKEN: T, MAX_VIDEO_HEIGHT: '1080' }).maxVideoHeight, 1080);
  assert.throws(() => parseConfig({ BOT_TOKEN: T, MAX_VIDEO_HEIGHT: '900' }));
  assert.deepEqual(QUALITY_LEVELS, [1080, 720, 480, 360]);
});

test('too large with a known duration: same height at a capped bitrate first', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'tbot-test-'));
  const cfg = { maxFileSizeBytes: 8 * 1024 * 1024 };
  const cap = bitrateCap(55, cfg.maxFileSizeBytes);
  const tried = [];
  const r = await downloadVideoAdaptive('u', dir, cfg, {
    maxHeight: 720,
    sortFor,
    download: async (_u, _d, _c, opts) => {
      tried.push(opts.sort);
      if (tried.length === 1) throw Object.assign(new MediaTooLargeError(1), { duration: 55 });
      return { items: [1] };
    },
  });
  assert.deepEqual(tried, ['res:720', `res:720,tbr:${cap}`]);
  assert.equal(r.height, 720);
  assert.equal(r.reduced, true);
});

test('bitrate cap and default sort', () => {
  // 8 MB over 55 s: about 1098 kbps total, minus audio
  assert.equal(bitrateCap(55, 8 * 1024 * 1024), 938);
  assert.equal(bitrateCap(10_000, 1024), 100); // never below a floor
  assert.equal(videoSort(720), 'res:720,vcodec:h264,acodec:aac,channels:2,ext:mp4:m4a');
  assert.equal(videoSort(480, 900), 'res:480,tbr:900,vcodec:h264,acodec:aac,channels:2,ext:mp4:m4a');
});

test('output files: printed paths plus finished videos in the folder (never parts or temp files)', async () => {
  const { writeFile } = await import('node:fs/promises');
  const dir = await mkdtemp(path.join(os.tmpdir(), 'tbot-test-'));
  for (const f of ['b.mp4', 'a.mp4', 'c.f137.mp4', 'd.temp.mp4', 'e.mp4.part', 'f.jpg']) await writeFile(path.join(dir, f), 'x');
  const files = await outputFiles(`TBOT_FILE:${path.join(dir, 'b.mp4')}\n`, dir);
  assert.deepEqual(files.map((f) => path.basename(f)), ['b.mp4', 'a.mp4']);
});
