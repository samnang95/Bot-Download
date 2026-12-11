import { mkdir } from 'node:fs/promises';
import { GrammyError } from 'grammy';
import { ConfigError, getConfig, safeSummary } from './config/index.js';
import { createLogger } from './utils/logger.js';
import { commandsFor, createBot } from './bot/createBot.js';
import { createProviderRegistry } from './providers/index.js';
import { createJobQueue } from './services/jobQueue.js';
import { createMediaService } from './services/mediaService.js';
import { createRateLimiter } from './services/rateLimiter.js';
import { createUserPrefs } from './services/userPrefs.js';
import { createCookieStore } from './services/cookies.js';
import { runProcess, killAllProcesses } from './engines/process.js';
import { createYtDlpUpdater } from './services/ytdlpUpdater.js';
import { createMediaCache } from './services/mediaCache.js';

async function main() {
  let config;
  try {
    config = getConfig();
  } catch (err) {
    if (err instanceof ConfigError) {
      // Logger isn't configured yet, so print plainly and exit.
      console.error(`${err.message}\n\nCopy .env.example to .env and fill in the values.`);
      process.exit(1);
    }
    throw err;
  }

  const logger = createLogger({ level: config.logLevel, pretty: !config.isProduction });
  logger.info({ config: safeSummary(config) }, 'config OK');

  await mkdir(config.tempDir, { recursive: true });

  // Fail fast if a required tool is missing.
  for (const [name, bin, args] of [
    ['yt-dlp', config.ytdlpPath, ['--version']],
    ['ffmpeg', config.ffmpegPath, ['-version']],
    ['ffprobe', config.ffprobePath, ['-version']],
  ]) {
    try {
      const { stdout } = await runProcess(bin, args, { timeoutMs: 15_000 });
      logger.info(`${name}: ${stdout.split('\n')[0].trim()}`);
    } catch {
      logger.fatal(`${name} not found ("${bin}"). Install with: brew install yt-dlp ffmpeg`);
      process.exit(1);
    }
  }

  const providers = createProviderRegistry({ config });
  const queue = createJobQueue({ concurrency: config.maxConcurrentDownloads });
  const rateLimiter = createRateLimiter({ limit: config.rateLimitPerMinute });
  const prefs = createUserPrefs({ dataDir: config.dataDir, logger, defaults: { quality: config.maxVideoHeight } });
  await prefs.load();
  // Login cookies (data/cookies/*.txt), only for LOGIN_USER_IDS. The folder is private to this user.
  await mkdir(config.cookiesDir, { recursive: true, mode: 0o700 });
  const cookieStore = createCookieStore({ dir: config.cookiesDir, loginUserIds: config.loginUserIds, logger });
  // Links already sent: re-sent from Telegram's copy (data/media-cache.json).
  const mediaCache = createMediaCache({ dataDir: config.dataDir, logger, days: config.mediaCacheDays });
  await mediaCache.load();
  const mediaService = createMediaService({ config, logger, providers, queue, rateLimiter, prefs, cookieStore, mediaCache });

  const bot = createBot({ config, logger, mediaService, providers, prefs, cookieStore });
  // Daily yt-dlp update, only while no download is running.
  const updater = createYtDlpUpdater({ config, logger, queue });

  // Check the token with Telegram before starting (calls getMe).
  try {
    await bot.init();
  } catch (err) {
    if (err instanceof GrammyError && err.error_code === 401) {
      logger.fatal('Telegram rejected BOT_TOKEN (401 Unauthorized). Check the token in .env.');
      process.exit(1);
    }
    throw err;
  }

  if (config.allowedUserIds.length === 0) {
    logger.warn('ALLOWED_USER_IDS is empty: anyone can use this bot.');
  }

  // Command menu: English by default, Khmer for Telegram apps set to Khmer.
  await bot.api.setMyCommands(commandsFor('en'));
  await bot.api.setMyCommands(commandsFor('km'), { language_code: 'km' });

  // Graceful shutdown: stop polling so the current update finishes cleanly.
  let stopping = false;
  const shutdown = async (signal) => {
    if (stopping) return;
    stopping = true;
    logger.info({ signal }, 'shutting down');
    updater.stop();
    queue.close(); // waiting jobs are rejected; their users are told to resend
    await bot.stop();
    // Give running downloads up to 15s to finish, then kill them. Temp dirs are
    // removed by withTempDir as the jobs fail, so wait briefly for that too.
    const wait = (ms) => new Promise((r) => setTimeout(r, ms).unref());
    await Promise.race([queue.onIdle(), wait(15_000)]);
    killAllProcesses();
    await Promise.race([queue.onIdle(), wait(3_000)]);
    await Promise.race([mediaCache.flush(), wait(3_000)]);
    logger.info('bye');
    process.exit(0);
  };
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);

  // Long polling. Resolves only after bot.stop().
  await bot.start({
    drop_pending_updates: true, // ignore messages sent while the bot was offline
    allowed_updates: ['message', 'callback_query'], // callback_query: /quality buttons
    onStart: (me) => {
      logger.info(`bot @${me.username} is running (long polling). Press Ctrl+C to stop.`);
      updater.start();
    },
  });
  logger.info(`bot stopped (enabled: ${providers.enabled().join(', ')})`);
}

main().catch((err) => {
  console.error('Fatal startup error:', err);
  process.exit(1);
});
