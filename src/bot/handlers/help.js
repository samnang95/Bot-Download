import { t } from '../../i18n/index.js';

export function helpHandler(ctx) {
  return ctx.reply(t(ctx.lang, 'help'));
}
