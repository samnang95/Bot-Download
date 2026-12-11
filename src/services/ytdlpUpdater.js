import { access, realpath } from 'node:fs/promises';
import { constants } from 'node:fs';
import path from 'node:path';
import { runProcess } from '../engines/process.js';

const DAY_MS = 24 * 60 * 60 * 1000;
const RETRY_BUSY_MS = 10 * 60 * 1000; // downloads running: try again a bit later
const UPDATE_TIMEOUT_MS = 10 * 60 * 1000;

// Keep the old version on disk after upgrading, so a download that started just before
// the upgrade still finishes; old versions are removed by the next (idle) update.
const BREW_ENV = { HOMEBREW_NO_INSTALL_CLEANUP: '1', HOMEBREW_NO_ENV_HINTS: '1', HOMEBREW_NO_ANALYTICS: '1' };

/** The real file behind a binary name or path (follows the PATH and symlinks); null if not found. */
export async function findBinary(bin, envPath = process.env.PATH ?? '') {
  const candidates = bin.includes('/') ? [bin] : envPath.split(path.delimiter).filter(Boolean).map((d) => path.join(d, bin));
  for (const c of candidates) {
    try {
      await access(c, constants.X_OK);
      return await realpath(c);
    } catch {
      // not here
    }
  }
  return null;
}

/**
 * How to update the yt-dlp at `real` (its resolved path): Homebrew installs
 * ({prefix}/Cellar/yt-dlp/{version}/...) with brew, others with yt-dlp's own -U.
 * Returns a list of steps [{ bin, args, env?, optional? }].
 */
export function updatePlan(real, ytdlpPath) {
  const m = real?.match(/^(.*)\/Cellar\/yt-dlp\//);
  if (m) {
    const brew = path.join(m[1], 'bin', 'brew');
    return [
      { bin: brew, args: ['cleanup', 'yt-dlp'], env: BREW_ENV, optional: true },
      { bin: brew, args: ['upgrade', 'yt-dlp'], env: BREW_ENV },
    ];
  }
  return [{ bin: ytdlpPath, args: ['-U'] }];
}

/**
 * Updates yt-dlp once a day (first check soon after start). Never while downloads are
 * running: it waits until the queue is empty. Failures are only logged; the bot keeps
 * working with the version it has.
 */
export function createYtDlpUpdater({
  config,
  logger,
  queue,
  run = runProcess,
  find = findBinary,
  firstDelayMs = 60_000,
  intervalMs = DAY_MS,
  setTimer = setTimeout,
  clearTimer = clearTimeout,
}) {
  let timer = null;
  let stopped = false;

  const version = async () => (await run(config.ytdlpPath, ['--version'], { timeoutMs: 15_000 })).stdout.trim();

  async function update() {
    const before = await version();
    const plan = updatePlan(await find(config.ytdlpPath), config.ytdlpPath);
    for (const step of plan) {
      try {
        await run(step.bin, step.args, { timeoutMs: UPDATE_TIMEOUT_MS, env: step.env });
      } catch (err) {
        if (!step.optional) throw err;
      }
    }
    const after = await version();
    if (after !== before) logger.info(`yt-dlp updated: ${before} -> ${after}`);
    else logger.info(`yt-dlp is up to date (${after})`);
    return { before, after };
  }

  function schedule(ms) {
    if (stopped) return;
    timer = setTimer(tick, ms);
    timer?.unref?.(); // never keeps the process alive
  }

  async function tick() {
    if (stopped) return;
    if (queue.running > 0 || queue.size > 0) return schedule(RETRY_BUSY_MS);
    try {
      await update();
    } catch (err) {
      // Only the message: the output may be long. Nothing secret reaches these commands.
      logger.warn({ err: err.message, stderr: String(err.stderr ?? '').split('\n').filter(Boolean).at(-1) }, 'yt-dlp update failed');
    }
    schedule(intervalMs);
  }

  return {
    start() {
      if (!config.ytdlpAutoUpdate) return;
      schedule(firstDelayMs);
    },
    stop() {
      stopped = true;
      if (timer) clearTimer(timer);
    },
    update,
    tick,
  };
}
