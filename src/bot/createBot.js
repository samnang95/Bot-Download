import { Bot } from 'grammy';
import { startHandler } from './handlers/start.js';
import { helpHandler } from './handlers/help.js';
import { createUrlHandler } from './handlers/url.js';
import { accessControl } from './middleware/accessControl.js';
import { createErrorHandler } from './middleware/errorBoundary.js';

export const COMMANDS = [
  { command: 'start', description: 'Welcome message' },
  { command: 'help', description: 'How to use this bot' },
];

/** Build the bot with all middleware and handlers. Does not start it. */
export function createBot({ config, logger, mediaService, providers }) {
  const bot = new Bot(config.botToken);

  // Only handle private chats for now: simpler and avoids group spam.
  const pm = bot.chatType('private');

  pm.use(accessControl(config.allowedUserIds, logger));

  pm.command('start', startHandler);
  pm.command('help', helpHandler);
  pm.on('message:text', createUrlHandler({ logger, mediaService, providers }));
  pm.on('message', (ctx) => ctx.reply('Please send me a link as text.'));

  bot.catch(createErrorHandler(logger));

  return bot;
}
