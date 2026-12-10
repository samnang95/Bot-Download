import { t } from '../../i18n/index.js';

/**
 * Restrict the bot to an allowlist of Telegram user IDs.
 * An empty allowlist means everyone is allowed.
 */
export function accessControl(allowedUserIds, logger) {
  const allowed = new Set(allowedUserIds);

  return async (ctx, next) => {
    if (allowed.size === 0) return next();

    const userId = ctx.from?.id;
    if (userId !== undefined && allowed.has(userId)) return next();

    logger.warn({ userId }, 'access denied');
    // Only answer in private chats, so the bot stays quiet if added to a group.
    if (ctx.chat?.type === 'private') {
      await ctx.reply(t(ctx.lang, 'access.private'));
    }
  };
}
