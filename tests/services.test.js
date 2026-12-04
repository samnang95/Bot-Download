import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, readdir } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createRateLimiter } from '../src/services/rateLimiter.js';
import { createJobQueue } from '../src/services/jobQueue.js';
import { withTempDir } from '../src/utils/tempDir.js';
import { createProviderRegistry } from '../src/providers/index.js';
import { PlatformNotReadyError } from '../src/errors/index.js';

test('rate limiter allows N per window, then reports retry time', () => {
  let t = 0;
  const rl = createRateLimiter({ limit: 2, windowMs: 60_000, now: () => t });
  assert.ok(rl.check(1).ok);
  assert.ok(rl.check(1).ok);
  const r = rl.check(1);
  assert.equal(r.ok, false);
  assert.equal(r.retryAfterSec, 60);
  assert.ok(rl.check(2).ok, 'other users unaffected');
  t = 60_001;
  assert.ok(rl.check(1).ok, 'window slides');
});

test('job queue respects concurrency and reports idle', async () => {
  const q = createJobQueue({ concurrency: 2 });
  let active = 0;
  let peak = 0;
  const job = () =>
    q.push(async () => {
      active++;
      peak = Math.max(peak, active);
      await new Promise((r) => setTimeout(r, 20));
      active--;
    });
  await Promise.all([job(), job(), job(), job(), job()]);
  await q.onIdle();
  assert.equal(peak, 2);
});

test('job queue keeps going after a failing job', async () => {
  const q = createJobQueue({ concurrency: 1 });
  await assert.rejects(q.push(async () => { throw new Error('boom'); }));
  assert.equal(await q.push(async () => 42), 42);
});

test('withTempDir always cleans up, even on error', async () => {
  const base = await mkdtemp(path.join(os.tmpdir(), 'tbot-test-'));
  await assert.rejects(
    withTempDir(base, async (dir) => {
      await writeFile(path.join(dir, 'a.mp4'), 'x');
      throw new Error('fail');
    }),
  );
  assert.deepEqual(await readdir(base), []);
});

test('closed queue rejects waiting and new jobs, running job finishes', async () => {
  const q = createJobQueue({ concurrency: 1 });
  const first = q.push(() => new Promise((r) => setTimeout(() => r('done'), 30)));
  const second = q.push(async () => 'never');
  q.close();
  await assert.rejects(second, { name: 'QueueClosedError' });
  await assert.rejects(q.push(async () => 1), { name: 'QueueClosedError' });
  assert.equal(await first, 'done');
  await q.onIdle();
});

test('registry: facebook, tiktok and instagram enabled, others coming soon', () => {
  const reg = createProviderRegistry({ config: {} });
  assert.equal(reg.get({ platform: 'facebook' }).id, 'facebook');
  assert.equal(reg.get({ platform: 'tiktok' }).id, 'tiktok');
  assert.equal(reg.get({ platform: 'instagram' }).id, 'instagram');
  assert.throws(() => reg.get({ platform: 'linkedin', platformName: 'LinkedIn' }), PlatformNotReadyError);
});

test('sender: 11 items -> one album of 10 + one single photo (albums need 2-10 items)', async () => {
  const { sendMedia } = await import('../src/services/sender.js');
  const calls = [];
  const ctx = {
    replyWithMediaGroup: async (g) => calls.push(['group', g.length, g[0].caption]),
    replyWithPhoto: async (_f, o) => calls.push(['photo', 1, o.caption]),
    replyWithVideo: async (_f, o) => calls.push(['video', 1, o.caption]),
  };
  const items = Array.from({ length: 11 }, (_, i) => ({ type: 'photo', path: `/x/${i}.jpg` }));
  await sendMedia(ctx, items, { caption: 'cap' });
  assert.deepEqual(calls, [['group', 10, 'cap'], ['photo', 1, undefined]]);
});
