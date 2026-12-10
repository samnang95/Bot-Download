import { GrammyError, HttpError } from 'grammy';
import { AppError, userMessageFor } from '../../errors/index.js';

/**
 * Last-resort handler for errors thrown inside middleware/handlers.
 * Typed AppErrors get their own message; anything else gets a generic one.
 * Details go only to the logs.
 */
export function createErrorHandler(logger) {
  return async (botError) => {
    const { ctx, error } = botError;
    const meta = { updateId: ctx.update.update_id, userId: ctx.from?.id };

    if (error instanceof AppError) {
      logger.warn({ ...meta, error: error.name }, 'handled error');
    } else if (error instanceof GrammyError) {
      logger.error({ ...meta, err: error }, 'Telegram API error');
    } else if (error instanceof HttpError) {
      logger.error({ ...meta, err: error }, 'network error talking to Telegram');
    } else {
      logger.error({ ...meta, err: error }, 'unhandled error in handler');
    }

    try {
      await ctx.reply(userMessageFor(error, ctx.lang));
    } catch {
      // Replying can fail too (e.g. user blocked the bot); nothing else to do.
    }
  };
}
