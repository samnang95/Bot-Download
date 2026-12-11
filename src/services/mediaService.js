import { mkdir, rm } from 'node:fs/promises';
import path from 'node:path';
import { InlineKeyboard } from 'grammy';
import { AppError, BusyError, RateLimitedError, ShuttingDownError, UnsupportedUrlError, userMessageFor } from '../errors/index.js';
import { QueueClosedError } from './jobQueue.js';
import { withTempDir } from '../utils/tempDir.js';
import { sendMedia, sentFileId } from './sender.js';
import { cacheKey } from './mediaCache.js';
import { t } from '../i18n/index.js';
import { needsLogin } from './cookies.js';

/**
 * Orchestrates one link: rate limit -> provider -> temp dir download -> send -> cleanup.
 * Runs in the background queue so the bot keeps answering other messages.
 */
export function createMediaService({ config, logger, providers, queue, rateLimiter, prefs, cookieStore, mediaCache }) {
  const inFlight = new Set(); // user IDs with an active job


  async function processOne(ctx, detection) {
    const provider = providers.get(detection); // throws PlatformNotReadyError
    const audio = Boolean(detection.audio); // MP3 instead of the video
    if (audio && !provider.fetchAudio) throw new UnsupportedUrlError('mp3.onlyYouTube');
    const maxHeight = prefs?.get(ctx.from.id).quality ?? config.maxVideoHeight;
    const send = (items) =>
      sendMedia(ctx, items, {
        caption: buildCaption(provider.name, items, ctx.lang),
        replyMarkup: !audio && provider.fetchAudio ? mp3Button(ctx.lang, detection, items) : undefined,
      });

    // Sent before: send the same files again (no download, no upload).
    const key = mediaCache?.enabled ? cacheKey(detection, { audio, maxHeight }) : null;
    const cached = key ? mediaCache.get(key) : null;
    if (cached) {
      try {
        await send(cached);
        logger.info({ userId: ctx.from?.id, platform: provider.id, kind: detection.kind, audio, items: cached.length, cached: true }, 'media sent');
        return;
      } catch (err) {
        // Telegram refused a saved file: forget it and download as usual.
        mediaCache.delete(key);
        logger.warn({ platform: provider.id, error: err.name }, 'cached media failed, downloading again');
      }
    }

    const status = await ctx.reply(t(ctx.lang, audio ? 'status.downloadingAudio' : 'status.downloading', { platform: provider.name }));
    const started = Date.now();

    try {
      await ctx.replyWithChatAction(audio ? 'upload_voice' : 'upload_video').catch(() => {});
      await withTempDir(config.tempDir, async (dir) => {
        const items = await fetchWithLogin({ provider, detection, dir, userId: ctx.from?.id, cookieStore, logger, audio, maxHeight });
        await ctx.replyWithChatAction(CHAT_ACTIONS[items[0].type] ?? 'upload_photo').catch(() => {});
        const sent = await send(items);
        // Not what the owner's login fetched: others must not get it without asking the site.
        if (key && !items.viaLogin) mediaCache.set(key, items, sent.map(sentFileId));
        logger.info(
          { userId: ctx.from?.id, platform: provider.id, kind: detection.kind, audio, items: items.length, ms: Date.now() - started },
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
 * Fetch as a logged-out visitor first. Only if that fails for a reason a login can fix, and
 * this user may use the login, try once more with the platform's cookies (if there are any).
 * Each try has its own folder, so a failed try never mixes files with the next one.
 */
export async function fetchWithLogin({ provider, detection, dir, userId, cookieStore, logger, audio = false, maxHeight }) {
  const run = async (name, login) => {
    const sub = path.join(dir, name);
    await mkdir(sub, { recursive: true });
    const options = { maxHeight, ...(login && { login }) };
    return audio ? provider.fetchAudio(detection, sub, options) : provider.fetch(detection, sub, options);
  };
  try {
    return await run('public');
  } catch (err) {
    if (!cookieStore?.canUse(userId) || !needsLogin(err)) throw err;
    const jar = await cookieStore.forPlatform(provider.id);
    if (!jar) throw err;
    await rm(path.join(dir, 'public'), { recursive: true, force: true });
    logger?.info({ userId, platform: provider.id, after: err.name }, 'retrying with login');
    const file = await jar.writeTo(path.join(dir, 'cookies.txt'));
    const items = await run('login', { file, header: jar.header });
    items.viaLogin = true;
    return items;
  }
}
const CHAT_ACTIONS = { video: 'upload_video', audio: 'upload_voice', photo: 'upload_photo' };

/** Callback data of the MP3 button: "mp3:" + the YouTube video ID (always 11 characters). */
export const MP3_CALLBACK_PREFIX = 'mp3:';

/** A "🎵 MP3" button under a single video, for platforms that can give the sound alone. */
export function mp3Button(lang, detection, items) {
  if (items.length !== 1 || items[0].type !== 'video' || !/^[\w-]{11}$/.test(detection.id ?? '')) return undefined;
  return new InlineKeyboard().text(t(lang, 'mp3.button'), `${MP3_CALLBACK_PREFIX}${detection.id}`);
}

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
