import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createYtDlpUpdater, updatePlan } from '../src/services/ytdlpUpdater.js';
import { parseConfig } from '../src/config/index.js';

const TOKEN = '123456789:AAFakeTokenForTestsOnly_abcdefghijkl';

test('Homebrew installs update with brew (old version kept), others with yt-dlp -U', () => {
  const plan = updatePlan('/opt/homebrew/Cellar/yt-dlp/2026.11.23/bin/yt-dlp', 'yt-dlp');
  assert.deepEqual(
    plan.map((s) => [s.bin, ...s.args]),
    [
      ['/opt/homebrew/bin/brew', 'cleanup', 'yt-dlp'],
      ['/opt/homebrew/bin/brew', 'upgrade', 'yt-dlp'],
    ],
  );
  assert.equal(plan[1].env.HOMEBREW_NO_INSTALL_CLEANUP, '1');
  assert.equal(plan[0].optional, true);
  assert.deepEqual(updatePlan('/usr/local/bin/yt-dlp', '/usr/local/bin/yt-dlp'), [{ bin: '/usr/local/bin/yt-dlp', args: ['-U'] }]);
  assert.deepEqual(updatePlan(null, 'yt-dlp'), [{ bin: 'yt-dlp', args: ['-U'] }]);
});

test('YTDLP_AUTO_UPDATE is on by default and can be turned off', () => {
  assert.equal(parseConfig({ BOT_TOKEN: TOKEN }).ytdlpAutoUpdate, true);
  assert.equal(parseConfig({ BOT_TOKEN: TOKEN, YTDLP_AUTO_UPDATE: 'false' }).ytdlpAutoUpdate, false);
  assert.throws(() => parseConfig({ BOT_TOKEN: TOKEN, YTDLP_AUTO_UPDATE: 'maybe' }));
});

function setup({ busy = false, failUpgrade = false, auto = true } = {}) {
  const calls = [];
  const timers = [];
  const logs = [];
  let version = '2026.11.23';
  const run = async (bin, args) => {
    calls.push([bin, ...args].join(' '));
    if (args[0] === '--version') return { stdout: `${version}\n` };
    if (args[0] === 'upgrade') {
      if (failUpgrade) throw Object.assign(new Error('brew exited with 1'), { stderr: 'Error: network down\n' });
      version = '2026.12.05';
    }
    return { stdout: '' };
  };
  const queue = { running: busy ? 1 : 0, size: 0 };
  const updater = createYtDlpUpdater({
    config: { ytdlpPath: 'yt-dlp', ytdlpAutoUpdate: auto },
    logger: { info: (m) => logs.push(['info', m]), warn: (o, m) => logs.push(['warn', m, o]) },
    queue,
    run,
    find: async () => '/opt/homebrew/Cellar/yt-dlp/2026.11.23/bin/yt-dlp',
    setTimer: (fn, ms) => {
      timers.push(ms);
      return { unref() {} };
    },
    clearTimer: () => {},
  });
  return { updater, calls, timers, logs, queue };
}

test('updates when idle, logs the new version and checks again tomorrow', async () => {
  const { updater, calls, timers, logs } = setup();
  updater.start();
  assert.deepEqual(timers, [60_000]);
  await updater.tick();
  assert.deepEqual(calls, [
    'yt-dlp --version',
    '/opt/homebrew/bin/brew cleanup yt-dlp',
    '/opt/homebrew/bin/brew upgrade yt-dlp',
    'yt-dlp --version',
  ]);
  assert.deepEqual(logs, [['info', 'yt-dlp updated: 2026.11.23 -> 2026.12.05']]);
  assert.equal(timers.at(-1), 24 * 60 * 60 * 1000);
});

test('waits while downloads are running', async () => {
  const { updater, calls, timers } = setup({ busy: true });
  await updater.tick();
  assert.deepEqual(calls, []);
  assert.deepEqual(timers, [10 * 60 * 1000]);
});

test('a failed update is only logged; the bot keeps going', async () => {
  const { updater, logs, timers } = setup({ failUpgrade: true });
  await updater.tick();
  assert.equal(logs[0][0], 'warn');
  assert.equal(logs[0][2].stderr, 'Error: network down');
  assert.equal(timers.at(-1), 24 * 60 * 60 * 1000);
});

test('turned off: never scheduled; stopped: no more checks', async () => {
  const off = setup({ auto: false });
  off.updater.start();
  assert.deepEqual(off.timers, []);
  const on = setup();
  on.updater.stop();
  await on.updater.tick();
  assert.deepEqual(on.calls, []);
});
