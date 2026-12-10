import { AppError, BusyError, RateLimitedError, ShuttingDownError, userMessageFor } from '../errors/index.js';
import { QueueClosedError } from './jobQueue.js';
import { withTempDir } from '../utils/tempDir.js';
import { sendMedia } from './sender.js';
import { t } from '../i18n/index.js';

/**
 * Orchestrates one link: rate limit -> provider -> temp dir download -> send -> cleanup.
 * Runs in the background queue so the bot keeps answering other messages.
 */
export function createMediaService({ config, logger, providers, queue, rateLimiter, prefs }) {
  const inFlight = new Set(); // user IDs with an active job

  async function processOne(ctx, detection) {
    const provider = providers.get(detection); // throws PlatformNotReadyError
    const status = await ctx.reply(t(ctx.lang, 'status.downloading', { platform: provider.name }));
    const started = Date.now();

    try {
      await ctx.replyWithChatAction('upload_video').catch(() => {});
      await withTempDir(config.tempDir, async (dir) => {
        const maxHeight = prefs?.get(ctx.from.id).quality ?? config.maxVideoHeight;
        const items = await provider.fetch(detection, dir, { maxHeight });
        await ctx.replyWithChatAction(items[0].type === 'video' ? 'upload_video' : 'upload_photo').catch(() => {});
        await sendMedia(ctx, items, { caption: buildCaption(provider.name, items, ctx.lang) });
        logger.info(
          { userId: ctx.from?.id, platform: provider.id, kind: detection.kind, items: items.length, ms: Date.now() - started },
          'media sent',
        );
      });
      await ctx.api.deleteMessage(status.chat.id, status.message_id).catch(() => {});
    } catch (err) {
      await ctx.api
        .editMessageText(status.chat.id, status.message_id, `❌ ${userMessageFor(err, ctx.lang)}`)
        .catch(() => ctx.reply(`❌ ${userMessageFor(err, ctx.lang)}`).catch(() => {}));
      throw err;
    }
  }

  return {
    /**
     * Start processing detections for a user. Returns immediately (does not wait for downloads).
     * Throws synchronously-ish (rejected promise) for rate limit / busy, before queuing.
     */
    async enqueue(ctx, detections) {
      const userId = ctx.from.id;
      if (inFlight.has(userId)) throw new BusyError();

      const rl = rateLimiter.check(userId);
      if (!rl.ok) throw new RateLimitedError(rl.retryAfterSec);

      inFlight.add(userId);
      if (queue.running >= config.maxConcurrentDownloads) {
        await ctx.reply(t(ctx.lang, 'status.queued')).catch(() => {});
      }

      queue
        .push(async () => {
          for (const d of detections) {
            try {
              await processOne(ctx, d);
            } catch (err) {
              logLinkError(logger, ctx, d, err);
            }
          }
        })
        .catch(async (err) => {
          if (!(err instanceof QueueClosedError)) return logger.error({ userId, err }, 'job failed');
          await ctx.reply(`⚠️ ${userMessageFor(new ShuttingDownError(), ctx.lang)}`).catch(() => {});
        })
        .finally(() => inFlight.delete(userId));
    },
  };
}

const CAPTION_LIMIT = 1024; // Telegram's caption limit

/**
 * Post text (shortened if needed) + where it came from, within Telegram's caption limit.
 * notes (note() objects) are translated into lang; a plain `note` string is used as is.
 */
export function buildCaption(source, { text, note, notes } = {}, lang = 'en') {
  const noteText = notes?.length ? notes.map((n) => t(lang, n.key, n.params)).join('; ') : note;
  const footer = `${t(lang, 'caption.savedFrom', { platform: source })}${noteText ? ` (${noteText})` : ''}`;
  if (!text) return footer;
  const room = CAPTION_LIMIT - footer.length - 2; // Telegram counts UTF-16 units, like String.length
  if (text.length <= room) return `${text}\n\n${footer}`;
  let body = '';
  for (const ch of text) {
    // Whole code points only, so emoji are never cut in half.
    if (body.length + ch.length > room - 1) break;
    body += ch;
  }
  return `${body.trimEnd()}…\n\n${footer}`;
}

function logLinkError(logger, ctx, detection, err) {
  const meta = { userId: ctx.from?.id, platform: detection.platform, kind: detection.kind };
  if (err instanceof AppError) {
    logger.warn({ ...meta, error: err.name }, 'link failed');
    // The sanitized yt-dlp error line helps debugging; keep it at debug level.
    if (err.meta?.stderrTail) logger.debug({ ...meta, detail: err.meta.stderrTail }, 'yt-dlp error detail');
  } else {
    logger.error({ ...meta, err }, 'unexpected error processing link');
  }
}
