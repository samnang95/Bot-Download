import { t } from '../../i18n/index.js';

export function startHandler(ctx) {
  const name = ctx.from?.first_name ?? '👋';
  return ctx.reply(t(ctx.lang, 'start', { name }));
}
