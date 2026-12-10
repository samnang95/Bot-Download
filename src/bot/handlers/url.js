import { AppError, PlatformNotReadyError, userMessageFor } from '../../errors/index.js';
import { detectPlatform } from '../../services/platformDetector.js';
import { extractUrls } from '../../utils/url.js';
import { t } from '../../i18n/index.js';

export const MAX_URLS_PER_MESSAGE = 3;

const REASON_KEYS = {
  invalid_url: 'link.invalid',
  unsupported_platform: 'link.unsupportedPlatform',
  unsupported_content: 'link.unsupportedContent',
  live: 'link.live',
  login_required: 'link.loginRequired',
};

export function describeFailure(result, lang) {
  return t(lang, REASON_KEYS[result.reason] ?? REASON_KEYS.invalid_url, { platform: result.platformName });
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
      return ctx.reply(t(ctx.lang, 'link.none'));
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
        notes.push(`❌ ${describeFailure(r, ctx.lang)}`);
        continue;
      }
      try {
        providers.get(r);
        toDownload.push(r);
      } catch (err) {
        if (!(err instanceof PlatformNotReadyError)) throw err;
        notes.push(`🚧 ${userMessageFor(err, ctx.lang)}`);
      }
    }

    if (results.length > MAX_URLS_PER_MESSAGE) {
      notes.push(t(ctx.lang, 'link.tooMany', { max: MAX_URLS_PER_MESSAGE }));
    }
    if (notes.length > 0) {
      await ctx.reply(notes.join('\n\n'), { link_preview_options: { is_disabled: true } });
    }
    if (toDownload.length === 0) return;

    try {
      await mediaService.enqueue(ctx, toDownload); // returns immediately; download runs in the background
    } catch (err) {
      if (!(err instanceof AppError)) throw err;
      await ctx.reply(`⚠️ ${userMessageFor(err, ctx.lang)}`);
    }
  };
}
