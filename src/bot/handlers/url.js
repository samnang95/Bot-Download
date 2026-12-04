import { AppError, PlatformNotReadyError, userMessageFor } from '../../errors/index.js';
import { detectPlatform } from '../../services/platformDetector.js';
import { extractUrls } from '../../utils/url.js';

export const MAX_URLS_PER_MESSAGE = 3;

const REASON_MESSAGES = {
  invalid_url: "That doesn't look like a valid web link.",
  unsupported_platform: "That site isn't supported. For now I can save public Facebook, TikTok, Instagram and X (Twitter) videos and photos.",
  unsupported_content: (name) =>
    `I recognized a ${name} link, but not this kind of page. Send a link to a single post, photo, album, reel or video.`,
  live: (name) => `${name} LIVE broadcasts can't be saved. Send a link to a posted video instead.`,
  login_required: (name) => `${name} stories and other login-only content can't be saved. Only public posts work.`,
};

function describeFailure(result) {
  const msg = REASON_MESSAGES[result.reason] ?? REASON_MESSAGES.invalid_url;
  return typeof msg === 'function' ? msg(result.platformName) : msg;
}

export function dedupeResults(items) {
  const seen = new Set();
  const out = [];
  for (const { input, r } of items) {
    const key = r.ok ? r.url : input;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(r);
  }
  return out;
}

/** Handle a text message that may contain one or more links. */
export function createUrlHandler({ logger, mediaService, providers }) {
  return async (ctx) => {
    const { text, entities } = ctx.message;
    const urls = extractUrls(text, entities);

    if (urls.length === 0) {
      return ctx.reply('Send me a link to a public Facebook, TikTok, Instagram or X (Twitter) post (video, reel, photos or GIF).');
    }

    // Dedupe on the normalized URL, so the same post with/without tracking params counts once.
    const results = dedupeResults(urls.map((u) => ({ input: u, r: detectPlatform(u) })));
    const batch = results.slice(0, MAX_URLS_PER_MESSAGE);

    const notes = [];
    const toDownload = [];
    for (const r of batch) {
      // Log only platform/kind, never the full URL (it can identify what the user is viewing).
      logger.info({ userId: ctx.from?.id, ok: r.ok, platform: r.platform, kind: r.kind, reason: r.reason }, 'link detected');
      if (!r.ok) {
        notes.push(`❌ ${describeFailure(r)}`);
        continue;
      }
      try {
        providers.get(r);
        toDownload.push(r);
      } catch (err) {
        if (!(err instanceof PlatformNotReadyError)) throw err;
        notes.push(`🚧 ${err.userMessage}`);
      }
    }

    if (results.length > MAX_URLS_PER_MESSAGE) {
      notes.push(`(Only the first ${MAX_URLS_PER_MESSAGE} links are processed per message.)`);
    }
    if (notes.length > 0) {
      await ctx.reply(notes.join('\n\n'), { link_preview_options: { is_disabled: true } });
    }
    if (toDownload.length === 0) return;

    try {
      await mediaService.enqueue(ctx, toDownload); // returns immediately; download runs in the background
    } catch (err) {
      if (!(err instanceof AppError)) throw err;
      await ctx.reply(`⚠️ ${userMessageFor(err)}`);
    }
  };
}
