import { AppError, userMessageFor } from '../../errors/index.js';
import { detectPlatform } from '../../services/platformDetector.js';
import { MP3_CALLBACK_PREFIX } from '../../services/mediaService.js';
import { canonicalYouTubeUrl } from '../../providers/youtube.js';
import { extractUrls } from '../../utils/url.js';
import { t } from '../../i18n/index.js';
import { MAX_URLS_PER_MESSAGE, dedupeResults, describeFailure } from './url.js';

/** Links in the /mp3 message, else in the message it replies to. */
function linksFor(message) {
  const own = extractUrls(message.text ?? '', message.entities);
  if (own.length > 0) return own;
  const replied = message.reply_to_message;
  if (!replied) return [];
  return extractUrls(replied.text ?? replied.caption ?? '', replied.entities ?? replied.caption_entities);
}

/** /mp3 <YouTube link>: send the video's sound as an MP3. Also works as a reply to a message with a link. */
export function createMp3Command({ logger, mediaService }) {
  return async (ctx) => {
    const urls = linksFor(ctx.message);
    if (urls.length === 0) return ctx.reply(t(ctx.lang, 'mp3.usage'));

    const results = dedupeResults(urls.map((u) => ({ input: u, r: detectPlatform(u) }))).slice(0, MAX_URLS_PER_MESSAGE);
    const notes = [];
    const toDownload = [];
    for (const r of results) {
      logger.info({ userId: ctx.from?.id, ok: r.ok, platform: r.platform, kind: r.kind, reason: r.reason, audio: true }, 'link detected');
      if (!r.ok) notes.push(`❌ ${describeFailure(r, ctx.lang)}`);
      else if (r.platform !== 'youtube') notes.push(`❌ ${t(ctx.lang, 'mp3.onlyYouTube')}`);
      else toDownload.push({ ...r, audio: true });
    }
    if (notes.length > 0) await ctx.reply(notes.join('\n\n'), { link_preview_options: { is_disabled: true } });
    if (toDownload.length === 0) return;

    try {
      await mediaService.enqueue(ctx, toDownload);
    } catch (err) {
      if (!(err instanceof AppError)) throw err;
      await ctx.reply(`⚠️ ${userMessageFor(err, ctx.lang)}`);
    }
  };
}

/** The "🎵 MP3" button under a YouTube video. The ID in the button is checked again (it comes from the client). */
export function createMp3Callback({ mediaService }) {
  return async (ctx) => {
    const d = detectPlatform(canonicalYouTubeUrl(ctx.callbackQuery.data.slice(MP3_CALLBACK_PREFIX.length)));
    if (!d.ok || d.platform !== 'youtube') return ctx.answerCallbackQuery({ text: t(ctx.lang, 'quality.unknown') });
    try {
      await mediaService.enqueue(ctx, [{ ...d, audio: true }]);
      await ctx.answerCallbackQuery({ text: t(ctx.lang, 'mp3.started') });
    } catch (err) {
      if (!(err instanceof AppError)) throw err;
      await ctx.answerCallbackQuery({ text: userMessageFor(err, ctx.lang), show_alert: true });
    }
  };
}

export const MP3_CALLBACK = new RegExp(`^${MP3_CALLBACK_PREFIX}[\\w-]{11}$`);
