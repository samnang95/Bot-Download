import { Bot } from 'grammy';
import { autoRetry } from '@grammyjs/auto-retry';
import { startHandler } from './handlers/start.js';
import { helpHandler } from './handlers/help.js';
import { createUrlHandler } from './handlers/url.js';
import { createQualityCallback, createQualityCommand, QUALITY_CALLBACK } from './handlers/quality.js';
import { createLanguageCallback, createLanguageCommand, LANGUAGE_CALLBACK } from './handlers/language.js';
import { createMp3Callback, createMp3Command, MP3_CALLBACK } from './handlers/mp3.js';
import { createCookiesCommand } from './handlers/cookies.js';
import { accessControl } from './middleware/accessControl.js';
import { languageFor, t } from '../i18n/index.js';
import { createErrorHandler } from './middleware/errorBoundary.js';

/** The command menu in one language (Telegram shows the user's language if we set it). */
export const commandsFor = (lang) =>
  ['start', 'help', 'mp3', 'quality', 'language'].map((command) => ({ command, description: t(lang, `cmd.${command}`) }));
export const COMMANDS = commandsFor('en');

/** Build the bot with all middleware and handlers. Does not start it. */
export function createBot({ config, logger, mediaService, providers, prefs, cookieStore }) {
  const bot = new Bot(config.botToken);

  // On Telegram "429 Too Many Requests" (e.g. several albums in a row), wait retry_after and retry.
  bot.api.config.use(autoRetry({ maxRetryAttempts: 3, maxDelaySeconds: 60 }));

  // Only handle private chats for now: simpler and avoids group spam.
  const pm = bot.chatType('private');

  // Every reply uses the user's language: their /language choice, else their Telegram app language.
  pm.use((ctx, next) => {
    ctx.lang = languageFor(ctx, prefs);
    return next();
  });
  pm.use(accessControl(config.allowedUserIds, logger));

  pm.command('start', startHandler);
  pm.command('help', helpHandler);
  pm.command('mp3', createMp3Command({ logger, mediaService }));
  pm.callbackQuery(MP3_CALLBACK, createMp3Callback({ mediaService }));
  pm.command('quality', createQualityCommand({ prefs }));
  pm.command('cookies', createCookiesCommand({ cookieStore }));
  pm.callbackQuery(QUALITY_CALLBACK, createQualityCallback({ prefs, logger }));
  pm.command('language', createLanguageCommand());
  pm.callbackQuery(LANGUAGE_CALLBACK, createLanguageCallback({ prefs, logger }));
  pm.on('message:text', createUrlHandler({ logger, mediaService, providers }));
  pm.on('message', (ctx) => ctx.reply(t(ctx.lang, 'link.sendAsText')));

  bot.catch(createErrorHandler(logger));

  return bot;
}
