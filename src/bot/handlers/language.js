import { InlineKeyboard } from 'grammy';
import { LANGUAGE_NAMES, LANGUAGES, t } from '../../i18n/index.js';

const CALLBACK_PREFIX = 'lang:';

function keyboard(current) {
  const kb = new InlineKeyboard();
  for (const lang of LANGUAGES) kb.text(`${lang === current ? '✅ ' : ''}${LANGUAGE_NAMES[lang]}`, `${CALLBACK_PREFIX}${lang}`);
  return kb;
}

/** /language: show the current language with buttons to change it. */
export function createLanguageCommand() {
  return (ctx) => ctx.reply(t(ctx.lang, 'language.text'), { reply_markup: keyboard(ctx.lang) });
}

/** Button press: save the language and update the message (now in the new language). */
export function createLanguageCallback({ prefs, logger }) {
  return async (ctx) => {
    const lang = ctx.callbackQuery.data.slice(CALLBACK_PREFIX.length);
    if (!LANGUAGES.includes(lang)) return ctx.answerCallbackQuery({ text: t(ctx.lang, 'quality.unknown') });

    await prefs.set(ctx.from.id, { lang });
    ctx.lang = lang;
    logger.info({ userId: ctx.from.id, lang }, 'language changed');
    await ctx.answerCallbackQuery({ text: t(lang, 'language.saved') });
    await ctx.editMessageText(t(lang, 'language.text'), { reply_markup: keyboard(lang) }).catch(() => {});
  };
}

export const LANGUAGE_CALLBACK = new RegExp(`^${CALLBACK_PREFIX}[a-z]+$`);
