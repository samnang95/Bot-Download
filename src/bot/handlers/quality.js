import { InlineKeyboard } from 'grammy';
import { QUALITY_LEVELS } from '../../providers/common/media.js';
import { t } from '../../i18n/index.js';

const CALLBACK_PREFIX = 'quality:';

function keyboard(current) {
  const kb = new InlineKeyboard();
  for (const h of QUALITY_LEVELS) {
    kb.text(`${h === current ? '✅ ' : ''}${h}p`, `${CALLBACK_PREFIX}${h}`);
  }
  return kb;
}

const text = (lang, current) => t(lang, 'quality.text', { current });

/** /quality: show the current setting with buttons to change it. */
export function createQualityCommand({ prefs }) {
  return (ctx) => {
    const current = prefs.get(ctx.from.id).quality;
    return ctx.reply(text(ctx.lang, current), { reply_markup: keyboard(current) });
  };
}

/** Button press: save the choice and update the message. */
export function createQualityCallback({ prefs, logger }) {
  return async (ctx) => {
    const value = Number(ctx.callbackQuery.data.slice(CALLBACK_PREFIX.length));
    if (!QUALITY_LEVELS.includes(value)) return ctx.answerCallbackQuery({ text: t(ctx.lang, 'quality.unknown') });

    await prefs.set(ctx.from.id, { quality: value });
    logger.info({ userId: ctx.from.id, quality: value }, 'quality changed');
    await ctx.answerCallbackQuery({ text: t(ctx.lang, 'quality.saved', { value }) });
    await ctx.editMessageText(text(ctx.lang, value), { reply_markup: keyboard(value) }).catch(() => {});
  };
}

export const QUALITY_CALLBACK = new RegExp(`^${CALLBACK_PREFIX}\\d+$`);
