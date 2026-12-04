import { InlineKeyboard } from 'grammy';
import { QUALITY_LEVELS } from '../../providers/common/media.js';

const CALLBACK_PREFIX = 'quality:';

function keyboard(current) {
  const kb = new InlineKeyboard();
  for (const h of QUALITY_LEVELS) {
    kb.text(`${h === current ? '✅ ' : ''}${h}p`, `${CALLBACK_PREFIX}${h}`);
  }
  return kb;
}

function text(current) {
  return (
    `🎬 Video quality: ${current}p\n\n` +
    `Pick the highest quality you want. If a video is too large for Telegram (50 MB), ` +
    `I automatically send a smaller version (lower bitrate or resolution) and tell you.\n\n` +
    `Higher = sharper but bigger files.`
  );
}

/** /quality: show the current setting with buttons to change it. */
export function createQualityCommand({ prefs }) {
  return (ctx) => {
    const current = prefs.get(ctx.from.id).quality;
    return ctx.reply(text(current), { reply_markup: keyboard(current) });
  };
}

/** Button press: save the choice and update the message. */
export function createQualityCallback({ prefs, logger }) {
  return async (ctx) => {
    const value = Number(ctx.callbackQuery.data.slice(CALLBACK_PREFIX.length));
    if (!QUALITY_LEVELS.includes(value)) return ctx.answerCallbackQuery({ text: 'Unknown option' });

    await prefs.set(ctx.from.id, { quality: value });
    logger.info({ userId: ctx.from.id, quality: value }, 'quality changed');
    await ctx.answerCallbackQuery({ text: `Video quality set to ${value}p` });
    await ctx.editMessageText(text(value), { reply_markup: keyboard(value) }).catch(() => {});
  };
}

export const QUALITY_CALLBACK = new RegExp(`^${CALLBACK_PREFIX}\\d+$`);
