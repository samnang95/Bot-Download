import { Bot } from 'grammy';
import { autoRetry } from '@grammyjs/auto-retry';
import { startHandler } from './handlers/start.js';
import { helpHandler } from './handlers/help.js';
import { createUrlHandler } from './handlers/url.js';
import { createQualityCallback, createQualityCommand, QUALITY_CALLBACK } from './handlers/quality.js';
import { accessControl } from './middleware/accessControl.js';
import { createErrorHandler } from './middleware/errorBoundary.js';

export const COMMANDS = [
  { command: 'start', description: 'Welcome message' },
  { command: 'help', description: 'How to use this bot' },
  { command: 'quality', description: 'Choose video quality' },
];

/** Build the bot with all middleware and handlers. Does not start it. */
export function createBot({ config, logger, mediaService, providers, prefs }) {
  const bot = new Bot(config.botToken);

  // On Telegram "429 Too Many Requests" (e.g. several albums in a row), wait retry_after and retry.
  bot.api.config.use(autoRetry({ maxRetryAttempts: 3, maxDelaySeconds: 60 }));

  // Only handle private chats for now: simpler and avoids group spam.
  const pm = bot.chatType('private');

  pm.use(accessControl(config.allowedUserIds, logger));

  pm.command('start', startHandler);
  pm.command('help', helpHandler);
  pm.command('quality', createQualityCommand({ prefs }));
  pm.callbackQuery(QUALITY_CALLBACK, createQualityCallback({ prefs, logger }));
  pm.on('message:text', createUrlHandler({ logger, mediaService, providers }));
  pm.on('message', (ctx) => ctx.reply('Please send me a link as text.'));

  bot.catch(createErrorHandler(logger));

  return bot;
}
